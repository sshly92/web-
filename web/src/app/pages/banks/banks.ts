import { Component, inject, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { REVIEW_LABEL, sceneLabel } from '../../core/models';
import { BankForm } from './bank-form';

@Component({
  selector: 'mm-banks',
  imports: [RouterLink, BankForm],
  template: `
    <header class="page-head">
      <div>
        <h1 class="page-title">题库</h1>
        <p class="page-lead">整理主问题和参考要点，用于模拟面试和训练营任务。</p>
      </div>
      @if (!creating()) {
        <button type="button" class="btn" (click)="creating.set(true)">创建题库</button>
      }
    </header>

    @if (creating()) {
      <section class="panel form-grid" aria-labelledby="create-bank">
        <h2 id="create-bank">创建题库</h2>
        <mm-bank-form (saved)="open($event.id)" (cancelled)="creating.set(false)" />
      </section>
    }

    <section class="section" aria-labelledby="bank-list">
      <div class="section-head">
        <h2 id="bank-list">{{ scope() === 'mine' ? '我的题库' : '公开题库' }}</h2>
        <div class="form-actions" aria-label="题库范围">
          <button type="button" class="btn btn-ghost btn-sm" [attr.aria-pressed]="scope() === 'mine'" (click)="scope.set('mine')">我的</button>
          <button type="button" class="btn btn-ghost btn-sm" [attr.aria-pressed]="scope() === 'public'" (click)="scope.set('public')">公开</button>
        </div>
      </div>
      @if (banks.error(); as error) {
        <p class="banner" role="alert">{{ errorMessage(error) }} <button class="btn btn-quiet" (click)="banks.reload()">重试</button></p>
      } @else if (!banks.hasValue()) {
        <p class="meta loading-skeleton" role="status">正在加载题库…</p>
      } @else {
        <ul class="rows">
          @for (bank of banks.value(); track bank.id) {
            <li class="bank-row">
              <div>
                <a class="row-link serif" [routerLink]="['/app/banks', bank.id]">{{ bank.name }}</a>
                <p class="meta">{{ sceneLabel(bank.scene) }}，{{ bank.questionCount }} 道题 @if (!bank.isMine) {，由 {{ bank.ownerNickname }} 创建}</p>
                @if (bank.description) { <p>{{ bank.description }}</p> }
              </div>
              <span class="tag" [class.tag-probe]="bank.reviewStatus === 'pending'" [class.tag-ok]="bank.reviewStatus === 'approved'">
                {{ reviewLabel[bank.reviewStatus] }}
              </span>
            </li>
          } @empty {
            <li class="empty-note">{{ scope() === 'mine' ? '还没有创建题库。' : '目前没有已公开的题库。' }}</li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .panel { max-width: var(--measure); }
    .panel h2 { font-size: var(--t-md); }
    .bank-row { display: flex; align-items: start; justify-content: space-between; gap: var(--space-4); overflow-wrap: anywhere; }
    .bank-row .row-link { font-size: var(--t-md); }
    .bank-row p:not(.meta) { margin-top: var(--space-2); max-width: var(--measure); }
    button[aria-pressed='true'] { background: var(--ink); color: var(--sheet); }
  `,
})
export class BanksPage {
  private readonly api = inject(BankService);
  private readonly router = inject(Router);
  protected readonly creating = signal(false);
  protected readonly scope = signal<'mine' | 'public'>('mine');
  protected readonly banks = resource({ params: this.scope, loader: ({ params }) => this.api.list(params) });
  protected readonly reviewLabel = REVIEW_LABEL;
  protected readonly sceneLabel = sceneLabel;
  protected readonly errorMessage = (error: unknown) => toApiError(error).message;

  protected open(id: string) {
    return this.router.navigate(['/app/banks', id]);
  }
}
