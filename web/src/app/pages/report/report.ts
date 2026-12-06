import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ApiError, toApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import { difficultyLabel, sceneLabel, type Turn } from '../../core/models';
import { Radar } from '../../shared/radar';

interface Segment {
  text: string;
  marked: boolean;
}

/** 把回答按"亮点"切成片段，用于荧光笔标记 */
export function markSegments(text: string, highlights: string[]): Segment[] {
  const needles = highlights.map((h) => h.replace(/…$/, '').trim()).filter((h) => h.length >= 4);
  const ranges: [number, number][] = [];
  for (const n of needles) {
    const at = text.indexOf(n);
    if (at >= 0) ranges.push([at, at + n.length]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const out: Segment[] = [];
  let pos = 0;
  for (const [start, end] of ranges) {
    if (start < pos) continue;
    if (start > pos) out.push({ text: text.slice(pos, start), marked: false });
    out.push({ text: text.slice(start, end), marked: true });
    pos = end;
  }
  if (pos < text.length) out.push({ text: text.slice(pos), marked: false });
  return out;
}

@Component({
  selector: 'mm-report',
  imports: [RouterLink, DatePipe, Radar, FormField, FormRoot],
  templateUrl: './report.html',
  styleUrl: './report.css',
})
export class ReportPage {
  private readonly api = inject(InterviewService);
  readonly id = input.required<string>();
  readonly camp = input<string>();

  protected readonly data = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const [report, session] = await Promise.all([this.api.getReport(params), this.api.get(params)]);
      return { report, session };
    },
  });

  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly commentFeedback = signal<{ error: boolean; message: string } | null>(null);
  private readonly commentModel = linkedSignal(() => ({ comment: this.data.hasValue() ? this.data.value().report.coachComment ?? '' : '' }));
  protected readonly coachForm = form(this.commentModel, (path) => {
    maxLength(path.comment, 1000, { message: '点评不超过 1000 个字' });
  }, {
    submission: {
      action: async (fields) => this.saveCoachComment(fields.comment().value().trim() || null),
    },
  });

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
    const answersBy = new Map<number, Turn[]>();
    for (const t of d.session.turns) if (t.kind === 'answer') answersBy.set(t.questionIndex, [...(answersBy.get(t.questionIndex) ?? []), t]);
    const followupsBy = (n: number) => d.session.turns.filter((t) => t.kind === 'followup' && t.questionIndex === n).length;
    return d.report.items.map((item) => ({
      ...item,
      followups: followupsBy(item.questionIndex),
      answers: (answersBy.get(item.questionIndex) ?? []).map((a) => markSegments(a.content, item.highlights)),
    }));
  });

  protected readonly verdict = computed(() => {
    const s = this.data.hasValue() ? this.data.value().report.totalScore : 0;
    return s >= 85 ? '可以直接上场' : s >= 70 ? '基本过关，细节还能更扎实' : s >= 55 ? '方向对了，需要更多练习' : '先把回答结构搭起来';
  });

  protected readonly weakestKey = computed(() => {
    const dims = this.data.hasValue() ? this.data.value().report.dimensions : [];
    return dims.length ? dims.reduce((a, b) => (a.score <= b.score ? a : b)).key : null;
  });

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

  protected errorMessage(err: unknown) {
    if (err instanceof ApiError && err.status === 404) return '这场面试还没有报告。可能面试尚未结束。';
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }
}
