import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { DIFFICULTIES, REVIEW_LABEL, difficultyLabel, sceneLabel, type Difficulty, type Question } from '../../core/models';
import { BankForm } from './bank-form';

const questionModel = (question?: Question) => ({
  content: question?.content ?? '',
  difficulty: question?.difficulty ?? ('middle' as Difficulty),
  keyPoints: question?.keyPoints.join('\n') ?? '',
});

@Component({
  selector: 'mm-bank-detail',
  imports: [RouterLink, BankForm, FormField, FormRoot],
  templateUrl: './bank-detail.html',
  styles: `
    .panel { max-width: var(--measure); }
    .panel h2 { font-size: var(--t-md); }
    .question { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: var(--space-2) var(--space-5); }
    .question h3 { font-size: var(--t-md); font-weight: 500; line-height: 1.55; overflow-wrap: anywhere; white-space: pre-wrap; }
    .question .meta { margin-bottom: var(--space-1); }
    .question .form-actions { flex-wrap: wrap; align-self: start; }
    .points { margin: var(--space-2) 0 0; color: var(--graphite); overflow-wrap: anywhere; }
    .banner, .notice { margin-block: var(--space-3); }
    @media (max-width: 650px) { .question { grid-template-columns: 1fr; } }
  `,
})
export class BankDetailPage {
  private readonly api = inject(BankService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  readonly id = input.required<string>();

  protected readonly bank = resource({ params: this.id, loader: ({ params }) => this.api.get(params) });
  protected readonly canEdit = computed(() => this.bank.hasValue() && (this.bank.value().isMine || this.auth.isAdmin()));
  protected readonly editingBank = signal(false);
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

  protected editQuestion(question?: Question) {
    this.editingBank.set(false);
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
