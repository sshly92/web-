import { Component, computed, input } from '@angular/core';

/** 成长曲线：0–100 分的折线，最后一个点高亮 */
@Component({
  selector: 'mm-sparkline',
  template: `
    @if (points().length > 1) {
      <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" role="img" [attr.aria-label]="label()">
        <line [attr.x1]="0" [attr.x2]="w" [attr.y1]="y(60)" [attr.y2]="y(60)" class="guide" />
        <polyline [attr.points]="path()" class="line" />
        <circle [attr.cx]="last().x" [attr.cy]="last().y" r="4" class="dot" />
      </svg>
    } @else {
      <p class="few">再完成一场，这里会出现你的分数曲线。</p>
    }
  `,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; overflow: visible; }
    .guide { stroke: var(--rule); stroke-dasharray: 3 4; }
    .line { fill: none; stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .dot { fill: var(--mark); stroke: var(--ink); stroke-width: 2; }
    .few { font-size: var(--t-sm); color: var(--muted); }
  `,
})
export class Sparkline {
  readonly points = input.required<number[]>();
  protected readonly w = 240;
  protected readonly h = 64;

  protected y = (v: number) => this.h - (v / 100) * this.h;

  private readonly coords = computed(() => {
    const pts = this.points();
    const step = this.w / Math.max(pts.length - 1, 1);
    return pts.map((v, i) => ({ x: i * step, y: this.y(v) }));
  });

  protected readonly path = computed(() => this.coords().map((c) => `${c.x},${c.y}`).join(' '));
  protected readonly last = computed(() => this.coords().at(-1) ?? { x: 0, y: 0 });
  protected readonly label = computed(() => `最近 ${this.points().length} 场得分：${this.points().join('、')}`);
}
