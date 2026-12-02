import { Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'mm-wordmark',
  imports: [RouterLink],
  template: `<a [routerLink]="link()" class="wordmark" aria-label="MockMate 首页"><span class="m">Mock</span>Mate</a>`,
  styles: `
    .wordmark {
      font-family: var(--serif);
      font-weight: 700;
      font-size: 1.3rem;
      letter-spacing: -0.01em;
      text-decoration: none;
      color: var(--ink);
    }
    .m {
      background: linear-gradient(transparent 58%, var(--mark) 58%, var(--mark) 94%, transparent 94%);
    }
  `,
})
export class Wordmark {
  readonly link = input('/');
}
