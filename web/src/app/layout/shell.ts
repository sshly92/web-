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
  mobileOnly?: boolean;
}

@Component({
  selector: 'mm-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Wordmark],
  template: `
    <header class="bar">
      <div class="page bar-inner">
        <mm-wordmark link="/app" />
        <button type="button" class="menu-toggle btn btn-quiet" [attr.aria-expanded]="menuOpen()" aria-controls="main-nav" (click)="menuOpen.set(!menuOpen())">
          {{ menuOpen() ? '收起' : '菜单' }}
        </button>
        <nav id="main-nav" aria-label="主导航" [class.open]="menuOpen()">
          @for (item of nav(); track item.path) {
            <a [routerLink]="item.path" [class.mobile-link]="item.mobileOnly" routerLinkActive="active" ariaCurrentWhenActive="page" [routerLinkActiveOptions]="{ exact: !!item.exact }">{{ item.label }}</a>
          }
        </nav>
        <div class="who">
          <a routerLink="/app/settings" class="nick" routerLinkActive="active">
            {{ auth.user()?.nickname }}
            @if (auth.role() !== 'student') {
              <span class="role">{{ roleLabel[auth.role()!] }}</span>
            }
          </a>
          <button type="button" class="btn btn-quiet" (click)="logout()">退出</button>
        </div>
      </div>
    </header>
    <main class="page main">
      <router-outlet />
    </main>
  `,
  styles: `
    .bar {
      border-bottom: 1px solid var(--rule);
      background: color-mix(in srgb, var(--paper) 88%, transparent);
      backdrop-filter: blur(8px);
      position: sticky;
      top: 0;
      z-index: 10;
    }
    .bar-inner {
      display: flex;
      align-items: center;
      gap: var(--space-6);
      min-height: 3.75rem;
    }
    nav {
      display: flex;
      gap: var(--space-5);
      flex: 1;
    }
    nav a,
    .nick {
      position: relative;
      padding-block: var(--space-2);
      color: var(--graphite);
      text-decoration: none;
      font-size: var(--t-sm);
      font-weight: 600;
      white-space: nowrap;
    }
    nav a:hover,
    nav a.active,
    .nick:hover,
    .nick.active {
      color: var(--ink);
    }
    nav a.active::after {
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
    .role {
      margin-left: var(--space-1);
      padding: 0 var(--space-2);
      border-radius: var(--radius-s);
      background: var(--probe-soft);
      color: var(--probe);
      font-size: var(--t-xs);
    }
    .menu-toggle {
      display: none;
    }
    .mobile-link {
      display: none;
    }
    .main {
      padding-block: var(--space-7) var(--space-8);
    }
    @media (max-width: 820px) {
      .bar-inner {
        flex-wrap: wrap;
        gap: 0 var(--space-4);
      }
      .menu-toggle {
        display: inline-flex;
        margin-left: auto;
        order: 2;
      }
      .who {
        order: 1;
        margin-left: auto;
      }
      .nick {
        display: none;
      }
      nav {
        display: none;
        order: 3;
        flex-basis: 100%;
        flex-direction: column;
        gap: 0;
        padding-bottom: var(--space-3);
      }
      nav.open {
        display: flex;
      }
      .mobile-link {
        display: block;
      }
      nav a {
        padding-block: var(--space-3);
        border-top: 1px solid var(--rule-soft);
      }
      nav a.active::after {
        display: none;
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

  protected readonly nav = computed<NavItem[]>(() => [
    { path: '/app', label: '练习台', exact: true },
    { path: '/app/new', label: '新建面试' },
    { path: '/app/camps', label: '训练营' },
    { path: '/app/materials', label: '材料库' },
    ...(this.auth.isCoach() ? [{ path: '/app/banks', label: '题库' }] : []),
    ...(this.auth.isAdmin() ? [{ path: '/app/admin', label: '管理' }] : []),
    { path: '/app/settings', label: '账号设置', mobileOnly: true },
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
