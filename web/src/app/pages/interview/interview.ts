import {
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  afterRenderEffect,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import { difficultyLabel, sceneLabel, type Session, type Turn, type TurnKind } from '../../core/models';
import { Wordmark } from '../../shared/wordmark';

interface Streaming {
  kind: Exclude<TurnKind, 'answer'>;
  questionIndex: number;
  text: string;
}

const MAX_ANSWER = 3000;

@Component({
  selector: 'mm-interview',
  imports: [RouterLink, Wordmark],
  templateUrl: './interview.html',
  styleUrl: './interview.css',
})
export class InterviewPage implements OnInit {
  private readonly api = inject(InterviewService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly id = input.required<string>();

  protected readonly session = signal<Session | null>(null);
  protected readonly turns = signal<Turn[]>([]);
  protected readonly streaming = signal<Streaming | null>(null);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<string | null>(null);
  protected readonly draft = signal('');
  protected readonly evaluating = signal(false);
  protected readonly now = signal(Date.now());

  protected readonly maxAnswer = MAX_ANSWER;
  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;

  private abort = new AbortController();
  private readonly endAnchor = viewChild<ElementRef<HTMLElement>>('end');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');

  protected readonly lastTurn = computed(() => this.turns().at(-1));
  protected readonly awaitingAnswer = computed(
    () => this.session()?.status === 'in_progress' && !this.streaming() && this.lastTurn()?.role === 'interviewer' && this.lastTurn()?.kind !== 'closing',
  );
  protected readonly canSubmit = computed(() => this.awaitingAnswer() && this.draft().trim().length > 0 && this.draft().length <= MAX_ANSWER);
  protected readonly hasAnswered = computed(() => this.turns().some((t) => t.kind === 'answer'));

  /** 右侧进度：每道主问题的状态 */
  protected readonly progress = computed(() => {
    const s = this.session();
    if (!s) return [];
    const current = this.streaming()?.kind === 'question' ? this.streaming()!.questionIndex : s.currentQuestion;
    return Array.from({ length: s.questionCount }, (_, i) => {
      const n = i + 1;
      const followups = this.turns().filter((t) => t.kind === 'followup' && t.questionIndex === n).length;
      const state = n < current || (n === current && s.status !== 'in_progress') ? 'done' : n === current ? 'current' : 'todo';
      return { n, followups, state };
    });
  });

  protected readonly elapsed = computed(() => {
    const s = this.session();
    if (!s) return '00:00';
    const end = s.endedAt ? Date.parse(s.endedAt) : this.now();
    const sec = Math.max(0, Math.floor((end - Date.parse(s.createdAt)) / 1000));
    const mm = Math.floor(sec / 60);
    return `${String(mm).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  });

  constructor() {
    afterRenderEffect(() => {
      this.turns();
      this.streaming();
      this.endAnchor()?.nativeElement.scrollIntoView({ block: 'end', behavior: 'smooth' });
    });
  }

  ngOnInit() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.abort.abort();
    });
    void this.load();
  }

  private async load() {
    this.loadError.set(null);
    try {
      const detail = await this.api.get(this.id());
      if (detail.status === 'completed') {
        await this.router.navigate(['/app/report', detail.id], { replaceUrl: true });
        return;
      }
      const { turns, ...session } = detail;
      this.session.set(session);
      this.turns.set(turns);
      const last = turns.at(-1);
      if (session.status === 'in_progress' && (!last || last.role === 'candidate')) await this.advance();
    } catch (err) {
      this.loadError.set(err instanceof ApiError ? err.message : '加载失败');
    }
  }

  private async advance(answer?: string) {
    this.actionError.set(null);
    try {
      await this.api.advance(
        this.id(),
        answer,
        (e) => {
          if (e.type === 'answer') {
            this.turns.update((ts) => [...ts, e.turn]);
            this.draft.set('');
          } else if (e.type === 'meta') {
            this.streaming.set({ kind: e.kind, questionIndex: e.questionIndex, text: '' });
          } else if (e.type === 'delta') {
            this.streaming.update((s) => s && { ...s, text: s.text + e.text });
          } else {
            this.turns.update((ts) => [...ts, e.turn]);
            this.session.set(e.session);
            this.streaming.set(null);
          }
        },
        this.abort.signal,
      );
    } catch (err) {
      if (this.abort.signal.aborted) return;
      this.actionError.set(err instanceof ApiError ? err.message : '面试官没有回应，请重试');
    } finally {
      this.streaming.set(null);
      if (this.awaitingAnswer()) setTimeout(() => this.composer()?.nativeElement.focus());
    }
  }

  protected submit() {
    if (!this.canSubmit()) return;
    void this.advance(this.draft().trim());
  }

  protected retry() {
    const last = this.lastTurn();
    if (!last || last.role === 'candidate') void this.advance();
    else this.submit();
  }

  protected onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      this.submit();
    }
  }

  protected async finishEarly() {
    if (!confirm('现在结束面试并根据已回答的问题生成报告？')) return;
    try {
      this.session.set(await this.api.finish(this.id()));
      await this.generateReport();
    } catch (err) {
      this.actionError.set(err instanceof ApiError ? err.message : '操作失败');
    }
  }

  protected async cancel() {
    if (!confirm('放弃这场面试？放弃后不会生成报告。')) return;
    try {
      await this.api.cancel(this.id());
      await this.router.navigateByUrl('/app');
    } catch (err) {
      this.actionError.set(err instanceof ApiError ? err.message : '操作失败');
    }
  }

  protected async generateReport() {
    this.evaluating.set(true);
    this.actionError.set(null);
    try {
      await this.api.createReport(this.id());
      await this.router.navigate(['/app/report', this.id()]);
    } catch (err) {
      const e = err as ApiError;
      if (e.code === 'REPORT_EXISTS') await this.router.navigate(['/app/report', this.id()]);
      else this.actionError.set(e.message ?? '报告生成失败');
    } finally {
      this.evaluating.set(false);
    }
  }

  protected labelFor(t: { role: string; kind: string }) {
    return t.role === 'candidate' ? '你' : t.kind === 'followup' ? '追问' : '面试官';
  }
}
