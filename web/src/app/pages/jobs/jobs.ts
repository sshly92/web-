import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { sceneLabel } from '../../core/models';
import { Wordmark } from '../../shared/wordmark';
import { readProgress } from '../practice/practice-progress';
import { JOB_GUIDES } from './job-guides';
import { findJob, interviewUrl, jobForPosition, JOBS } from './jobs-catalog';

@Component({
  selector: 'mm-jobs',
  imports: [RouterLink, Wordmark],
  templateUrl: './jobs.html',
  styleUrl: './jobs.css',
})
export class JobsPage {
  readonly job = input<string>();
  protected readonly auth = inject(AuthService);
  protected readonly sceneLabel = sceneLabel;
  protected readonly interviewUrl = interviewUrl;
  protected readonly match = computed(() => jobForPosition(this.auth.user()?.targetPosition));
  protected readonly selected = computed(() => findJob(this.job()) ?? this.match() ?? JOBS[0]);
  protected readonly guide = computed(() => JOB_GUIDES[this.selected().id]);
  protected readonly questions = Object.values(JOB_GUIDES).flatMap(guide => guide.questions);
  protected readonly practiced = readProgress(this.questions);
  protected readonly progress = JOBS.map(job => {
    const questions = JOB_GUIDES[job.id].questions;
    return { job, done: questions.filter(question => this.practiced.has(question.id)).length, total: questions.length };
  });
  protected readonly next = computed(() => this.guide().questions.find(question => !this.practiced.has(question.id)));
  protected readonly practiceLabel = computed(() => {
    if (!this.next()) return '从头再练';
    return this.guide().questions.some(q => this.practiced.has(q.id)) ? '继续专项练习' : '开始专项练习';
  });
}
