import { DatePipe } from '@angular/common';
import { Component, computed, inject, input, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, max, maxLength, min, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { BankService, CampService, RevisionService } from '../../core/api';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { InterviewService } from '../../core/interview.service';
import { DIFFICULTIES, REVISION_STATUS_LABEL, SCENES, STATUS_LABEL, difficultyLabel, sceneLabel, type Assignment, type Difficulty, type RevisionRequest, type Scene } from '../../core/models';

interface AssignmentModel {
  title: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  bankId: string;
  dueAt: string;
}

type CampTab = 'tasks' | 'board' | 'members' | 'sessions';

const emptyAssignment = (): AssignmentModel => ({
  title: '',
  scene: 'tech',
  position: '',
  difficulty: 'junior',
  questionCount: 5,
  bankId: '',
  dueAt: '',
});

@Component({
  selector: 'mm-camp-detail',
  imports: [RouterLink, DatePipe, FormRoot, FormField],
  templateUrl: './camp-detail.html',
  styleUrl: './camp-detail.css',
})
export class CampDetailPage {
  private readonly camps = inject(CampService);
  private readonly banks = inject(BankService);
  private readonly revisionsApi = inject(RevisionService);
  private readonly interviews = inject(InterviewService);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);

  readonly id = input.required<string>();

  protected readonly camp = resource({ params: () => this.id(), loader: ({ params }) => this.camps.get(params) });
  protected readonly isCoach = computed(() => this.camp.hasValue() && (this.camp.value().isCoach || this.auth.isAdmin()));
  private readonly coachParams = computed(() => (this.camp.hasValue() && this.isCoach() ? this.id() : undefined));
  protected readonly members = resource({ params: () => this.coachParams(), loader: ({ params }) => this.camps.members(params) });
  protected readonly sessions = resource({ params: () => this.coachParams(), loader: ({ params }) => this.camps.sessions(params) });
  protected readonly revisions = resource({ params: () => this.coachParams(), loader: ({ params }) => this.revisionsApi.list({ campId: params }) });
  protected readonly revisionBySession = computed(() => {
    const map = new Map<string, RevisionRequest>();
    if (this.revisions.hasValue()) {
      for (const r of this.revisions.value()) {
        map.set(r.sourceSessionId, r);
        if (r.revisionSessionId) map.set(r.revisionSessionId, r);
      }
    }
    return map;
  });
  protected readonly revisionStatusLabel = REVISION_STATUS_LABEL;
  protected readonly leaderboard = resource({ params: () => this.id(), loader: ({ params }) => this.camps.leaderboard(params) });

  protected readonly scenes = SCENES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly statusLabel = STATUS_LABEL;

  protected readonly actionError = signal<string | null>(null);
  protected readonly activeSessionId = signal<string | null>(null);
  protected readonly starting = signal<string | null>(null);
  protected readonly copied = signal(false);
  protected readonly showAssignmentForm = signal(false);
  protected readonly mutating = signal(false);

  /** 页面分成几个标签页，避免教练视图一屏滚到底 */
  protected readonly tab = signal<CampTab>('tasks');
  protected readonly pendingReviews = computed(() =>
    this.sessions.hasValue() ? this.sessions.value().filter((s) => s.totalScore !== null && !s.commented).length : 0,
  );
  protected readonly tabs = computed(() => {
    const d = this.camp.hasValue() ? this.camp.value() : null;
    const list: { id: CampTab; label: string; badge?: number }[] = [
      { id: 'tasks', label: '训练任务', badge: d?.assignments.length },
      { id: 'board', label: '排行榜' },
    ];
    if (this.isCoach()) {
      list.push({ id: 'members', label: '学员', badge: d?.memberCount });
      list.push({ id: 'sessions', label: '练习记录', badge: this.pendingReviews() || undefined });
    }
    return list;
  });
  protected readonly topScore = computed(() => (this.leaderboard.hasValue() ? Math.max(1, ...this.leaderboard.value().map((e) => e.bestScore)) : 100));

  protected onTabKey(event: KeyboardEvent) {
    const ids = this.tabs().map((t) => t.id);
    const i = ids.indexOf(this.tab());
    const next = event.key === 'ArrowRight' ? ids[(i + 1) % ids.length] : event.key === 'ArrowLeft' ? ids[(i - 1 + ids.length) % ids.length] : null;
    if (!next) return;
    event.preventDefault();
    this.tab.set(next);
    (document.getElementById(`tab-${next}`) as HTMLElement | null)?.focus();
  }

  private readonly assignmentModel = signal<AssignmentModel>(emptyAssignment());
  protected readonly bankOptions = resource({
    params: () => (this.showAssignmentForm() ? this.assignmentModel().scene : undefined),
    loader: async ({ params }) => (await this.banks.list('available', params)).filter((bank) => bank.questionCount > 0),
  });

  protected readonly assignmentForm = form(
    this.assignmentModel,
    (p) => {
      required(p.title, { message: '请填写任务标题' });
      maxLength(p.title, 40, { message: '不超过 40 个字' });
      required(p.position, { message: '请填写岗位或项目' });
      maxLength(p.position, 40, { message: '不超过 40 个字' });
      min(p.questionCount, 3);
      max(p.questionCount, 8);
    },
    {
      submission: {
        action: async (f) => {
          const v = f().value();
          if (!v.title.trim()) return { kind: 'required', message: '请填写任务标题', fieldTree: f.title };
          if (!v.position.trim()) return { kind: 'required', message: '请填写岗位或项目', fieldTree: f.position };
          this.actionError.set(null);
          try {
            await this.camps.addAssignment(this.id(), {
              title: v.title.trim(),
              scene: v.scene,
              position: v.position.trim(),
              difficulty: v.difficulty,
              questionCount: Number(v.questionCount),
              bankId: v.bankId || null,
              dueAt: v.dueAt ? new Date(v.dueAt).toISOString() : null,
            });
            f().reset(emptyAssignment());
            this.showAssignmentForm.set(false);
            this.camp.reload();
          } catch (err) {
            this.actionError.set((err as ApiError).message);
          }
          return undefined;
        },
      },
    },
  );

  protected isOverdue(a: Assignment) {
    return !!a.dueAt && Date.parse(a.dueAt) < Date.now();
  }

  protected async start(a: Assignment) {
    this.actionError.set(null);
    this.activeSessionId.set(null);
    this.starting.set(a.id);
    try {
      const s = await this.interviews.create({ assignmentId: a.id });
      await this.router.navigate(['/interview', s.id]);
    } catch (err) {
      const e = err as ApiError;
      this.actionError.set(e.message);
      if (e.code === 'SESSION_ALREADY_IN_PROGRESS') {
        const active = await this.interviews.list({ status: 'in_progress', pageSize: 1 }).catch(() => null);
        this.activeSessionId.set(active?.items[0]?.id ?? null);
      }
    } finally {
      this.starting.set(null);
    }
  }

  protected async copyCode(code: string) {
    this.actionError.set(null);
    try {
      await navigator.clipboard.writeText(code);
      this.copied.set(true);
      setTimeout(() => this.copied.set(false), 1600);
    } catch {
      this.actionError.set('无法自动复制，请选中邀请码后手动复制。');
    }
  }

  protected async run(fn: () => Promise<unknown>, after?: () => void) {
    this.actionError.set(null);
    this.mutating.set(true);
    try {
      await fn();
      after?.();
    } catch (err) {
      this.actionError.set((err as ApiError).message);
    } finally {
      this.mutating.set(false);
    }
  }

  protected resetCode() {
    if (!confirm('重置后旧邀请码立即失效，已加入的学员不受影响。继续？')) return;
    void this.run(() => this.camps.resetInviteCode(this.id()), () => this.camp.reload());
  }

  protected removeAssignment(a: Assignment) {
    if (!confirm(`删除任务「${a.title}」？学员已完成的面试记录会保留。`)) return;
    void this.run(() => this.camps.removeAssignment(this.id(), a.id), () => this.camp.reload());
  }

  protected removeMember(userId: string, nickname: string) {
    if (!confirm(`将 ${nickname} 移出训练营？`)) return;
    void this.run(() => this.camps.removeMember(this.id(), userId), () => {
      this.members.reload();
      this.camp.reload();
    });
  }

  protected async leave(userId: string | undefined) {
    if (!userId || !confirm('退出这个训练营？之后需要重新输入邀请码才能加入。')) return;
    await this.run(() => this.camps.removeMember(this.id(), userId), () => void this.router.navigateByUrl('/app/camps'));
  }

  protected async deleteCamp() {
    if (!confirm('删除训练营后，任务和成员关系都会被删除，学员的面试记录会保留。确定删除？')) return;
    await this.run(() => this.camps.remove(this.id()), () => void this.router.navigateByUrl('/app/camps'));
  }

  protected message(err: unknown) {
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }
}
