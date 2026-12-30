import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { DIFFICULTIES, REVIEW_LABEL, difficultyLabel, sceneLabel, type Difficulty, type Question, type QuestionInput } from '../../core/models';
import { BankForm } from './bank-form';
import { QuestionStudy } from './question-study';

const questionModel = (question?: Question) => ({
  content: question?.content ?? '',
  difficulty: question?.difficulty ?? ('middle' as Difficulty),
  keyPoints: question?.keyPoints.join('\n') ?? '',
});

const batchModel = () => ({
  raw: '',
  defaultDifficulty: 'middle' as Difficulty,
});

function parseBatchInput(raw: string, defaultDifficulty: Difficulty): { items?: QuestionInput[]; error?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { items: [] };
  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed)) return { error: 'JSON 导入必须是题目数组' };
      const items: QuestionInput[] = [];
      for (const entry of parsed) {
        if (!entry || typeof entry !== 'object' || typeof entry.content !== 'string') {
          return { error: 'JSON 中每项必须包含字符串类型的 content 字段' };
        }
        const content = entry.content.trim();
        if (content.length < 4 || [...content].length > 300) return { error: `题干长度需在 4 到 300 字之间：「${content.slice(0, 20)}」` };
        const diff: Difficulty = entry.difficulty === 'junior' || entry.difficulty === 'middle' || entry.difficulty === 'senior'
          ? entry.difficulty
          : defaultDifficulty;
        const keyPoints = Array.isArray(entry.keyPoints)
          ? entry.keyPoints.filter((x: unknown): x is string => typeof x === 'string').map((x: string) => x.trim()).filter(Boolean).slice(0, 8)
          : [];
        items.push({ content, difficulty: diff, keyPoints });
      }
      return { items };
    } catch {
      return { error: 'JSON 格式解析失败，请检查引号和逗号' };
    }
  }
  const items: QuestionInput[] = [];
  for (const line of trimmed.split('\n')) {
    const cleaned = line.trim().replace(/^(\d+[.、)）]|[-*•])\s*/, '');
    if (!cleaned) continue;
    const [head, ...rest] = cleaned.split('|').map((part) => part.trim()).filter(Boolean);
    if (!head || head.length < 4 || [...head].length > 300) {
      return { error: `题干长度需在 4 到 300 字之间：「${cleaned.slice(0, 20)}」` };
    }
    const keyPoints = rest.slice(0, 8).map((p) => [...p].slice(0, 60).join(''));
    items.push({ content: head, difficulty: defaultDifficulty, keyPoints });
  }
  return { items };
}

