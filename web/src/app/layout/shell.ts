import { Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { ROLE_LABEL } from '../core/models';
import { Wordmark } from '../shared/wordmark';

interface NavItem {
  path: string;
  label: string;
  exact?: boolean;
}

@Component({
  selector: 'mm-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Wordmark],
  host: { '(document:keydown.escape)': 'menuOpen.set(false)' },
  template: `
    <header class="bar" [class.menu-open]="menuOpen()">
      <div class="page bar-inner">
        <mm-wordmark link="/app" />
        <nav class="desk-nav" aria-label="主导航">
          @for (item of nav(); track item.path) {
            <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }">{{ item.label }}</a>
          }
        </nav>
        <div class="who">
          <a routerLink="/app/settings" class="nick" routerLinkActive="active" title="账号设置">
            <span class="avatar" aria-hidden="true">{{ initial() }}</span>
            {{ auth.user()?.nickname }}
            @if (auth.role() !== 'student') {
              <span class="role">{{ roleLabel[auth.role()!] }}</span>
            }
          </a>
          <button type="button" class="btn btn-quiet" (click)="logout()">退出</button>
        </div>
        <button
          type="button"
          class="menu-toggle"
          [attr.aria-expanded]="menuOpen()"
          aria-controls="mobile-menu"
          [attr.aria-label]="menuOpen() ? '关闭菜单' : '打开菜单'"
          (click)="menuOpen.set(!menuOpen())"
        >
          <span class="burger" aria-hidden="true"><span></span><span></span></span>
        </button>
      </div>

      @if (menuOpen()) {
        <div id="mobile-menu" class="sheet">
          <div class="page sheet-inner">
            <div class="me">
              <span class="avatar lg" aria-hidden="true">{{ initial() }}</span>
              <div>
                <p class="me-name">{{ auth.user()?.nickname }}<span class="visually-hidden">，</span><span class="role">{{ roleLabel[auth.role() ?? 'student'] }}</span></p>
                <p class="me-mail">{{ auth.user()?.email }}</p>
              </div>
            </div>
            <nav aria-label="主导航">
              @for (item of nav(); track item.path) {
                <a [routerLink]="item.path" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }">{{ item.label }}</a>
              }
            </nav>
            <div class="sheet-foot">
              <a routerLink="/app/settings" class="btn btn-ghost">账号设置</a>
              <button type="button" class="btn btn-quiet" (click)="logout()">退出登录</button>
            </div>
          </div>
        </div>
        <div class="scrim" aria-hidden="true" (click)="menuOpen.set(false)"></div>
      }
    </header>
    <main class="page main">
      <router-outlet />
    </main>
  `,
  styles: `
    .bar {
      position: sticky;
      top: 0;
      z-index: 20;
      border-bottom: 1px solid var(--rule);
      background: color-mix(in srgb, var(--paper) 88%, transparent);
      backdrop-filter: blur(8px);
    }
    .bar-inner {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      min-height: 3.75rem;
    }
    .desk-nav {
      display: flex;
      gap: var(--space-5);
      flex: 1;
    }
    .desk-nav a,
    .nick {
      position: relative;
      display: inline-flex;
      align-items: center;
      gap: var(--space-2);
      padding-block: var(--space-2);
      color: var(--graphite);
      text-decoration: none;
      font-size: var(--t-sm);
      font-weight: 600;
      white-space: nowrap;
    }
    .desk-nav a:hover,
    .desk-nav a.active,
    .nick:hover,
    .nick.active {
      color: var(--ink);
    }
    .desk-nav a.active::after {
      content: '';
      position: absolute;
      left: 0;
      right: 0;
      bottom: -0.95rem;
      height: 2px;
      background: var(--ink);
    }
    .who {
      display: flex;
      align-items: center;
      gap: var(--space-2);
    }
    .avatar {
      display: inline-grid;
      place-items: center;
      width: 1.75rem;
      height: 1.75rem;
      border-radius: 50%;
      background: var(--ink);
      color: var(--mark);
      font-family: var(--serif);
      font-size: var(--t-sm);
      font-weight: 700;
    }
    .avatar.lg {
      width: 2.75rem;
      height: 2.75rem;
      font-size: var(--t-md);
    }
    .role {
      margin-left: var(--space-1);
      padding: 0 var(--space-2);
      border-radius: var(--radius-s);
      background: var(--probe-soft);
      color: var(--probe);
      font-size: var(--t-xs);
      font-weight: 600;
    }
    .menu-toggle {
      display: none;
      margin-left: auto;
      width: 2.75rem;
      height: 2.75rem;
      border: 0;
      background: transparent;
      cursor: pointer;
    }
    .burger {
      position: relative;
      display: block;
      width: 1.25rem;
      height: 0.75rem;
      margin: auto;
    }
    .burger span {
      position: absolute;
      left: 0;
      right: 0;
      height: 2px;
      background: var(--ink);
      transition: transform 0.2s var(--ease), top 0.2s var(--ease);
    }
    .burger span:first-child {
      top: 0;
    }
    .burger span:last-child {
      top: calc(100% - 2px);
    }
    .menu-open .burger span:first-child {
      top: calc(50% - 1px);
      transform: rotate(45deg);
    }
    .menu-open .burger span:last-child {
      top: calc(50% - 1px);
      transform: rotate(-45deg);
    }
    .sheet {
      position: absolute;
      left: 0;
      right: 0;
      top: 100%;
      z-index: 2;
      background: var(--paper);
      border-bottom: 1px solid var(--rule);
      box-shadow: 0 24px 40px -28px rgb(21 33 59 / 45%);
      animation: drop 0.22s var(--ease);
    }
    @keyframes drop {
      from {
        transform: translateY(-6px);
      }
    }
    .sheet-inner {
      display: grid;
      gap: var(--space-4);
      padding-block: var(--space-4) var(--space-5);
    }
    .me {
      display: flex;
      align-items: center;
      gap: var(--space-3);
    }
    .me-name {
      font-weight: 700;
    }
    .me-mail {
      font-size: var(--t-xs);
      color: var(--muted);
    }
    .sheet nav {
      display: grid;
      border-top: 1px solid var(--rule);
    }
    .sheet nav a {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: var(--space-3) 0;
      border-bottom: 1px solid var(--rule-soft);
      font-weight: 600;
      text-decoration: none;
      color: var(--ink-soft);
    }
    .sheet nav a::after {
      content: '›' / '';
      color: var(--muted);
    }
    .sheet nav a.active {
      color: var(--ink);
    }
    .sheet nav a.active::before {
      content: '';
      width: 3px;
      align-self: stretch;
      margin-right: var(--space-3);
      background: var(--ink);
    }
    .sheet nav a.active {
      justify-content: flex-start;
    }
    .sheet nav a.active::after {
      margin-left: auto;
    }
    .sheet-foot {
      display: flex;
      justify-content: space-between;
    }
    /* .bar 的 backdrop-filter 会成为 fixed 元素的包含块，所以这里用 absolute + 视口高度 */
    .scrim {
      position: absolute;
      left: 0;
      right: 0;
      top: 100%;
      height: 100vh;
      z-index: 1;
      border: 0;
      background: rgb(21 33 59 / 25%);
    }
    .main {
      padding-block: var(--space-7) var(--space-8);
    }
    @media (min-width: 861px) {
      .sheet,
      .scrim {
        display: none;
      }
    }
    @media (max-width: 860px) {
      .desk-nav,
      .who {
        display: none;
      }
      .menu-toggle {
        display: block;
      }
      .main {
        padding-block: var(--space-5) var(--space-7);
      }
    }
  `,
})
export class Shell {
  protected readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  protected readonly roleLabel = ROLE_LABEL;
  protected readonly menuOpen = signal(false);
  protected readonly initial = computed(() => [...(this.auth.user()?.nickname ?? '·')][0]);

  protected readonly nav = computed<NavItem[]>(() => [
    { path: '/app', label: '练习台', exact: true },
    { path: '/app/new', label: '新建面试' },
    { path: '/app/notes', label: '复盘本' },
    { path: '/app/banks', label: '题库' },
    { path: '/app/camps', label: '训练营' },
    { path: '/app/materials', label: '材料库' },
    ...(this.auth.isAdmin() ? [{ path: '/app/admin', label: '管理' }] : []),
  ]);

  constructor() {
    this.router.events.pipe(takeUntilDestroyed()).subscribe((e) => {
      if (e instanceof NavigationEnd) this.menuOpen.set(false);
    });
  }

  async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/');
  }
}
