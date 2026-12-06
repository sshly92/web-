import { DatePipe } from '@angular/common';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { InterviewService } from '../../core/interview.service';
import { STATUS_LABEL, difficultyLabel, sceneLabel, type SessionListItem } from '../../core/models';
import { Sparkline } from '../../shared/sparkline';

const PAGE_SIZE = 8;

@Component({
  selector: 'mm-dashboard',
  imports: [RouterLink, DatePipe, Sparkline],
  templateUrl: './dashboard.html',
  styleUrl: './dashboard.css',
})
export class DashboardPage {
  private readonly api = inject(InterviewService);
  protected readonly auth = inject(AuthService);

  protected readonly page = signal(1);
  protected readonly stats = resource({ loader: () => this.api.stats() });
  protected readonly history = resource({ params: () => this.page(), loader: ({ params }) => this.api.list({ page: params, pageSize: PAGE_SIZE }) });
  protected readonly active = resource({ loader: () => this.api.list({ status: 'in_progress', pageSize: 1 }) });

  protected readonly activeSession = computed(() => this.active.hasValue() ? this.active.value().items[0] ?? null : null);
  protected readonly totalPages = computed(() => Math.max(1, Math.ceil((this.history.hasValue() ? this.history.value().total : 0) / PAGE_SIZE)));
  protected readonly trend = computed(() => this.stats.hasValue() ? this.stats.value().trend.map((t) => t.score) : []);
  protected readonly weakest = computed(() => {
    if (!this.stats.hasValue()) return null;
    const dims = this.stats.value().dimensions.filter((d) => d.average !== null);
    return dims.length ? dims.reduce((a, b) => ((a.average ?? 0) <= (b.average ?? 0) ? a : b)) : null;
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
    return s.status === 'completed' ? '查看报告' : s.status === 'evaluating' ? '生成报告'
      : s.status === 'in_progress' || s.status === 'paused' ? '继续面试' : '';
  }
}
