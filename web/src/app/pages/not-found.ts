import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'mm-not-found',
  imports: [RouterLink],
  template: `
    <main class="page wrap">
      <p class="q serif">面试官：你要找的这一页，好像不在我们的题库里。</p>
      <p class="hint">链接可能写错了，或者页面已经被移走。</p>
      <a class="btn" routerLink="/">回到首页</a>
    </main>
  `,
  styles: `
    .wrap {
      min-height: 80vh;
      display: grid;
      align-content: center;
      justify-items: start;
      gap: var(--space-4);
    }
    .q {
      font-size: var(--t-xl);
      max-width: 20em;
    }
    .hint {
      color: var(--graphite);
      margin-bottom: var(--space-3);
    }
  `,
})
export class NotFoundPage {}
