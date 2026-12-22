import { DatePipe } from '@angular/common';
import { Component, computed, inject, resource, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ReviewNoteService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import {
  REVIEW_NOTE_STATUS_LABEL,
  SCENES,
  difficultyLabel,
  sceneLabel,
  type ReviewNote,
  type ReviewNoteStatus,
  type Scene,
} from '../../core/models';
import { markSegments } from '../../shared/highlight';

const PAGE_SIZE = 10;

@Component({
  selector: 'mm-notes',
  imports: [RouterLink, DatePipe, FormField, FormRoot],
  templateUrl: './notes.html',
  styleUrl: './notes.css',
})
export class NotesPage {
  private readonly api = inject(ReviewNoteService);
  private readonly interviews = inject(InterviewService);
  private readonly router = inject(Router);

  protected readonly scenes = SCENES;
  protected readonly sceneLabel = sceneLabel;
  protected readonly difficultyLabel = difficultyLabel;
  protected readonly statusLabel = REVIEW_NOTE_STATUS_LABEL;

  protected readonly sceneFilter = signal<Scene | ''>('');
  protected readonly statusFilter = signal<ReviewNoteStatus | ''>('');
  protected readonly page = signal(1);

  protected readonly list = resource({
    params: () => ({
      scene: this.sceneFilter() || undefined,
      status: this.statusFilter() || undefined,
      page: this.page(),
      pageSize: PAGE_SIZE,
    }),
    loader: ({ params }) => this.api.list(params),
  });

  protected readonly totalPages = computed(() =>
    Math.max(1, Math.ceil((this.list.hasValue() ? this.list.value().total : 0) / PAGE_SIZE)),
  );
  protected readonly counts = computed(() =>
    this.list.hasValue() ? this.list.value().counts : { total: 0, pending: 0, mastered: 0 },
  );

  protected readonly items = computed(() => {
    if (!this.list.hasValue()) return [];
    return this.list.value().items.map((item) => ({
      ...item,
      rounds: [item.question, ...item.followUpQuestions].map((prompt, i) => ({
        prompt,
        previous: markSegments(item.answers[i] ?? '', item.highlights),
      })),
    }));
  });

  protected readonly editingId = signal<string | null>(null);
  protected readonly busyId = signal<string | null>(null);
  protected readonly activeSessionId = signal<string | null>(null);
  protected readonly feedback = signal<{ error: boolean; message: string } | null>(null);

  private readonly editModel = signal<{ note: string; status: ReviewNoteStatus }>({ note: '', status: 'pending' });
  protected readonly editForm = form(this.editModel, (path) => {
    maxLength(path.note, 2000, { message: '复盘笔记不超过 2000 个字' });
  }, {
    submission: {
      action: async (fields) => {
        const id = this.editingId();
        if (!id) return undefined;
        const val = fields().value();
        await this.saveEdit(id, val.note.trim(), val.status);
        return undefined;
      },
    },
  });

  protected setScene(value: Scene | '') {
    this.sceneFilter.set(value);
    this.page.set(1);
    this.editingId.set(null);
  }

  protected setStatus(value: ReviewNoteStatus | '') {
    this.statusFilter.set(value);
    this.page.set(1);
    this.editingId.set(null);
  }

  protected startEdit(item: ReviewNote) {
    if (this.editingId() === item.id) {
      this.editingId.set(null);
      return;
    }
    this.feedback.set(null);
    this.editForm().reset({ note: item.note, status: item.status });
    this.editingId.set(item.id);
  }

  protected cancelEdit() {
    this.editingId.set(null);
  }

  private async saveEdit(id: string, note: string, status: ReviewNoteStatus) {
    this.busyId.set(id);
    this.feedback.set(null);
    try {
      await this.api.update(id, { note, status });
      this.editingId.set(null);
      this.feedback.set({ error: false, message: '复盘笔记已更新' });
      this.list.reload();
    } catch (error) {
      this.feedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.busyId.set(null);
    }
  }

  protected async toggleStatus(item: ReviewNote) {
    if (this.busyId()) return;
    const next: ReviewNoteStatus = item.status === 'mastered' ? 'pending' : 'mastered';
    this.busyId.set(item.id);
    this.feedback.set(null);
    try {
      await this.api.update(item.id, { status: next });
      this.feedback.set({ error: false, message: next === 'mastered' ? '已标记为掌握' : '已恢复为待复盘' });
      this.list.reload();
    } catch (error) {
      this.feedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.busyId.set(null);
    }
  }

  protected async startReplay(item: ReviewNote) {
    if (this.busyId()) return;
    this.busyId.set(item.id);
    this.feedback.set(null);
    this.activeSessionId.set(null);
    try {
      const session = await this.interviews.create({ reviewNoteId: item.id });
      await this.router.navigate(['/interview', session.id]);
    } catch (error) {
      const apiErr = toApiError(error);
      this.feedback.set({ error: true, message: apiErr.message });
      if (apiErr.code === 'SESSION_ALREADY_IN_PROGRESS') {
        const active = await this.interviews.list({ status: 'in_progress', pageSize: 1 }).catch(() => null);
        this.activeSessionId.set(active?.items[0]?.id ?? null);
      }
    } finally {
      this.busyId.set(null);
    }
  }

  protected async remove(item: ReviewNote) {
    if (this.busyId() || !confirm('从复盘本中移除这道题？')) return;
    this.busyId.set(item.id);
    this.feedback.set(null);
    try {
      await this.api.remove(item.id);
      if (this.editingId() === item.id) this.editingId.set(null);
      this.feedback.set({ error: false, message: '已移出复盘本' });
      this.list.reload();
    } catch (error) {
      this.feedback.set({ error: true, message: toApiError(error).message });
    } finally {
      this.busyId.set(null);
    }
  }

  protected errorMessage(err: unknown) {
    return toApiError(err).message;
  }
}
