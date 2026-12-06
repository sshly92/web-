import { DatePipe } from '@angular/common';
import { Component, computed, inject, linkedSignal, resource, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { FormField, FormRoot, form, max, min, required } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { AdminService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { ROLE_LABEL, sceneLabel, type Role } from '../../core/models';

@Component({
  selector: 'mm-admin',
  imports: [DatePipe, FormsModule, RouterLink, FormField, FormRoot],
  templateUrl: './admin.html',
  styles: `
    .stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-4); margin: 0; }
    .stats div { border-top: 2px solid var(--ink); padding-top: var(--space-3); }
    .stats dt { color: var(--graphite); font-size: var(--t-sm); }
    .stats dd { margin: 0; }
    .stats strong { font-size: var(--t-xl); }
    .quota { grid-template-columns: minmax(0, 14rem) auto; align-items: end; justify-content: start; }
    .quota .field { align-self: start; }
    .quota-feedback { max-width: var(--measure); }
    .review-row, .pagination { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--space-3); }
    .filter { display: grid; grid-template-columns: minmax(0, 22rem) minmax(0, 11rem) auto; gap: var(--space-3); align-items: end; justify-content: start; }
    .table-wrap, .pagination, .notice, .banner { margin-top: var(--space-3); }
    .table td { overflow-wrap: anywhere; }
    .role-control { display: flex; gap: var(--space-2); align-items: center; min-width: 12rem; }
    .role-control .input { min-height: 2.1rem; padding-block: 0; }
    .nowrap { flex: none; white-space: nowrap; overflow-wrap: normal; }
    @media (max-width: 650px) { .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } .filter, .quota { grid-template-columns: 1fr; } }
  `,
})
export class AdminPage {
  private readonly api = inject(AdminService);
  protected readonly auth = inject(AuthService);
  protected readonly roles: Role[] = ['student', 'coach', 'admin'];
  protected readonly labels = ROLE_LABEL;
  protected readonly sceneLabel = sceneLabel;
  protected readonly message = (error: unknown) => toApiError(error).message;

  protected readonly overview = resource({ loader: () => this.api.overview() });
  protected readonly logs = resource({ loader: () => this.api.auditLogs() });
  protected readonly quotaFeedback = signal<{ error: boolean; message: string } | null>(null);
  private readonly currentQuota = computed(() => this.overview.hasValue() ? this.overview.value().aiDailyQuota : null);
  private readonly quotaModel = linkedSignal(() => ({ aiDailyQuota: this.currentQuota() }));
  protected readonly quotaForm = form(this.quotaModel, (path) => {
    required(path.aiDailyQuota, { message: '请填写每日额度' });
    min(path.aiDailyQuota, 0, { message: '额度至少为 0 次' });
    max(path.aiDailyQuota, 1_000_000, { message: '额度最多为 100 万次' });
  }, {
    submission: {
      action: async (fields) => {
        this.quotaFeedback.set(null);
        const quota = fields.aiDailyQuota().value();
        if (quota === null || !Number.isInteger(quota)) {
          return { kind: 'integer', message: '请输入整数次数', fieldTree: fields.aiDailyQuota };
        }
        try {
          const { aiDailyQuota } = await this.api.updateAiDailyQuota(quota);
          if (this.overview.hasValue()) this.overview.set({ ...this.overview.value(), aiDailyQuota });
          this.overview.reload();
          this.logs.reload();
          this.quotaFeedback.set({ error: false, message: aiDailyQuota === 0 ? 'AI 练习已暂停' : '每日额度已更新' });
        } catch (error) {
          this.quotaFeedback.set({ error: true, message: this.message(error) });
        }
        return undefined;
      },
    },
  });
  protected readonly query = signal<{ q?: string; role?: Role; page: number }>({ page: 1 });
  protected readonly users = resource({ params: this.query, loader: ({ params }) => this.api.users(params) });
  protected keyword = '';
  protected roleFilter: Role | '' = '';
  protected readonly busy = signal(false);
  protected readonly feedback = signal<{ error: boolean; message: string } | null>(null);

  protected search() {
    this.query.set({ q: this.keyword.trim(), role: this.roleFilter || undefined, page: 1 });
  }

  protected turnPage(page: number) {
    this.query.update((query) => ({ ...query, page }));
  }

  protected async review(bankId: string, decision: 'approved' | 'rejected') {
    await this.run(() => this.api.review(bankId, decision), decision === 'approved' ? '题库已通过审核' : '题库已退回');
  }

  protected async saveRole(userId: string, value: string) {
    const role = this.roles.find((option) => option === value);
    if (!role) return;
    await this.run(() => this.api.setRole(userId, role), '用户角色已更新');
  }

  private async run(action: () => Promise<unknown>, success: string) {
    this.busy.set(true);
    this.feedback.set(null);
    try {
      await action();
      this.feedback.set({ error: false, message: success });
      this.overview.reload();
      this.logs.reload();
      this.users.reload();
    } catch (error) {
      this.feedback.set({ error: true, message: this.message(error) });
    } finally {
      this.busy.set(false);
    }
  }
}
