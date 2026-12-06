import { Component, inject, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, minLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { CampService } from '../../core/api';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'mm-camps',
  imports: [FormRoot, FormField, RouterLink],
  template: `
    <header class="page-head">
      <div>
        <h1 class="page-title">训练营</h1>
        <p class="page-lead">
          @if (auth.isCoach()) {
            创建训练营，把邀请码发给学员。你布置的任务和学员的报告都在营里查看。
          } @else {
            加入教练创建的训练营，按任务练习，并看到自己在营里的排名。
          }
        </p>
      </div>
    </header>

    <div class="forms" [class.two]="auth.isCoach()">
      <form class="panel" [formRoot]="joinForm" novalidate>
        <h2 class="panel-title">加入训练营</h2>
        <label class="field">
          <span class="field-label">邀请码</span>
          <input class="input code" [formField]="joinForm.inviteCode" placeholder="例如 K7QX2M" autocomplete="off"
                 [class.is-invalid]="joinForm.inviteCode().touched() && joinForm.inviteCode().invalid()" />
          @if (joinForm.inviteCode().touched()) {
            @for (e of joinForm.inviteCode().errors(); track e.kind) {
              <span class="field-error">{{ e.message }}</span>
            }
          }
        </label>
        <button class="btn" type="submit" [disabled]="joinForm().submitting()">{{ joinForm().submitting() ? '正在加入…' : '加入' }}</button>
      </form>

      @if (auth.isCoach()) {
        <form class="panel" [formRoot]="createForm" novalidate>
          <h2 class="panel-title">创建训练营</h2>
          <label class="field">
            <span class="field-label">名称</span>
            <input class="input" [formField]="createForm.name" placeholder="例如：2027 秋招前端冲刺"
                   [class.is-invalid]="createForm.name().touched() && createForm.name().invalid()" />
            @if (createForm.name().touched()) {
              @for (e of createForm.name().errors(); track e.kind) {
                <span class="field-error">{{ e.message }}</span>
              }
            }
          </label>
          <label class="field">
            <span class="field-label">简介（可选）</span>
            <input class="input" [formField]="createForm.description" placeholder="写给学员看的一句话" />
          </label>
          @if (createError()) {
            <p class="field-error">{{ createError() }}</p>
          }
          <button class="btn" type="submit" [disabled]="createForm().submitting()">创建训练营</button>
        </form>
      }
    </div>

    <section class="section" aria-labelledby="my-camps">
      <div class="section-head"><h2 id="my-camps">我的训练营</h2></div>
      @if (camps.isLoading() && !camps.hasValue()) {
        <p class="meta loading-skeleton" role="status">正在加载…</p>
      } @else if (camps.error()) {
        <p class="banner" role="alert">{{ message(camps.error()) }} <button class="btn btn-quiet" (click)="camps.reload()">重试</button></p>
      } @else if (camps.value()?.length === 0) {
        <p class="empty-note">
          <span class="serif">还没有加入任何训练营。</span>
          向你的老师或学长要一个邀请码，填在上面就能加入。
        </p>
      } @else {
        <ul class="rows">
          @for (c of camps.value(); track c.id) {
            <li class="camp">
              <div>
                <a class="row-link" [routerLink]="['/app/camps', c.id]">{{ c.name }}</a>
                @if (c.isCoach) {
                  <span class="tag tag-probe">我是教练</span>
                }
                <p class="meta">教练 {{ c.coachNickname }}，{{ c.memberCount }} 名学员，{{ c.assignmentCount }} 个任务</p>
              </div>
              @if (c.description) {
                <p class="desc">{{ c.description }}</p>
              }
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .forms {
      display: grid;
      gap: var(--space-5);
      max-width: 28rem;
    }
    .forms.two {
      grid-template-columns: repeat(2, minmax(0, 1fr));
      max-width: none;
    }
    .panel {
      display: grid;
      gap: var(--space-4);
      align-content: start;
      justify-items: start;
    }
    .panel .field {
      width: 100%;
    }
    .panel-title {
      font-size: var(--t-md);
    }
    .code {
      font-size: var(--t-md);
      letter-spacing: 0.2em;
      text-transform: uppercase;
    }
    .camp {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: var(--space-5);
      align-items: start;
    }
    .camp .tag {
      margin-left: var(--space-2);
    }
    .desc {
      font-size: var(--t-sm);
      color: var(--graphite);
    }
    @media (max-width: 760px) {
      .forms.two,
      .camp {
        grid-template-columns: 1fr;
      }
      .camp {
        gap: var(--space-2);
      }
    }
  `,
})
export class CampsPage {
  protected readonly auth = inject(AuthService);
  private readonly api = inject(CampService);
  private readonly router = inject(Router);

  protected readonly camps = resource({ loader: () => this.api.list() });
  protected readonly createError = signal<string | null>(null);

  protected readonly joinForm = form(
    signal({ inviteCode: '' }),
    (p) => {
      required(p.inviteCode, { message: '请填写邀请码' });
      minLength(p.inviteCode, 4, { message: '邀请码至少 4 位' });
      maxLength(p.inviteCode, 16, { message: '邀请码不超过 16 位' });
    },
    {
      submission: {
        action: async (f) => {
          try {
            const camp = await this.api.join(f.inviteCode().value().trim());
            await this.router.navigate(['/app/camps', camp.id]);
            return undefined;
          } catch (err) {
            return { kind: 'server', message: (err as ApiError).message, fieldTree: f.inviteCode };
          }
        },
      },
    },
  );

  protected readonly createForm = form(
    signal({ name: '', description: '' }),
    (p) => {
      required(p.name, { message: '请填写训练营名称' });
      maxLength(p.name, 40, { message: '不超过 40 个字' });
      maxLength(p.description, 300, { message: '不超过 300 个字' });
    },
    {
      submission: {
        action: async (f) => {
          this.createError.set(null);
          try {
            const camp = await this.api.create({ name: f.name().value().trim(), description: f.description().value().trim() });
            await this.router.navigate(['/app/camps', camp.id]);
          } catch (err) {
            this.createError.set((err as ApiError).message);
          }
          return undefined;
        },
      },
    },
  );

  protected message(err: unknown) {
    return err instanceof ApiError ? err.message : '加载失败，请稍后重试';
  }
}
