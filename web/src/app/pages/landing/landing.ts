import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { Wordmark } from '../../shared/wordmark';

interface DemoLine {
  who: 'interviewer' | 'candidate';
  text: string;
  probe?: string;
}

const SCRIPT: DemoLine[] = [
  { who: 'interviewer', text: '说说你做过的最有挑战的项目，难点在哪里？' },
  { who: 'candidate', text: '我做过一个课程项目管理系统，难点是权限控制，我在前端把普通学生看不到的按钮都隐藏了。' },
  {
    who: 'interviewer',
    text: '如果有人绕过页面，直接调用删除接口，会发生什么？',
    probe: '抓住了"在前端隐藏按钮"',
  },
];

@Component({
  selector: 'mm-landing',
  imports: [RouterLink, Wordmark],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class LandingPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);

  /** 每行已经"打"出来的字数 */
  private readonly typed = signal<number[]>(SCRIPT.map(() => 0));
  protected readonly playing = signal(false);

  protected readonly lines = computed(() =>
    SCRIPT.map((line, i) => ({ ...line, shown: line.text.slice(0, this.typed()[i]), visible: this.typed()[i] > 0, done: this.typed()[i] >= line.text.length })),
  );

  private timer: ReturnType<typeof setTimeout> | undefined;

  ngOnInit() {
    this.destroyRef.onDestroy(() => clearTimeout(this.timer));
    const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) this.typed.set(SCRIPT.map((l) => l.text.length));
    else this.play();
  }

  protected play() {
    clearTimeout(this.timer);
    this.typed.set(SCRIPT.map(() => 0));
    this.playing.set(true);
    let line = 0;
    const tick = () => {
      if (line >= SCRIPT.length) return this.playing.set(false);
      const next = this.typed()[line] + 1;
      this.typed.update((t) => t.map((n, i) => (i === line ? next : n)));
      const finished = next >= SCRIPT[line].text.length;
      if (finished) line++;
      const speed = SCRIPT[Math.min(line, SCRIPT.length - 1)].who === 'candidate' ? 32 : 58;
      this.timer = setTimeout(tick, finished ? 900 : speed);
    };
    this.timer = setTimeout(tick, 600);
  }
}
