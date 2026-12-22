import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ReviewNoteService, RevisionService } from '../../core/api';
import { ApiError, toApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import {
  REVIEW_NOTE_STATUS_LABEL,
  REVISION_STATUS_LABEL,
  difficultyLabel,
  sceneLabel,
  type ReviewNote,
  type ReviewNoteStatus,
} from '../../core/models';
import { markSegments } from '../../shared/highlight';
import { reportQuestions } from '../../shared/transcript';
import { lowestScore } from '../practice/training-focus';
import { Radar } from '../../shared/radar';

export { markSegments };

@Component({
  selector: 'mm-report',
  imports: [RouterLink, DatePipe, Radar, FormField, FormRoot],
  templateUrl: './report.html',
  styleUrl: './report.css',
})
export class ReportPage {
  private readonly api = inject(InterviewService);
  private readonly notesApi = inject(ReviewNoteService);
  private readonly revisionsApi = inject(RevisionService);
  private readonly router = inject(Router);
  readonly id = input.required<string>();
  readonly camp = input<string>();

  protected readonly data = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const [report, session] = await Promise.all([this.api.getReport(params), this.api.get(params)]);
      return { report, session };
    },
  });

  protected readonly savedNotes = resource({
    params: () => (this.data.hasValue() && this.data.value().session.access === 'owner' ? this.id() : undefined),
    loader: async ({ params }) => (await this.notesApi.list({ sessionId: params, pageSize: 50 })).items,
  });

  protected readonly revision = resource({
    params: () => (this.data.hasValue() && this.data.value().session.assignmentId ? this.id() : undefined),
    loader: ({ params }) => this.revisionsApi.bySession(params),
  });

  protected readonly revisionStatusLabel = REVISION_STATUS_LABEL;
  protected readonly revisionBusy = signal(false);
  protected readonly revisionFeedback = signal<{ error: boolean; message: string } | null>(null);
  private readonly revisionModel = linkedSignal(() => ({
    instruction: this.revision.hasValue() && this.revision.value()?.status === 'awaiting_revision' ? this.revision.value()!.instruction : '',
  }));
  protected readonly revisionForm = form(this.revisionModel, (path) => {
    required(path.instruction, { message: '请填写复练要求' });
    maxLength(path.instruction, 500, { message: '复练要求不超过 500 个字' });
  }, {
    submission: {
      action: async (fields) => {
        const instruction = fields.instruction().value().trim();
        if (instruction.length < 4) return { kind: 'length', message: '复练要求至少 4 个字', fieldTree: fields.instruction };
        await this.requestRevision(instruction);
        return undefined;
      },
    },
  });

  private async requestRevision(instruction: string) {
    this.revisionBusy.set(true);
    this.revisionFeedback.set(null);
    try {
      const saved = await this.revisionsApi.create({ sourceSessionId: this.id(), instruction });
      this.revision.set(saved);
      this.revisionFeedback.set({ error: false, message: '复练要求已发送给学员' });
    } catch (error) {
      this.revisionFeedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.revisionBusy.set(false);
    }
  }

  protected async markRevisionReviewed() {
    const rev = this.revision.hasValue() ? this.revision.value() : null;
    if (!rev || this.revisionBusy()) return;
    this.revisionBusy.set(true);
    this.revisionFeedback.set(null);
    try {
      const updated = await this.revisionsApi.markReviewed(rev.id);
      this.revision.set(updated);
      this.revisionFeedback.set({ error: false, message: '已标记为复核完成' });
    } catch (error) {
      this.revisionFeedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.revisionBusy.set(false);
    }
  }

  protected async startRevision() {
    const rev = this.revision.hasValue() ? this.revision.value() : null;
    if (!rev || this.revisionBusy()) return;
    this.revisionBusy.set(true);
    this.revisionFeedback.set(null);
    try {
      const s = await this.api.create({ revisionRequestId: rev.id });
      await this.router.navigate(['/interview', s.id]);
    } catch (error) {
      this.revisionFeedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.revisionBusy.set(false);
    }
  }

  protected readonly notesByQuestion = computed(() => {
    const map = new Map<number, ReviewNote>();
    if (this.savedNotes.hasValue()) {
      for (const note of this.savedNotes.value()) map.set(note.questionIndex, note);
    }
    return map;
  });

  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly noteStatusLabel = REVIEW_NOTE_STATUS_LABEL;
  protected readonly commentFeedback = signal<{ error: boolean; message: string } | null>(null);
  private readonly commentModel = linkedSignal(() => ({ comment: this.data.hasValue() ? this.data.value().report.coachComment ?? '' : '' }));
  protected readonly coachForm = form(this.commentModel, (path) => {
    maxLength(path.comment, 1000, { message: '点评不超过 1000 个字' });
  }, {
    submission: {
      action: async (fields) => this.saveCoachComment(fields.comment().value().trim() || null),
    },
  });

  /* 题目复盘笔记内联编辑 */
  protected readonly activeNoteQuestion = signal<number | null>(null);
  protected readonly noteBusy = signal(false);
  protected readonly noteFeedback = signal<{ questionIndex: number; error: boolean; message: string } | null>(null);
  private readonly noteModel = signal<{ note: string; status: ReviewNoteStatus }>({ note: '', status: 'pending' });
  protected readonly noteForm = form(this.noteModel, (path) => {
    maxLength(path.note, 2000, { message: '复盘笔记不超过 2000 个字' });
  }, {
    submission: {
      action: async (fields) => {
        const questionIndex = this.activeNoteQuestion();
        if (questionIndex === null) return undefined;
        const val = fields().value();
        await this.persistNote(questionIndex, val.note.trim(), val.status);
        return undefined;
      },
    },
  });

  protected openNoteEditor(questionIndex: number) {
    if (this.activeNoteQuestion() === questionIndex) {
      this.activeNoteQuestion.set(null);
      return;
    }
    const existing = this.notesByQuestion().get(questionIndex);
    this.noteFeedback.set(null);
    this.noteForm().reset({ note: existing?.note ?? '', status: existing?.status ?? 'pending' });
    this.activeNoteQuestion.set(questionIndex);
  }

  protected closeNoteEditor() {
    this.activeNoteQuestion.set(null);
    this.noteFeedback.set(null);
  }

  private async persistNote(questionIndex: number, note: string, status: ReviewNoteStatus) {
    const sessionId = this.id();
    this.noteBusy.set(true);
    this.noteFeedback.set(null);
    try {
      const existing = this.notesByQuestion().get(questionIndex);
      const saved = existing
        ? await this.notesApi.update(existing.id, { note, status })
        : await this.notesApi.save({ sessionId, questionIndex, note, status });
      if (sessionId !== this.id()) return;
      const current = this.savedNotes.hasValue() ? this.savedNotes.value() : [];
      const next = [...current.filter((x) => x.id !== saved.id), saved];
      this.savedNotes.set(next);
      this.noteFeedback.set({ questionIndex, error: false, message: '已保存到复盘本' });
    } catch (error) {
      if (sessionId === this.id()) this.noteFeedback.set({ questionIndex, error: true, message: toApiError(error).message });
    } finally {
      this.noteBusy.set(false);
    }
  }

  protected async removeNote(questionIndex: number) {
    const existing = this.notesByQuestion().get(questionIndex);
    if (!existing || this.noteBusy()) return;
    this.noteBusy.set(true);
    this.noteFeedback.set(null);
    try {
      await this.notesApi.remove(existing.id);
      if (this.savedNotes.hasValue()) {
        this.savedNotes.set(this.savedNotes.value().filter((x) => x.id !== existing.id));
      }
      this.activeNoteQuestion.set(null);
    } catch (error) {
      this.noteFeedback.set({ questionIndex, error: true, message: toApiError(error).message });
    } finally {
      this.noteBusy.set(false);
    }
  }

  protected async saveCoachComment(comment: string | null) {
    const id = this.id();
    this.commentFeedback.set(null);
    try {
      const report = await this.api.saveCoachComment(id, comment);
      if (id !== this.id() || !this.data.hasValue()) return;
      this.data.set({ ...this.data.value(), report });
      this.commentFeedback.set({ error: false, message: comment ? '点评已保存' : '点评已清除' });
    } catch (error) {
      if (id === this.id()) this.commentFeedback.set({ error: true, message: toApiError(error).message });
    }
  }

  protected readonly questions = computed(() => {
    if (!this.data.hasValue()) return [];
    const d = this.data.value();
    const notes = this.notesByQuestion();
    return reportQuestions(d.report, d.session.turns).map((item) => ({
      ...item,
      savedNote: notes.get(item.questionIndex) ?? null,
    }));
  });

  protected readonly verdict = computed(() => {
    const s = this.data.hasValue() ? this.data.value().report.totalScore : 0;
    return s >= 85 ? '可以直接上场' : s >= 70 ? '基本过关，细节还能更扎实' : s >= 55 ? '方向对了，需要更多练习' : '先把回答结构搭起来';
  });

  protected readonly weakest = computed(() => this.data.hasValue() ? lowestScore(this.data.value().report.dimensions) : null);
  protected readonly recommended = computed(() => lowestScore(this.questions().filter(q => q.rounds.length)));

  /** 平滑滚动到对应题目，并把焦点移过去，方便键盘和读屏用户 */
  protected jump(event: Event, index: number) {
    const target = document.getElementById(`q-${index}`);
    if (!target) return;
    event.preventDefault();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    target.focus({ preventScroll: true });
  }

  protected print() {
    window.print();
  }

  protected exportMarkdown() {
    if (!this.data.hasValue()) return;
    const { report, session } = this.data.value();
    const lines: string[] = [
      `# MockMate 面试报告 · ${session.position}`,
      '',
      `- 场景：${sceneLabel(session.scene)}`,
      `- 难度：${difficultyLabel(session.difficulty)}`,
      `- 总分：${report.totalScore} / 100（${this.verdict()}）`,
      `- 时间：${new Date(report.createdAt).toLocaleString('zh-CN')}`,
      '',
      '## 总评',
      '',
      report.summary,
      '',
      '## 五个维度',
      '',
      ...report.dimensions.map((d) => `- **${d.label}**：${d.score} 分 — ${d.comment}`),
      '',
      '## 逐题点评',
      '',
    ];
    for (const q of this.questions()) {
      lines.push(`### 第 ${q.questionIndex} 题（${q.score} 分${q.followups ? ` · 被追问 ${q.followups} 次` : ''}）`, '', `> ${q.question}`, '');
      for (const [i, round] of q.rounds.entries()) {
        if (i) lines.push(`> **追问 ${i}**　${round.prompt}`, '');
        lines.push(round.previous?.map(s => s.marked ? `==${s.text}==` : s.text).join('') ?? '当时未作答', '');
      }
      lines.push(`**点评**：${q.comment}`, '');
    }
    if (report.coachComment) {
      lines.push('## 教练点评', '', report.coachComment, '');
    }
    lines.push('## 下次可以这样改', '', ...report.suggestions.map((s) => `- ${s}`), '');
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mockmate-report-${session.id.slice(0, 8)}.md`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  protected errorMessage(err: unknown) {
    if (err instanceof ApiError && err.status === 404) return '这场面试还没有报告。可能面试尚未结束。';
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }
}
