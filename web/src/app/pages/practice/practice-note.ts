import { Component, inject, input, linkedSignal, resource } from '@angular/core';
import { FormField, FormRoot, form, maxLength } from '@angular/forms/signals';
import { ReviewNoteService } from '../../core/api';
import { toApiError } from '../../core/api-error';

@Component({
  selector: 'mm-practice-note',
  imports: [FormField, FormRoot],
  template: `
    @if (!open()) {
      <button type="button" class="btn btn-quiet" (click)="open.set(true)">写入复盘本</button>
    } @else if (existing.isLoading()) {
      <p role="status" class="loading-skeleton">正在读取已有笔记…</p>
    } @else if (existing.error()) {
      <p class="banner" role="alert">读取笔记失败，暂时无法编辑。
        <button type="button" class="btn btn-quiet" (click)="existing.reload()">重试</button>
      </p>
    } @else if (existing.hasValue()) {
      <form class="form-grid" [formRoot]="editor" novalidate>
        <label class="field">
          <span class="field-label">私密复盘笔记</span>
          <textarea class="input" rows="3" [formField]="editor.note" placeholder="这次讲清了什么？下次还要补充哪条证据？"></textarea>
          <span class="hint">仅保存文字。已有笔记可直接补充，掌握状态保持不变。</span>
          @for (error of editor.note().errors(); track error.kind) { <span class="field-error">{{ error.message }}</span> }
        </label>
        @if (message(); as msg) {
          <p [attr.role]="msg.error ? 'alert' : 'status'" [class.banner]="msg.error" [class.notice]="!msg.error">{{ msg.text }}</p>
        }
        <div class="form-actions">
          <button class="btn btn-ghost" type="submit" [disabled]="editor().submitting() || !draft().note.trim() || draft().note.trim() === existing.value()?.note">
            {{ existing.value() ? '更新笔记' : '保存到复盘本' }}
          </button>
        </div>
      </form>
    }
  `,
  styles: `
    :host { display: block; margin-top: var(--space-4); }
    .btn-quiet { color: var(--probe); padding-inline: 0; }
    .hint { font-size: var(--t-sm); color: var(--graphite); }
  `,
})
export class PracticeNote {
  readonly sessionId = input.required<string>();
  readonly questionIndex = input.required<number>();
  private readonly api = inject(ReviewNoteService);
  protected readonly open = linkedSignal({
    source: () => [this.sessionId(), this.questionIndex()],
    computation: () => false,
  });
  protected readonly existing = resource({
    params: () => this.open() ? { sessionId: this.sessionId(), index: this.questionIndex() } : undefined,
    loader: async ({ params }) => {
      const { items } = await this.api.list({ sessionId: params.sessionId, pageSize: 50 });
      return items.find(note => note.questionIndex === params.index) ?? null;
    },
  });
  protected readonly draft = linkedSignal(() => ({ note: this.existing.hasValue() ? this.existing.value()?.note ?? '' : '' }));
  protected readonly message = linkedSignal<{ note: string }, { error: boolean; text: string } | null>({
    source: this.draft, computation: () => null,
  });
  protected readonly editor = form(this.draft, path => {
    maxLength(path.note, 2000, { message: '复盘笔记不超过 2000 个字' });
  }, {
    submission: {
      action: async fields => {
        const note = fields.note().value().trim();
        if (!note || !this.existing.hasValue()) return;
        const sessionId = this.sessionId();
        const questionIndex = this.questionIndex();
        const previous = this.existing.value();
        try {
          const saved = previous
            ? await this.api.update(previous.id, { note })
            : await this.api.save({ sessionId, questionIndex, note });
          if (sessionId !== this.sessionId() || questionIndex !== this.questionIndex()) return;
          this.existing.set(saved);
          this.message.set({ error: false, text: '已保存到复盘本。' });
        } catch (error) {
          if (sessionId === this.sessionId() && questionIndex === this.questionIndex()) {
            this.message.set({ error: true, text: toApiError(error).message });
          }
        }
      },
    },
  });
}
