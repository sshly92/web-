import { afterNextRender, Component, computed, ElementRef, inject, Injector, input, model, OnChanges, OnDestroy, output, signal, SimpleChanges, viewChild, viewChildren } from '@angular/core';
import type { QuestionRound } from '../../shared/transcript';
import { clockText, PracticeTimer, type Take } from './practice-timer';

export interface OralExercise {
  id: string;
  topic: string;
  rounds: QuestionRound[];
}

export interface PracticeRubric {
  checks: readonly string[];
  focus: string;
}

interface Answer extends Omit<Take, 'audio'> {
  url: string | null;
  filename: string;
}

@Component({
  selector: 'mm-practice-round',
  imports: [PracticeTimer],
  templateUrl: './practice-round.html',
  styleUrl: './practice-round.css',
  host: { '(window:pagehide)': 'reset()' },
})
export class PracticeRound implements OnChanges, OnDestroy {
  readonly exercise = input.required<OralExercise>();
  readonly rubric = input.required<PracticeRubric>();
  readonly compare = input(false);
  readonly hasNext = input(true);
  readonly next = output<void>();
  readonly busy = model(false);
  private readonly injector = inject(Injector);
  private readonly prompt = viewChild.required<ElementRef<HTMLElement>>('prompt');
  private readonly players = viewChildren<ElementRef<HTMLAudioElement>>('player');
  protected readonly durations = [60, 90, 120];
  protected readonly duration = signal(60);
  protected readonly index = signal(0);
  protected readonly answers = signal<Answer[]>([]);
  protected readonly reviewing = computed(() => this.answers().length === this.exercise().rounds.length);
  protected readonly checked = signal<string[]>([]);
  protected readonly hasAudio = computed(() => this.answers().some(answer => answer.url));
  protected readonly clockText = clockText;

  ngOnChanges(changes: SimpleChanges) {
    if (changes['exercise']) this.reset();
    if (changes['rubric']) this.checked.set([]);
  }

  protected label(index: number) {
    if (!index) return '主问题';
    return this.exercise().rounds.length === 2 ? '追问' : '追问 ' + index;
  }

  protected complete({ audio, ...take }: Take) {
    const part = this.index() ? 'followup-' + this.index() : 'main';
    const ext = audio?.type.includes('mp4') ? 'm4a' : audio?.type.includes('ogg') ? 'ogg' : 'webm';
    const filename = 'mockmate-' + this.exercise().id + '-' + part + '.' + ext;
    const url = audio ? URL.createObjectURL(audio) : null;
    this.answers.update(answers => [...answers, { ...take, url, filename }]);
    this.focusPrompt();
  }

  protected followUp() {
    this.pauseAudio();
    this.index.set(this.answers().length);
    this.focusPrompt();
  }

  private focusPrompt() {
    // Wait for the heading text to change before a screen reader announces it.
    afterNextRender(() => this.prompt().nativeElement.focus(), { injector: this.injector });
  }

  protected restart(probeOnly = false) {
    this.reset(probeOnly);
    this.focusPrompt();
  }

  protected reset(probeOnly = false) {
    const keep = probeOnly ? 1 : 0;
    this.clearAudio(keep);
    this.answers.set(this.answers().slice(0, keep));
    this.index.set(keep);
    this.checked.set([]);
    this.busy.set(false);
  }

  protected check(item: string) {
    this.checked.update(items => items.includes(item) ? items.filter(i => i !== item) : [...items, item]);
  }

  protected pauseAudio(except?: HTMLAudioElement) {
    for (const { nativeElement } of this.players()) {
      if (nativeElement !== except) nativeElement.pause();
    }
  }

  private clearAudio(keep: number) {
    this.pauseAudio();
    for (const answer of this.answers().slice(keep)) {
      if (answer.url) URL.revokeObjectURL(answer.url);
    }
  }

  ngOnDestroy() {
    this.clearAudio(0);
  }
}
