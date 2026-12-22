import { Component, computed, inject, input, linkedSignal, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, toApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import { sceneLabel } from '../../core/models';
import { reportQuestions } from '../../shared/transcript';
import { Wordmark } from '../../shared/wordmark';
import { PracticeRound } from './practice-round';
import { PracticeNote } from './practice-note';
import { lowestScore, trainingOptions } from './training-focus';

@Component({
  selector: 'mm-report-practice',
  imports: [RouterLink, Wordmark, PracticeRound, PracticeNote],
  templateUrl: './report-practice.html',
  styleUrl: './report-practice.css',
})
export class ReportPracticePage {
  readonly sessionId = input.required<string>();
  readonly questionIndex = input.required<string>();
  private readonly api = inject(InterviewService);
  private readonly router = inject(Router);
  protected readonly busy = signal(false);
  protected readonly sceneLabel = sceneLabel;
  protected readonly data = resource({
    params: () => this.sessionId(),
    loader: async ({ params: id }) => {
      if (!/^[\w-]{1,64}$/.test(id)) throw new ApiError(404, 'INVALID_ID', '场次链接无效。');
      const session = await this.api.get(id);
      if (session.access !== 'owner') throw new ApiError(403, 'NOT_OWNER', '只能口述重练自己的面试题。');
      if (session.status !== 'completed') throw new ApiError(409, 'NOT_READY', '请先完成面试并生成报告。');
      const report = await this.api.getReport(id);
      const questions = reportQuestions(report, session.turns)
        .filter(q => q.rounds.length)
        .sort((a, b) => a.questionIndex - b.questionIndex);
      const dimensions = trainingOptions(report.dimensions);
      return { session, questions, dimensions, weakest: lowestScore(dimensions) };
    },
  });
  protected readonly current = computed(() => this.data.hasValue()
    ? this.data.value().questions.find(q => String(q.questionIndex) === this.questionIndex()) : undefined);
  protected readonly exercise = computed(() => {
    const q = this.current();
    if (!q) return null;
    return { id: 'question-' + q.questionIndex, topic: '第 ' + q.questionIndex + ' 题', rounds: q.rounds };
  });
  protected readonly focus = linkedSignal(() => this.data.hasValue() ? this.data.value().weakest : null);

  protected choose(index: number) {
    if (this.busy() || !this.data.hasValue()) return;
    const question = this.data.value().questions[index];
    if (question) void this.router.navigate(['/practice/report', this.sessionId(), question.questionIndex], { replaceUrl: true });
  }

  protected next() {
    const current = this.current();
    if (!current || !this.data.hasValue()) return;
    const questions = this.data.value().questions;
    this.choose((questions.indexOf(current) + 1) % questions.length);
  }

  protected errorMessage(error: unknown) {
    return toApiError(error).message;
  }
}
