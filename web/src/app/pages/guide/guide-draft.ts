import { Component, computed, input, linkedSignal, signal } from '@angular/core';

const DRAFT_LIMIT = 4000;

@Component({
  selector: 'mm-guide-draft',
  template: `
    <details>
      <summary>写作答草稿</summary>
      <label>
        你的回答
        <textarea rows="4" [attr.maxlength]="limit" [value]="text()" (input)="edit($event)"></textarea>
      </label>
      <p class="hint">保存后，草稿留在当前浏览器。</p>
      <div class="actions">
        <button type="button" class="btn btn-ghost" [disabled]="!text().trim() || text() === saved()" (click)="save()">保存草稿</button>
        @if (saved()) {
          <button type="button" class="btn btn-quiet" (click)="remove()">删除草稿</button>
        }
      </div>
      @if (feedback(); as result) {
        <p [attr.role]="result.error ? 'alert' : 'status'">{{ result.message }}</p>
      }
    </details>
  `,
  styles: `
    :host { display: block; margin: 0 0 var(--space-4) var(--space-4); }
    summary { color: var(--probe); font-weight: 600; cursor: pointer; }
    label { display: grid; gap: var(--space-1); margin-top: var(--space-2); font-weight: 600; }
    textarea { width: 100%; padding: var(--space-2); background: var(--sheet); border: 1px solid var(--rule); border-radius: var(--radius-s); resize: vertical; font-weight: 400; }
    .hint { color: var(--graphite); font-size: var(--t-sm); }
    .actions { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-block: var(--space-2); }
  `,
})
export class GuideDraft {
  readonly questionId = input.required<string>();
  private readonly key = computed(() => `mockmate:guide-draft:${this.questionId()}`);
  protected readonly limit = DRAFT_LIMIT;
  protected readonly saved = linkedSignal(() => {
    try {
      return localStorage.getItem(this.key())?.slice(0, DRAFT_LIMIT) ?? '';
    } catch {
      return '';
    }
  });
  protected readonly text = linkedSignal(() => this.saved());
  protected readonly feedback = signal<{ error: boolean; message: string } | null>(null);

  protected edit(event: Event) {
    this.text.set((event.target as HTMLTextAreaElement).value);
    this.feedback.set(null);
  }

  protected save() {
    const draft = this.text();
    if (!draft.trim()) return;
    try {
      localStorage.setItem(this.key(), draft);
      this.saved.set(draft);
      this.feedback.set({ error: false, message: '草稿已保存。' });
    } catch {
      this.feedback.set({ error: true, message: '浏览器无法保存草稿。可以先复制回答。' });
    }
  }

  protected remove() {
    try {
      localStorage.removeItem(this.key());
      this.saved.set('');
      this.text.set('');
      this.feedback.set({ error: false, message: '草稿已删除。' });
    } catch {
      this.feedback.set({ error: true, message: '浏览器无法删除草稿。' });
    }
  }
}
