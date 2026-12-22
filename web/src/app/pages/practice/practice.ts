import { Component, computed, inject, input, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { SCENES, type Scene } from '../../core/models';
import { Wordmark } from '../../shared/wordmark';
import { GUIDE_CONTENT, type PracticeQuestion } from '../guide/guide-content';
import { JOB_GUIDES } from '../jobs/job-guides';
import { findJob, interviewUrl, JOBS, type JobId } from '../jobs/jobs-catalog';
import { PracticeRound } from './practice-round';
import { readProgress, togglePracticed } from './practice-progress';

@Component({
  selector: 'mm-practice',
  imports: [RouterLink, Wordmark, PracticeRound],
  templateUrl: './practice.html',
  styleUrl: './practice.css',
})
export class PracticePage {
  readonly scene = input<string>();
  readonly question = input<string>();
  readonly job = input<string>();
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);
  protected readonly scenes = SCENES;
  protected readonly jobs = JOBS;
  protected readonly selectedJob = computed(() => findJob(this.job()));
  protected readonly sceneId = computed(() => SCENES.find(s => s.value === this.scene())?.value ?? 'tech');
  protected readonly interview = computed(() => {
    const job = this.selectedJob();
    if (job) return {
      hint: '带入「' + job.position + '」，由 AI 重新出题。',
      params: { scene: job.scene, position: job.position },
      redirect: interviewUrl(job),
    };
    return {
      hint: '带上这个场景，按目标岗位或项目开始一场模拟面试。',
      params: { scene: this.sceneId() },
      redirect: '/app/new?scene=' + this.sceneId(),
    };
  });
  protected readonly questions = computed<(PracticeQuestion & { sample?: string })[]>(() => {
    const job = this.selectedJob();
    return job ? JOB_GUIDES[job.id].questions : GUIDE_CONTENT[this.sceneId()].questions;
  });
  protected readonly current = computed(() => this.questions().find(q => q.id === this.question()) ?? this.questions()[0]);
  protected readonly exercise = computed(() => {
    const { id, topic, prompt, followUp } = this.current();
    return { id, topic, rounds: [{ prompt }, { prompt: followUp }] };
  });
  protected readonly busy = signal(false);
  protected readonly progress = signal(readProgress(
    [...Object.values(GUIDE_CONTENT), ...Object.values(JOB_GUIDES)].flatMap(guide => guide.questions),
  ));
  protected readonly storageError = signal(false);
  protected readonly practiced = computed(() => this.questions().filter(q => this.progress().has(q.id)).length);

  protected switchGroup(group: { job: JobId } | { scene: Scene }, question?: string) {
    if (this.busy()) return;
    this.storageError.set(false);
    void this.router.navigate(['/practice'], { queryParams: { ...group, question }, replaceUrl: true });
  }

  protected choose(question: string) {
    if (question === this.current().id) return;
    const job = this.selectedJob();
    this.switchGroup(job ? { job: job.id } : { scene: this.sceneId() }, question);
  }

  protected next() {
    const questions = this.questions();
    const offset = questions.indexOf(this.current()) + 1;
    const others = [...questions.slice(offset), ...questions.slice(0, offset - 1)];
    const next = others.find(q => !this.progress().has(q.id)) ?? others[0];
    this.choose(next.id);
  }

  protected toggleProgress() {
    try {
      this.progress.set(togglePracticed(this.progress(), this.current().id));
      this.storageError.set(false);
    } catch {
      this.storageError.set(true);
    }
  }
}
