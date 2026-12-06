import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';

export interface ScorePoint {
  sessionId: string;
  date: string;
  score: number;
  position: string;
}

const W = 640;
const H = 200;
const PAD = { top: 24, right: 20, bottom: 30, left: 32 };

/** 最近若干场的得分折线：每个点可以点进对应报告 */
@Component({
  selector: 'mm-score-chart',
  imports: [RouterLink],
  template: `
    @if (points().length > 1) {
      <svg [attr.viewBox]="'0 0 ' + w + ' ' + h" role="img" [attr.aria-label]="label()">
        @for (g of grid(); track g) {
          <line [attr.x1]="pad.left" [attr.x2]="w - pad.right" [attr.y1]="y(g)" [attr.y2]="y(g)" class="grid" [class.pass]="g === 60" />
          <text [attr.x]="pad.left - 8" [attr.y]="y(g) + 4" class="axis" text-anchor="end">{{ g }}</text>
        }
        <path [attr.d]="area()" class="area" />
        <polyline [attr.points]="line()" class="line" />
        @for (p of coords(); track p.sessionId; let last = $last) {
          <a [routerLink]="['/app/report', p.sessionId]" class="pt" [class.last]="last">
            <title>{{ p.dateLabel }}，{{ p.position }}：{{ p.score }} 分</title>
            <circle [attr.cx]="p.x" [attr.cy]="p.y" r="12" class="hit" />
            <circle [attr.cx]="p.x" [attr.cy]="p.y" [attr.r]="last ? 6 : 4" class="dot" />
            <text [attr.x]="p.x" [attr.y]="p.y - 12" text-anchor="middle" class="val">{{ p.score }}</text>
          </a>
          @if (p.showDate) {
            <text [attr.x]="p.x" [attr.y]="h - 8" text-anchor="middle" class="axis">{{ p.dateLabel }}</text>
          }
        }
      </svg>
    } @else {
      <p class="few">再完成一场，这里会画出你的分数曲线。</p>
    }
  `,
  styles: `
    :host { display: block; }
    svg { display: block; width: 100%; height: auto; overflow: visible; }
    .grid { stroke: var(--rule-soft); }
    .grid.pass { stroke: var(--rule); stroke-dasharray: 3 4; }
    .axis { font-size: 11px; fill: var(--muted); font-family: var(--sans); }
    .area { fill: color-mix(in srgb, var(--mark) 35%, transparent); }
    .line { fill: none; stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; }
    .hit { fill: transparent; }
    .dot { fill: var(--paper); stroke: var(--ink); stroke-width: 2; transition: r 0.15s var(--ease); }
    .last .dot { fill: var(--mark); }
    .val { font-size: 12px; font-weight: 700; fill: var(--ink); font-family: var(--sans); opacity: 0; transition: opacity 0.15s var(--ease); }
    .last .val, .pt:hover .val, .pt:focus-visible .val { opacity: 1; }
    .pt:hover .dot, .pt:focus-visible .dot { r: 6; }
    .pt:focus-visible { outline: none; }
    .pt:focus-visible .hit { stroke: var(--probe); stroke-width: 2; }
    .few { padding: var(--space-5) 0; font-size: var(--t-sm); color: var(--muted); }
  `,
})
export class ScoreChart {
  readonly points = input.required<ScorePoint[]>();
  protected readonly w = W;
  protected readonly h = H;
  protected readonly pad = PAD;
  /** 纵轴下限随数据变化，避免分数都挤在顶部 */
  private readonly lo = computed(() => {
    const min = Math.min(...this.points().map((p) => p.score), 100);
    return Math.max(0, Math.min(60, Math.floor((min - 10) / 20) * 20));
  });
  protected readonly grid = computed(() => Array.from({ length: (100 - this.lo()) / 20 + 1 }, (_, i) => this.lo() + i * 20));

  protected y = (v: number) => PAD.top + (1 - (v - this.lo()) / (100 - this.lo())) * (H - PAD.top - PAD.bottom);

  protected readonly coords = computed(() => {
    const pts = this.points();
    const span = W - PAD.left - PAD.right - 16;
    const step = span / Math.max(pts.length - 1, 1);
    const every = Math.ceil(pts.length / 6);
    return pts.map((p, i) => {
      const d = new Date(p.date);
      return {
        ...p,
        x: PAD.left + 8 + i * step,
        y: this.y(p.score),
        dateLabel: `${d.getMonth() + 1}/${d.getDate()}`,
        showDate: i % every === 0 || i === pts.length - 1,
      };
    });
  });

  protected readonly line = computed(() => this.coords().map((c) => `${c.x},${c.y}`).join(' '));
  protected readonly area = computed(() => {
    const c = this.coords();
    if (!c.length) return '';
    const base = this.y(this.lo());
    return `M${c[0].x},${base} ` + c.map((p) => `L${p.x},${p.y}`).join(' ') + ` L${c.at(-1)!.x},${base} Z`;
  });
  protected readonly label = computed(() => `最近 ${this.points().length} 场得分：${this.points().map((p) => p.score).join('、')}`);
}