@Component({
  selector: 'mm-bank-detail',
  imports: [RouterLink, BankForm, QuestionStudy, FormField, FormRoot],
  templateUrl: './bank-detail.html',
  styles: `
    .panel { max-width: var(--measure); }
    .panel h2 { font-size: var(--t-md); }
    .section-head { flex-wrap: wrap; align-items: center; }
    .filters { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-4); }
    .filters input { flex: 1 1 14rem; }
    .filters select { width: auto; }
    .filters .input { background-color: var(--sheet); min-width: 0; }
    .filters + [role='status'] { margin-bottom: var(--space-3); color: var(--graphite); }
    .study-note { margin-block: var(--space-3); font-size: var(--t-sm); color: var(--graphite); }
    .question { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-2) var(--space-5); }
    .question:has(> .form-actions) { grid-template-columns: minmax(0, 1fr) auto; }
    .question h3 { font-size: var(--t-md); font-weight: 500; line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
    .question .meta { margin-bottom: var(--space-1); color: var(--graphite); }
    .question .form-actions { flex-wrap: wrap; align-self: start; }
    .points { margin: var(--space-2) 0 0; color: var(--graphite); overflow-wrap: anywhere; }
    .banner, .notice { margin-block: var(--space-3); }
    @media (max-width: 650px) { .question:has(> .form-actions) { grid-template-columns: minmax(0, 1fr); } }
  `,
})
export class BankDetailPage {
  private readonly api = inject(BankService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly id = input.required<string>();

  protected readonly bank = resource({ params: this.id, loader: ({ params }) => this.api.get(params) });
  protected readonly canEdit = computed(() => this.bank.hasValue() && !this.bank.value().isOfficial &&
    (this.bank.value().isMine || this.auth.isAdmin()));
  protected readonly level = linkedSignal<string, Difficulty | ''>({ source: this.id, computation: () => '' });
  protected readonly search = linkedSignal<string, string>({ source: this.id, computation: () => '' });
  protected readonly filtered = computed(() => {
    const query = this.search().trim().toLowerCase();
    const level = this.level();
    if (!this.bank.hasValue()) return [];
    return this.bank.value().questions.map((item, index) => ({ item, number: index + 1 }))
      .filter(({ item }) => (!level || item.difficulty === level) && item.content.toLowerCase().includes(query));
  });
  protected readonly levelCounts = computed(() => {
    const counts = { junior: 0, middle: 0, senior: 0 };
    if (this.bank.hasValue()) for (const q of this.bank.value().questions) counts[q.difficulty]++;
    return counts;
  });
  protected readonly editingBank = signal(false);
  protected readonly importingBatch = signal(false);
  protected readonly questionEditor = signal<{ bankId: string; questionId?: string } | null>(null);
  protected readonly deleting = signal(false);
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly difficulties = DIFFICULTIES;
  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly reviewLabel = REVIEW_LABEL;
  protected readonly errorMessage = (error: unknown) => toApiError(error).message;

  private readonly model = signal(questionModel());
  protected readonly fields = form(this.model, (path) => {
    required(path.content, { message: '请填写题干' });
    maxLength(path.content, 300, { message: '题干不超过 300 个字' });
  }, {
    submission: {
      action: async (fields) => {
        const editor = this.questionEditor();
        if (!editor) return undefined;
        const value = fields().value();
        const content = value.content.trim();
        const keyPoints = value.keyPoints.split('\n').map((point) => point.trim()).filter(Boolean);
        if (content.length < 4) return { kind: 'length', message: '题干至少 4 个字', fieldTree: fields.content };
        if (keyPoints.length > 8 || keyPoints.some((point) => [...point].length > 60)) {
          return { kind: 'length', message: '最多填写 8 条要点，每条不超过 60 个字', fieldTree: fields.keyPoints };
        }
        this.error.set('');
        const body = { content, keyPoints, difficulty: value.difficulty };
        try {
          if (editor.questionId) await this.api.updateQuestion(editor.questionId, body);
          else await this.api.addQuestion(editor.bankId, body);
          this.questionEditor.set(null);
          this.refresh('题目已保存');
        } catch (error) {
          this.error.set(this.errorMessage(error));
        }
        return undefined;
      },
    },
  });

  private readonly batchState = signal(batchModel());
  protected readonly batchPreview = computed(() => parseBatchInput(this.batchState().raw, this.batchState().defaultDifficulty));
  protected readonly batchForm = form(this.batchState, (path) => {
    required(path.raw, { message: '请粘贴要导入的题目' });
    maxLength(path.raw, 20000, { message: '单次粘贴不超过 20000 个字符' });
  }, {
    submission: {
      action: async (fields) => {
        const val = fields().value();
        const parsed = parseBatchInput(val.raw, val.defaultDifficulty);
        if (parsed.error) return { kind: 'parse', message: parsed.error, fieldTree: fields.raw };
        if (!parsed.items?.length) return { kind: 'empty', message: '没有解析到有效题目', fieldTree: fields.raw };
        if (parsed.items.length > 50) return { kind: 'limit', message: '单次最多导入 50 道题', fieldTree: fields.raw };
        this.error.set('');
        try {
          const res = await this.api.addQuestionsBatch(this.id(), parsed.items);
          fields().reset(batchModel());
          this.importingBatch.set(false);
          this.refresh(`已批量导入 ${res.added} 道题目`);
        } catch (error) {
          this.error.set(this.errorMessage(error));
        }
        return undefined;
      },
    },
  });

  protected openBatchImport() {
    this.editingBank.set(false);
    this.questionEditor.set(null);
    this.error.set('');
    this.notice.set('');
    this.batchForm().reset(batchModel());
    this.importingBatch.set(true);
  }

  protected exportJson() {
    if (!this.bank.hasValue()) return;
    const detail = this.bank.value();
    const payload = detail.questions.map((q) => ({ content: q.content, difficulty: q.difficulty, keyPoints: q.keyPoints }));
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mockmate-bank-${detail.id.slice(0, 8)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected editQuestion(question?: Question) {
    this.editingBank.set(false);
    this.importingBatch.set(false);
    this.error.set('');
    this.notice.set('');
    this.fields().reset(questionModel(question));
    this.questionEditor.set({ bankId: this.id(), questionId: question?.id });
  }

  protected refresh(message: string) {
    this.editingBank.set(false);
    this.notice.set(message);
    this.bank.reload();
  }

  protected async remove(question?: Question) {
    if (!confirm(question ? '删除这道题目？' : '删除题库及其中的所有题目？')) return;
    this.deleting.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      if (question) {
        await this.api.removeQuestion(question.id);
        this.refresh('题目已删除');
      } else {
        await this.api.remove(this.id());
        await this.router.navigateByUrl('/app/banks');
      }
    } catch (error) {
      this.error.set(this.errorMessage(error));
    } finally {
      this.deleting.set(false);
    }
  }
}
