import { Component, computed, inject, resource, signal } from '@angular/core';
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
            先试着回答，再展开官方题目的答案、解析和参考资料。也可以选一个方向直接开始面试。
          }
        </p>
      </div>
      <div class="controls">
        <input class="input search" type="search" aria-label="搜索题库名称或简介" placeholder="搜索题库名称或简介"
          #search [value]="query()" (input)="query.set(search.value)" />
        @if (auth.isCoach() && !creating()) {
          <button type="button" class="btn" (click)="creating.set(true)">创建题库</button>
        }
      </div>
    </header>

    @if (creating()) {
      <section class="panel form-grid" aria-labelledby="create-bank">
        <h2 id="create-bank">创建题库</h2>
        <mm-bank-form (saved)="open($event.id)" (cancelled)="creating.set(false)" />
      </section>
    }

    <section class="section" aria-labelledby="bank-list">
      <div class="section-head">
        <div class="controls">
          <h2 id="bank-list">{{ scope() === 'mine' ? '我的题库' : '公开题库' }}</h2>
          @if (banks.hasValue() && !banks.isLoading()) {
            <span class="meta" role="status">{{ visible().length }} 个题库，共 {{ questionCount() }} 道题</span>
          }
        </div>
        <div class="controls">
          <div class="chip-row" role="group" aria-label="按场景筛选题库">
            <button type="button" class="chip" [attr.aria-pressed]="sceneFilter() === ''" (click)="sceneFilter.set('')">全部场景</button>
            @for (sc of scenes; track sc.value) {
              <button type="button" class="chip" [attr.aria-pressed]="sceneFilter() === sc.value" (click)="sceneFilter.set(sc.value)">{{ sc.label }}</button>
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
          @for (bank of visible(); track bank.id) {
            <li class="bank-row">
              <div class="bank-info">
                <div class="title-line">
                  <a class="row-link serif" [routerLink]="['/app/banks', bank.id]">{{ bank.name }}</a>
                  @if (bank.isOfficial) {
                    <span class="official">官方</span>
                  } @else if (bank.isMine) {
                    <span class="tag" [class.tag-probe]="bank.reviewStatus === 'pending'" [class.tag-ok]="bank.reviewStatus === 'approved'">
                      {{ reviewLabel[bank.reviewStatus] }}
                    </span>
                  } @else {
                    <span class="meta">{{ bank.ownerNickname }} 创建</span>
                  }
                </div>
                @if (bank.description) { <p class="description">{{ bank.description }}</p> }
              </div>
              <span class="bank-scene">{{ sceneLabel(bank.scene) }}</span>
              <span class="bank-total">{{ bank.questionCount }} 道题</span>
              <div class="row-actions">
                @if (bank.questionCount > 0) {
                  <a class="btn btn-ghost btn-sm" routerLink="/app/new"
                    [queryParams]="{ scene: bank.scene, bankId: bank.id, position: bank.suggestedPosition }">
                    用此题库开练<span class="visually-hidden">，{{ bank.name }}</span>
                  </a>
                }
              </div>
            </li>
          } @empty {
            <li class="empty-note">
              @if (query().trim() || sceneFilter()) {
                没有匹配的题库。
                <button type="button" class="btn btn-quiet btn-sm" (click)="query.set(''); sceneFilter.set('')">清除筛选</button>
              } @else if (scope() === 'mine') {
                还没有创建题库。可创建自己的题库，或切换到「公开」浏览官方题库。
              } @else { 当前没有已公开的题库。 }
            </li>
          }
        </ul>
      }
    </section>
  `,
  styles: `
    .panel { max-width: var(--measure); }
    .panel h2 { font-size: var(--t-md); }
    .section-head { flex-wrap: wrap; align-items: center; }
    .controls, .title-line { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
    .controls, .bank-info { min-width: 0; }
    .search { width: min(100%, 18rem); background-color: var(--sheet); }
    .chip-row { display: flex; flex-wrap: wrap; gap: var(--space-2); }
    .chip { padding: 0.25rem var(--space-3); border: 1px solid var(--rule); border-radius: 999px; background: transparent; color: var(--graphite); font-size: var(--t-xs); font-weight: 600; cursor: pointer; }
    .chip:hover { border-color: var(--ink); color: var(--ink); }
    .bank-row { display: grid; grid-template-columns: minmax(0, 1fr) 5rem 4.5rem 8rem; gap: var(--space-4); align-items: center; overflow-wrap: anywhere; }
    .bank-row:hover { background: var(--sheet); }
    .bank-row .row-link { font-size: var(--t-md); }
    .official { padding-inline: var(--space-1); font-size: var(--t-xs); font-weight: 700; background: linear-gradient(transparent 35%, var(--mark) 35% 92%, transparent 92%); }
    .description, .bank-total, .bank-scene { color: var(--graphite); font-size: var(--t-sm); }
    .description { margin-top: var(--space-1); }
    .bank-total { font-variant-numeric: tabular-nums; }
    .controls [role='status'] { color: var(--graphite); }
    .row-actions { justify-self: end; }
    button[aria-pressed='true'] { background: var(--ink); color: var(--sheet); }
    @media (max-width: 780px) {
      .bank-row { grid-template-columns: auto auto minmax(0, 1fr); gap: var(--space-2) var(--space-3); }
      .bank-info { grid-column: 1 / -1; }
      .row-actions .btn { padding-inline: var(--space-2); }
      .chip { padding: var(--space-2); }
      .chip-row { gap: var(--space-1); }
      .page-head .controls, .search { width: 100%; }
    }
    @media (max-width: 350px) {
      .chip { padding-inline: 0.375rem; }
    }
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
  protected readonly query = signal('');
  protected readonly visible = computed(() => {
    const text = this.query().trim().toLowerCase();
    const list = this.banks.hasValue() ? this.banks.value() : [];
    return text ? list.filter(bank => (bank.name + ' ' + bank.description).toLowerCase().includes(text)) : list;
  });
  protected readonly questionCount = computed(() => this.visible().reduce((total, bank) => total + bank.questionCount, 0));
  protected readonly sceneLabel = sceneLabel;
  protected readonly errorMessage = (error: unknown) => toApiError(error).message;

  protected open(id: string) {
    return this.router.navigate(['/app/banks', id]);
  }
}
