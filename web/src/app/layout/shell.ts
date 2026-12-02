import { Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { Wordmark } from '../shared/wordmark';

@Component({
  selector: 'mm-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Wordmark],
  template: `
    <header class="bar">
      <div class="page bar-inner">
        <mm-wordmark link="/app" />
        <nav aria-label="主导航">
          <a routerLink="/app" routerLinkActive="active" [routerLinkActiveOptions]="{ exact: true }">练习台</a>
          <a routerLink="/app/new" routerLinkActive="active">新建面试</a>
        </nav>
        <div class="who">
          <span class="nick">{{ auth.user()?.nickname }}</span>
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
    nav a {
      position: relative;
      padding-block: var(--space-2);
      color: var(--graphite);
      text-decoration: none;
      font-size: var(--t-sm);
      font-weight: 600;
    }
    nav a:hover {
      color: var(--ink);
    }
    nav a.active {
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
      font-size: var(--t-sm);
      color: var(--graphite);
    }
    .main {
      padding-block: var(--space-7) var(--space-8);
    }
    @media (max-width: 640px) {
      .bar-inner {
        gap: var(--space-4);
      }
      .nick {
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

  async logout() {
    await this.auth.logout();
    await this.router.navigateByUrl('/');
  }
}
