import { DatePipe } from '@angular/common';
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

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

const MAX_ANSWER = 4000;
const DRAFT_PREFIX = 'mockmate:draft:';

@Component({
  selector: 'mm-interview',
  imports: [RouterLink, Wordmark, DatePipe],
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
  protected readonly advancing = signal(false);
  protected readonly changingStatus = signal(false);
  protected readonly loadError = signal<string | null>(null);
  protected readonly actionError = signal<{ message: string; resetsAt: number | null } | null>(null);
  protected readonly draft = signal('');
  protected readonly draftRestored = signal(false);
  protected readonly voiceSupported = typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window);
  protected readonly listening = signal(false);
  protected readonly voiceInterim = signal('');
  protected readonly evaluating = signal(false);
  protected readonly now = signal(Date.now());
  private recognition: SpeechRecognitionLike | null = null;

  protected readonly maxAnswer = MAX_ANSWER;
  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;

  private abort = new AbortController();
  private readonly endAnchor = viewChild<ElementRef<HTMLElement>>('end');
  private readonly composer = viewChild<ElementRef<HTMLTextAreaElement>>('composer');
  private readonly continueButton = viewChild<ElementRef<HTMLButtonElement>>('continueButton');
  private checkingTimeout = false;

  protected readonly lastTurn = computed(() => this.turns().at(-1));
  protected readonly awaitingAnswer = computed(
    () => this.session()?.status === 'in_progress' && !this.advancing() && !this.changingStatus()
      && this.remainingSeconds() > 0 && this.lastTurn()?.role === 'interviewer' && this.lastTurn()?.kind !== 'closing',
  );
  protected readonly answerLength = computed(() => [...this.draft()].length);
  protected readonly canSubmit = computed(() => this.awaitingAnswer() && this.draft().trim().length > 0 && this.answerLength() <= MAX_ANSWER);
  protected readonly hasAnswered = computed(() => this.turns().some((t) => t.kind === 'answer'));

  /** 右侧进度：每道主问题的状态 */
  protected readonly progress = computed(() => {
    const s = this.session();
    if (!s) return [];
    const current = this.streaming()?.kind === 'question' ? this.streaming()!.questionIndex : s.currentQuestion;
    return Array.from({ length: s.questionCount }, (_, i) => {
      const n = i + 1;
      const followups = this.turns().filter((t) => t.kind === 'followup' && t.questionIndex === n).length;
      const open = s.status === 'in_progress' || s.status === 'paused';
      const state = n < current || (n === current && !open) ? 'done' : n === current ? 'current' : 'todo';
      return { n, followups, state };
    });
  });

  private readonly remainingSeconds = computed(() => {
    const s = this.session();
    if (!s) return 0;
    const point = s.pausedAt ? Date.parse(s.pausedAt) : this.now();
    return Math.max(0, Math.ceil((Date.parse(s.deadlineAt) - point) / 1000));
  });

  protected readonly remaining = computed(() => {
    const sec = this.remainingSeconds();
    const mm = Math.floor(sec / 60);
    return `${String(mm).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  });

  constructor() {
    afterRenderEffect(() => {
      this.turns();
      this.streaming();
      this.endAnchor()?.nativeElement.scrollIntoView({ block: 'end', behavior: 'smooth' });
    });
    afterRenderEffect(() => this.continueButton()?.nativeElement.focus());
  }

  ngOnInit() {
    this.restoreDraft();
    const timer = setInterval(() => this.tick(), 1000);
    this.destroyRef.onDestroy(() => {
      clearInterval(timer);
      this.stopVoice();
      this.abort.abort();
    });
    void this.load();
  }

  protected updateDraft(value: string) {
    this.draft.set(value);
    this.draftRestored.set(false);
    this.persistDraft(value);
  }

  private draftKey() {
    return `${DRAFT_PREFIX}${this.id()}`;
  }

  private restoreDraft() {
    try {
      const saved = localStorage.getItem(this.draftKey());
      if (saved) {
        this.draft.set(saved);
        this.draftRestored.set(true);
      }
    } catch {
      /* 隐私模式或存储受限时忽略 */
    }
  }

  private persistDraft(value: string) {
    try {
      if (value.trim()) localStorage.setItem(this.draftKey(), value);
      else localStorage.removeItem(this.draftKey());
    } catch {
      /* ignore */
    }
  }

  private clearDraft() {
    this.draft.set('');
    this.draftRestored.set(false);
    try {
      localStorage.removeItem(this.draftKey());
    } catch {
      /* ignore */
    }
  }

  protected toggleVoice() {
    if (this.listening()) {
      this.stopVoice();
      return;
    }
    if (!this.voiceSupported || !this.awaitingAnswer()) return;
    const ctor = (window as unknown as Record<string, new () => SpeechRecognitionLike>)['SpeechRecognition']
      ?? (window as unknown as Record<string, new () => SpeechRecognitionLike>)['webkitSpeechRecognition'];
    if (!ctor) return;
    try {
      const rec = new ctor();
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event) => {
        let finalText = '';
        let interim = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const chunk = event.results[i][0]?.transcript ?? '';
          if (event.results[i].isFinal) finalText += chunk;
          else interim += chunk;
        }
        this.voiceInterim.set(interim);
        if (finalText) {
          const next = (this.draft() + finalText).slice(0, MAX_ANSWER);
          this.updateDraft(next);
        }
      };
      rec.onerror = () => {
        this.stopVoice();
      };
      rec.onend = () => {
        this.listening.set(false);
        this.voiceInterim.set('');
        this.recognition = null;
      };
      this.recognition = rec;
      this.listening.set(true);
      rec.start();
    } catch {
      this.stopVoice();
    }
  }

  private stopVoice() {
    const rec = this.recognition;
    this.recognition = null;
    this.listening.set(false);
    this.voiceInterim.set('');
    try {
      rec?.stop();
    } catch {
      /* ignore */
    }
  }

  protected async load(autoAdvance = true) {
    if (autoAdvance) this.loadError.set(null);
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
      if (autoAdvance && session.status === 'in_progress' && (!last || last.role === 'candidate')) await this.advance();
    } catch (err) {
      if (autoAdvance) this.loadError.set(err instanceof ApiError ? err.message : '加载失败');
      else this.showActionError(err, '无法刷新面试状态，请重试');
    }
  }

  private tick() {
    this.now.set(Date.now());
    if (this.session()?.status !== 'in_progress' || this.remainingSeconds() > 0
      || this.checkingTimeout || this.advancing() || this.changingStatus()) return;
    this.checkingTimeout = true;
    void this.load(false).finally(() => { this.checkingTimeout = false; });
  }

  private async advance(answer?: string) {
    if (this.advancing()) return;
    this.advancing.set(true);
    this.actionError.set(null);
    try {
      await this.api.advance(
        this.id(),
        answer,
        (e) => {
          if (e.type === 'answer') {
            this.turns.update((ts) => [...ts, e.turn]);
            this.clearDraft();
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
      this.showActionError(err, '面试官没有回应，请重试');
      if (err instanceof ApiError && ['SESSION_TIMED_OUT', 'SESSION_PAUSED', 'SESSION_NOT_ACTIVE'].includes(err.code)) await this.load(false);
    } finally {
      this.streaming.set(null);
      this.advancing.set(false);
      if (this.awaitingAnswer()) setTimeout(() => this.composer()?.nativeElement.focus());
    }
  }

  protected submit() {
    if (!this.canSubmit()) return;
    this.stopVoice();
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

  protected async togglePause(action: 'pause' | 'resume') {
    if (this.changingStatus() || this.advancing()) return;
    this.changingStatus.set(true);
    this.actionError.set(null);
    try {
      const updated = await this.api[action](this.id());
      this.session.set(updated);
      this.now.set(Date.now());
    } catch (error) {
      this.showActionError(error);
      if (error instanceof ApiError && ['SESSION_TIMED_OUT', 'SESSION_NOT_PAUSED', 'SESSION_NOT_ACTIVE'].includes(error.code)) await this.load(false);
      return;
    } finally {
      this.changingStatus.set(false);
    }
    if (action === 'resume') {
      const last = this.lastTurn();
      if (!last || last.role === 'candidate') await this.advance();
      else setTimeout(() => this.composer()?.nativeElement.focus());
    }
  }

  protected async finishEarly() {
    if (!confirm('现在结束面试并根据已回答的问题生成报告？')) return;
    try {
      this.session.set(await this.api.finish(this.id()));
      await this.generateReport();
    } catch (err) {
      this.showActionError(err);
    }
  }

  protected async cancel() {
    if (!confirm('放弃这场面试？放弃后不会生成报告。')) return;
    try {
      await this.api.cancel(this.id());
      this.clearDraft();
      await this.router.navigateByUrl('/app');
    } catch (err) {
      this.showActionError(err);
    }
  }

  protected async generateReport() {
    this.evaluating.set(true);
    this.actionError.set(null);
    try {
      await this.api.createReport(this.id());
      await this.router.navigate(['/app/report', this.id()]);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'REPORT_EXISTS') await this.router.navigate(['/app/report', this.id()]);
      else this.showActionError(err, '报告生成失败');
    } finally {
      this.evaluating.set(false);
    }
  }

  private showActionError(error: unknown, fallback = '操作失败') {
    const message = error instanceof ApiError ? error.message : fallback;
    const resetsAt = error instanceof ApiError && error.code === 'AI_QUOTA_EXCEEDED' && error.retryAfterSeconds !== null
      ? Date.now() + error.retryAfterSeconds * 1000
      : null;
    this.actionError.set({ message, resetsAt });
  }

  protected labelFor(t: { role: string; kind: string }) {
    return t.role === 'candidate' ? '你' : t.kind === 'followup' ? '追问' : '面试官';
  }
}
