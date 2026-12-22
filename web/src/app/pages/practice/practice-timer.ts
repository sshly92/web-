import { afterRenderEffect, Component, computed, ElementRef, input, OnChanges, OnDestroy, output, signal, SimpleChanges, viewChild } from '@angular/core';

export interface Take {
  seconds: number;
  limit: number;
  audio: Blob | null;
  reason: 'manual' | 'timeout' | 'hidden';
}

type State = 'ready' | 'requesting' | 'timing' | 'recording' | 'stopping';

export function clockText(seconds: number) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60);
}

@Component({
  selector: 'mm-practice-timer',
  templateUrl: './practice-timer.html',
  styleUrl: './practice-timer.css',
  host: {
    '(document:visibilitychange)': 'onVisibilityChange()',
    '(window:pagehide)': 'reset()',
  },
})
export class PracticeTimer implements OnChanges, OnDestroy {
  readonly questionId = input.required<string>();
  readonly limit = input.required<number>();
  readonly completed = output<Take>();
  readonly busyChange = output<boolean>();

  protected readonly state = signal<State>('ready');
  protected readonly error = signal('');
  protected readonly elapsed = signal(0);
  protected readonly remaining = computed(() => this.limit() - this.elapsed());
  protected readonly clockText = clockText;
  protected readonly canRecord = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia
    && typeof MediaRecorder !== 'undefined';

  private interval?: number;
  private startedAt = 0;
  private recorder?: MediaRecorder;
  private requestId = 0;
  private reason: Take['reason'] = 'manual';
  private readonly stopButton = viewChild<ElementRef<HTMLButtonElement>>('stopButton');

  constructor() {
    afterRenderEffect(() => this.stopButton()?.nativeElement.focus());
  }

  ngOnChanges(changes: SimpleChanges) {
    if (changes['questionId'] && !changes['questionId'].firstChange) this.reset();
  }

  protected async start(record: boolean) {
    if (this.state() !== 'ready') return;
    this.error.set('');
    this.busyChange.emit(true);
    if (record) {
      this.state.set('requesting');
      const request = ++this.requestId;
      let stream: MediaStream | undefined;
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        // A permission dialog can outlive the question, the page, or a cancelled request.
        if (request !== this.requestId) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        const recorder = new MediaRecorder(stream);
        this.recorder = recorder;
        const chunks: Blob[] = [];
        recorder.ondataavailable = ({ data }) => {
          if (data.size) chunks.push(data);
        };
        recorder.onerror = () => this.fail('录音中断，请检查麦克风或改用仅计时。');
        recorder.onstop = () => {
          if (this.state() !== 'stopping' || !chunks.length) {
            this.fail('没有收到录音，请重新录制或改用仅计时。');
            return;
          }
          const audio = new Blob(chunks, { type: chunks[0].type || recorder.mimeType });
          this.complete(audio);
        };
        recorder.start();
      } catch (error) {
        if (request !== this.requestId) return;
        stream?.getTracks().forEach(track => track.stop());
        this.fail(error instanceof DOMException && error.name === 'NotAllowedError'
          ? '未获得麦克风权限。可在浏览器中允许访问，或选择仅计时。'
          : '无法启动录音，请检查麦克风是否可用，或选择仅计时。');
        return;
      }
    }
    this.state.set(record ? 'recording' : 'timing');
    this.startedAt = performance.now();
    this.interval = window.setInterval(() => this.tick(), 200);
  }

  private tick() {
    const elapsed = Math.floor((performance.now() - this.startedAt) / 1000);
    this.elapsed.set(Math.min(this.limit(), elapsed));
    if (elapsed >= this.limit()) this.finish('timeout');
  }

  protected onVisibilityChange() {
    if (!document.hidden) {
      if (this.state() === 'timing') this.tick();
    } else if (this.state() === 'recording') {
      this.finish('hidden');
    } else if (this.state() === 'requesting') {
      this.reset();
    }
  }

  protected finish(reason: Take['reason'] = 'manual') {
    if (this.state() !== 'recording' && this.state() !== 'timing') return;
    window.clearInterval(this.interval);
    const seconds = (performance.now() - this.startedAt) / 1000;
    this.elapsed.set(Math.min(this.limit(), Math.max(1, Math.round(seconds))));
    this.reason = seconds >= this.limit() ? 'timeout' : reason;
    if (this.recorder) {
      this.state.set('stopping');
      if (this.recorder.state !== 'inactive') this.recorder.stop();
      this.recorder.stream.getTracks().forEach(track => track.stop());
    } else {
      this.complete(null);
    }
  }

  private complete(audio: Blob | null) {
    const take = { seconds: this.elapsed(), limit: this.limit(), reason: this.reason, audio };
    this.reset();
    this.completed.emit(take);
  }

  private fail(message: string) {
    this.reset();
    this.error.set(message);
  }

  private release() {
    this.requestId++;
    window.clearInterval(this.interval);
    const recorder = this.recorder;
    if (!recorder) return;
    recorder.ondataavailable = recorder.onerror = recorder.onstop = null;
    if (recorder.state !== 'inactive') recorder.stop();
    recorder.stream.getTracks().forEach(track => track.stop());
    this.recorder = undefined;
  }

  protected reset() {
    this.release();
    this.elapsed.set(0);
    this.error.set('');
    this.state.set('ready');
    this.busyChange.emit(false);
  }

  ngOnDestroy() {
    this.release();
  }
}
