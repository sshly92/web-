import { Component, inject, resource, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { REVIEW_LABEL, SCENES, sceneLabel, type Scene } from '../../core/models';
import { BankForm } from './bank-form';

@Component({
  selector: 'mm-banks',
  imports: [RouterLink, BankForm],
  template: `
    <header class="page-head">
      <div>
        <h1 class="page-title">题库</h1>
        <p class="page-lead">
          @if (auth.isCoach()) {
            整理主问题和参考要点，用于模拟面试和训练营任务；也可以浏览平台已公开的题库。
          } @else {
            浏览已审核通过的公开题库，挑选感兴趣的题库直接开始模拟面试。
          }
        </p>
      </div>
      @if (auth.isCoach() && !creating()) {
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
        <div class="controls">
          <div class="chip-row" role="group" aria-label="按场景筛选题库">
            <button type="button" class="chip" [class.active]="sceneFilter() === ''" (click)="sceneFilter.set('')">全部场景</button>
            @for (sc of scenes; track sc.value) {
              <button type="button" class="chip" [class.active]="sceneFilter() === sc.value" (click)="sceneFilter.set(sc.value)">{{ sc.label }}</button>
            }
          </div>
          @if (auth.isCoach()) {
            <div class="form-actions" aria-label="题库范围">
              <button type="button" class="btn btn-ghost btn-sm" [attr.aria-pressed]="scope() === 'mine'" (click)="scope.set('mine')">我的</button>
              <button type="button" class="btn btn-ghost btn-sm" [attr.aria-pressed]="scope() === 'public'" (click)="scope.set('public')">公开</button>
            </div>
          }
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
              <div class="row-actions">
                @if (bank.questionCount > 0) {
                  <a class="btn btn-ghost btn-sm" routerLink="/app/new" [queryParams]="{ scene: bank.scene, bankId: bank.id }">用此题库开练</a>
                }
                <span class="tag" [class.tag-probe]="bank.reviewStatus === 'pending'" [class.tag-ok]="bank.reviewStatus === 'approved'">
                  {{ reviewLabel[bank.reviewStatus] }}
                </span>
              </div>
            </li>
          } @empty {
            <li class="empty-note">{{ scope() === 'mine' ? '还没有创建题库。' : '当前筛选下没有已公开的题库。' }}</li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .panel { max-width: var(--measure); }
    .panel h2 { font-size: var(--t-md); }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .chip-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .chip { padding: 0.25rem var(--space-3); border: 1px solid var(--rule); border-radius: 999px; background: transparent; color: var(--graphite); font-size: var(--t-xs); font-weight: 600; cursor: pointer; }
    .chip:hover { border-color: var(--ink); color: var(--ink); }
    .chip.active { background: var(--ink); border-color: var(--ink); color: var(--paper); }
    .bank-row { display: flex; flex-wrap: wrap; align-items: start; justify-content: space-between; gap: var(--space-4); overflow-wrap: anywhere; }
    .bank-row .row-link { font-size: var(--t-md); }
    .bank-row p:not(.meta) { margin-top: var(--space-2); max-width: var(--measure); }
    .row-actions { display: flex; align-items: center; gap: var(--space-3); flex-shrink: 0; }
    button[aria-pressed='true'] { background: var(--ink); color: var(--sheet); }
  `,
})
export class BanksPage {
  private readonly api = inject(BankService);
  private readonly router = inject(Router);
  protected readonly auth = inject(AuthService);
  protected readonly creating = signal(false);
  protected readonly scope = signal<'mine' | 'public'>(this.auth.isCoach() ? 'mine' : 'public');
  protected readonly sceneFilter = signal<Scene | ''>('');
  protected readonly scenes = SCENES;
  protected readonly banks = resource({
    params: () => ({ scope: this.scope(), scene: this.sceneFilter() || undefined }),
    loader: ({ params }) => this.api.list(params.scope, params.scene),
  });
  protected readonly reviewLabel = REVIEW_LABEL;
  protected readonly sceneLabel = sceneLabel;
  protected readonly errorMessage = (error: unknown) => toApiError(error).message;

  protected open(id: string) {
    return this.router.navigate(['/app/banks', id]);
  }
}
