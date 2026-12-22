import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { SCENES, type Scene } from '../../core/models';
import { Radar } from '../../shared/radar';
import { Wordmark } from '../../shared/wordmark';
import { JOBS } from '../jobs/jobs-catalog';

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

const SCENE_EXAMPLES = {
  tech: {
    question: '一个原本很快的查询开始变慢。你会从哪里排查？',
    followUp: '你说怀疑是索引问题，会用什么指标或数据验证？',
    prep: '准备一个亲手排查过的问题，记下当时的现象、验证过程和修复效果。',
  },
  hr: {
    question: '讲一次你和队友在工作方式上意见不同的经历。',
    followUp: '你做了什么让团队达成一致？最后结果怎样？',
    prep: '选一个真实的协作场景，讲清你的职责、采取的行动和最后的结果。',
  },
  defense: {
    question: '你的项目解决了什么问题？最关键的设计取舍是什么？',
    followUp: '如果使用人数增加十倍，哪一部分需要先改？你会怎么验证？',
    prep: '准备一份项目 README，把目标用户、架构选型和已知限制写清楚。',
  },
} satisfies Record<Scene, { question: string; followUp: string; prep: string }>;

@Component({
  selector: 'mm-landing',
  imports: [RouterLink, Wordmark, Radar],
  templateUrl: './landing.html',
  styleUrl: './landing.css',
})
export class LandingPage implements OnInit {
  protected readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  protected readonly scenes = SCENES;
  protected readonly jobs = JOBS;
  protected readonly selectedScene = signal<Scene>('tech');
  protected readonly example = computed(() => SCENE_EXAMPLES[this.selectedScene()]);
  protected readonly sampleDimensions = [
    { label: '专业深度', score: 84 },
    { label: '表达清晰', score: 88 },
    { label: '逻辑结构', score: 86 },
    { label: '例证具体', score: 72 },
    { label: '追问应对', score: 80 },
  ];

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
