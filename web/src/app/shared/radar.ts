import { Component, computed, input } from '@angular/core';

/** 五维雷达图，纯 SVG 实现 */
@Component({
  selector: 'mm-radar',
  template: `
    <svg viewBox="-150 -130 300 270" role="img" [attr.aria-label]="label()">
      @for (r of rings; track r) {
        <polygon [attr.points]="ring(r)" class="ring" />
      }
      @for (a of axes(); track a.label) {
        <line x1="0" y1="0" [attr.x2]="a.x" [attr.y2]="a.y" class="axis" />
        <text [attr.x]="a.lx" [attr.y]="a.ly" [attr.text-anchor]="a.anchor" class="axis-label">{{ a.label }}</text>
        <text [attr.x]="a.lx" [attr.y]="a.ly + 15" [attr.text-anchor]="a.anchor" class="axis-score">{{ a.score }}</text>
      }
      <polygon [attr.points]="shape()" class="shape" />
      @for (p of dots(); track $index) {
        <circle [attr.cx]="p.x" [attr.cy]="p.y" r="3.5" class="dot" />
      }
    </svg>
  `,
  styles: `
    :host { display: block; }
    svg { width: 100%; height: auto; overflow: visible; }
    .ring { fill: none; stroke: var(--rule-soft); }
    .axis { stroke: var(--rule-soft); }
    .shape { fill: color-mix(in srgb, var(--mark) 55%, transparent); stroke: var(--ink); stroke-width: 2; stroke-linejoin: round; }
    .dot { fill: var(--ink); }
    .axis-label { font-size: 12px; fill: var(--graphite); font-family: var(--sans); }
    .axis-score { font-size: 12px; font-weight: 700; fill: var(--ink); font-family: var(--sans); }
  `,
})
export class Radar {
  readonly data = input.required<{ label: string; score: number }[]>();
  protected readonly rings = [25, 50, 75, 100];
  private readonly R = 100;

  private point(i: number, value: number) {
    const n = this.data().length;
    const angle = -Math.PI / 2 + (i * 2 * Math.PI) / n;
    const r = (value / 100) * this.R;
    return { x: Math.cos(angle) * r, y: Math.sin(angle) * r, angle };
  }

  protected ring = (v: number) => this.data().map((_, i) => this.point(i, v)).map((p) => `${p.x},${p.y}`).join(' ');

  protected readonly axes = computed(() =>
    this.data().map((d, i) => {
      const edge = this.point(i, 100);
      const lx = Math.cos(edge.angle) * 122;
      const ly = Math.sin(edge.angle) * 118 - 4;
      const anchor = Math.abs(lx) < 10 ? 'middle' : lx > 0 ? 'start' : 'end';
      return { label: d.label, score: d.score, x: edge.x, y: edge.y, lx, ly, anchor };
    }),
  );

  protected readonly dots = computed(() => this.data().map((d, i) => this.point(i, d.score)));
  protected readonly shape = computed(() => this.dots().map((p) => `${p.x},${p.y}`).join(' '));
  protected readonly label = computed(() => `五维雷达图，${this.data().map((d) => `${d.label} ${d.score} 分`).join('，')}`);
}
