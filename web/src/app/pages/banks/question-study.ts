import { Component, inject, input, resource, signal } from '@angular/core';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';

@Component({
  selector: 'mm-question-study',
  template: `
    <button type="button" class="toggle" [attr.aria-expanded]="expanded()" [attr.aria-controls]="'study-' + questionId()"
      (click)="toggle()">
      <span>{{ expanded() ? '收起答案与解析' : '查看答案与解析' }}</span>
      <span class="visually-hidden">，第 {{ number() }} 题</span>
      <svg aria-hidden="true" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6">
        <path d="m3 6 5 5 5-5"/>
      </svg>
    </button>
    <section [hidden]="!expanded()" [id]="'study-' + questionId()" [attr.aria-label]="'第 ' + number() + ' 题学习资料'">
      @if (guide.error(); as error) {
        <p role="alert" class="banner">{{ errorMessage(error) }}
          <button type="button" class="btn btn-quiet btn-sm" (click)="guide.reload()">重新加载解析</button>
        </p>
      } @else if (guide.hasValue()) {
        @let item = guide.value();
        <div class="reading">
          <h4><span>参考答案</span></h4>
          <p>{{ item.answer }}</p>
          <h4>知识点解析</h4>
          <p>{{ item.explanation }}</p>
          <footer>
            <span>参考资料</span>
            <a [href]="item.source.url" target="_blank" rel="noopener noreferrer">
              <span>{{ item.source.title }}</span><span aria-hidden="true">↗</span>
              <span class="visually-hidden">（新窗口打开）</span>
            </a>
          </footer>
        </div>
      } @else if (expanded()) {
        <p class="meta loading-skeleton" role="status">正在读取答案与解析…</p>
      }
    </section>
  `,
  styles: `
    :host { display: block; }
    .toggle {
      display: inline-flex; align-items: center; gap: var(--space-1); background: transparent;
      padding: var(--space-2) 0; border: none; cursor: pointer; color: var(--probe);
      font-size: var(--t-sm); font-weight: 600; min-height: 2.5rem;
    }
    .toggle:hover span:first-child, a:hover { text-decoration: underline; text-underline-offset: 0.2em; }
    .toggle[aria-expanded=true] svg { transform: rotate(180deg); }
    .reading {
      max-width: 54rem; overflow-wrap: anywhere; padding: clamp(1rem, 3vw, 1.5rem);
      border-left: 3px solid var(--ink); background-color: var(--sheet); margin-block: var(--space-1) var(--space-2);
    }
    h4 { font-size: var(--t-sm); color: var(--ink); }
    h4 span { background: linear-gradient(transparent 60%, var(--mark) 60% 94%, transparent 94%); }
    .reading p { margin-block: var(--space-1) var(--space-4); line-height: 1.85; white-space: pre-wrap; }
    footer { border-top: 1px solid var(--rule-soft); padding-top: var(--space-3); display: flex; flex-wrap: wrap;
      gap: var(--space-1) var(--space-3); font-size: var(--t-sm); color: var(--graphite); }
    a { display: inline-flex; align-items: baseline; gap: var(--space-1); min-width: 0;
      color: var(--probe); text-underline-offset: 0.2em; }
    a span:first-child { min-width: 0; }
  `,
})
export class QuestionStudy {
  private readonly api = inject(BankService);
  readonly questionId = input.required<string>();
  readonly number = input.required<number>();
  protected readonly expanded = signal(false);
  private readonly requested = signal(false);
  protected readonly guide = resource({
    params: () => this.requested() ? this.questionId() : undefined,
    loader: ({ params }) => this.api.study(params),
  });
  protected readonly errorMessage = (error: unknown) => toApiError(error).message;

  protected toggle() {
    this.requested.set(true);
    this.expanded.update(open => !open);
  }
}
