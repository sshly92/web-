import { DatePipe } from '@angular/common';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CampService, RevisionService } from '../../core/api';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { InterviewService } from '../../core/interview.service';
import { DIFFICULTIES, SCENES, STATUS_LABEL, difficultyLabel, sceneLabel, type Difficulty, type RevisionRequest, type Scene, type SessionListItem, type SessionMode } from '../../core/models';
import { ScoreChart } from '../../shared/score-chart';
import { jobForPosition } from '../jobs/jobs-catalog';

const PAGE_SIZE = 8;

@Component({
  selector: 'mm-dashboard',
  imports: [RouterLink, DatePipe, ScoreChart],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class DashboardPage {
  private readonly api = inject(InterviewService);
  private readonly camps = inject(CampService);
  private readonly revisionsApi = inject(RevisionService);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);
  protected readonly suggestedJob = computed(() => jobForPosition(this.auth.user()?.targetPosition));

  protected readonly scenes = SCENES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly cohortScene = signal<Scene | ''>('');
  protected readonly cohortDifficulty = signal<Difficulty | ''>('');
  protected readonly historyScene = signal<Scene | ''>('');
  protected readonly historyMode = signal<SessionMode | ''>('');
  protected readonly page = signal(1);

  protected readonly stats = resource({
    params: () => ({
      scene: this.cohortScene() || undefined,
      difficulty: this.cohortDifficulty() || undefined,
    }),
    loader: ({ params }) => this.api.stats(params),
  });
  protected readonly history = resource({
    params: () => ({
      page: this.page(),
      scene: this.historyScene() || undefined,
      mode: this.historyMode() || undefined,
    }),
    loader: ({ params }) => this.api.list({ page: params.page, pageSize: PAGE_SIZE, scene: params.scene, mode: params.mode }),
  });
  protected readonly active = resource({ loader: () => this.api.list({ status: 'in_progress', pageSize: 1 }) });
  protected readonly revisions = resource({
    loader: () => this.revisionsApi.list({ status: 'awaiting_revision' }),
  });
  protected readonly startingRevisionId = signal<string | null>(null);
  protected readonly revisionError = signal<string | null>(null);

  /** 我参加的训练营里还没完成的任务，按截止时间排序 */
  protected readonly todo = resource({
    loader: async () => {
      const camps = (await this.camps.list()).filter((c) => !c.isCoach);
      const details = await Promise.all(camps.map((c) => this.camps.get(c.id)));
      return details
        .flatMap((c) => c.assignments.filter((a) => a.myCompleted === 0).map((a) => ({ ...a, campName: c.name })))
        .sort((a, b) => (a.dueAt ?? '9').localeCompare(b.dueAt ?? '9'))
        .slice(0, 4);
    },
  });
  protected readonly coachCamps = resource({
    params: () => (this.auth.isCoach() ? true : undefined),
    loader: async () => (await this.camps.list()).filter((c) => c.isCoach).slice(0, 4),
  });

  protected readonly activeSession = computed(() => (this.active.hasValue() ? (this.active.value().items[0] ?? null) : null));
  protected readonly totalPages = computed(() => Math.max(1, Math.ceil((this.history.hasValue() ? this.history.value().total : 0) / PAGE_SIZE)));
  protected readonly trend = computed(() => (this.stats.hasValue() ? this.stats.value().trend : []));
  protected readonly dimensions = computed(() => (this.stats.hasValue() ? this.stats.value().dimensions : []));
  protected readonly comparison = computed(() => (this.stats.hasValue() ? this.stats.value().comparison : null));
  protected readonly hasCohortFilter = computed(() => !!this.cohortScene() || !!this.cohortDifficulty());
  protected readonly hasHistoryFilter = computed(() => !!this.historyScene() || !!this.historyMode());
  protected readonly weakest = computed(() => {
    const dims = this.dimensions().filter((d) => d.average !== null);
    return dims.length ? dims.reduce((a, b) => ((a.average ?? 0) <= (b.average ?? 0) ? a : b)) : null;
  });
  protected readonly quotaPercent = computed(() => {
    const q = this.stats.hasValue() ? this.stats.value().aiQuota : null;
    return q && q.limit > 0 ? Math.min(100, Math.round((q.used / q.limit) * 100)) : 0;
  });

  protected readonly greeting = (() => {
    const h = new Date().getHours();
    return h < 6 ? '夜深了' : h < 12 ? '早上好' : h < 18 ? '下午好' : '晚上好';
  })();

  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly statusLabel = STATUS_LABEL;

  protected errorMessage(err: unknown) {
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }

  protected linkFor(s: SessionListItem) {
    if (s.status === 'completed') return ['/app/report', s.id];
    if (s.status === 'cancelled') return null;
    return ['/interview', s.id];
  }

  protected actionLabel(s: SessionListItem) {
    return s.status === 'completed' ? '查看报告'
      : s.status === 'evaluating' ? '生成报告'
      : s.status === 'in_progress' || s.status === 'paused' ? '继续面试'
      : '';
  }

  /** 整行可点：点击行内任意空白处等同于点击行尾的链接 */
  protected openRow(s: SessionListItem, event: MouseEvent) {
    const link = this.linkFor(s);
    if (!link || (event.target as HTMLElement).closest('a, button')) return;
    void this.router.navigate(link);
  }

  protected setHistoryScene(value: Scene | '') {
    this.historyScene.set(value);
    this.page.set(1);
  }

  protected setHistoryMode(value: SessionMode | '') {
    this.historyMode.set(value);
    this.page.set(1);
  }

  protected formatDelta(delta: number) {
    return delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : '持平';
  }

  protected async startRevision(rev: RevisionRequest) {
    if (this.startingRevisionId()) return;
    this.startingRevisionId.set(rev.id);
    this.revisionError.set(null);
    try {
      const s = await this.api.create({ revisionRequestId: rev.id });
      await this.router.navigate(['/interview', s.id]);
    } catch (err) {
      this.revisionError.set(this.errorMessage(err));
    } finally {
      this.startingRevisionId.set(null);
    }
  }

  protected isOverdue(dueAt: string | null) {
    return !!dueAt && Date.parse(dueAt) < Date.now();
  }
}
