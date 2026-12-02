import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, resource } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api-error';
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
  imports: [RouterLink, DatePipe, Radar],
  templateUrl: './report.html',
  styleUrl: './report.css',
})
export class ReportPage {
  private readonly api = inject(InterviewService);
  readonly id = input.required<string>();

  protected readonly data = resource({
    params: () => this.id(),
    loader: async ({ params }) => {
      const [report, session] = await Promise.all([this.api.getReport(params), this.api.get(params)]);
      return { report, session };
    },
  });

  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;

  protected readonly questions = computed(() => {
    const d = this.data.value();
    if (!d) return [];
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
    const s = this.data.value()?.report.totalScore ?? 0;
    return s >= 85 ? '可以直接上场' : s >= 70 ? '基本过关，细节还能更扎实' : s >= 55 ? '方向对了，需要更多练习' : '先把回答结构搭起来';
  });

  protected errorMessage(err: unknown) {
    if (err instanceof ApiError && err.status === 404) return '这场面试还没有报告。可能面试尚未结束。';
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }
}
