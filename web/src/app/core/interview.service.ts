import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import { ApiError, errorFromResponse, toApiError } from './api-error';
import type {
  CreateSessionRequest,
  Difficulty,
  Page,
  Report,
  Scene,
  Session,
  SessionDetail,
  SessionListItem,
  SessionMode,
  SessionStatus,
  Stats,
  Turn,
  TurnKind,
} from './models';

export type AdvanceEvent =
  | { type: 'answer'; turn: Turn }
  | { type: 'meta'; kind: Exclude<TurnKind, 'answer'>; questionIndex: number; questionCount: number }
  | { type: 'delta'; text: string }
  | { type: 'done'; turn: Turn; session: Session };

@Injectable({ providedIn: 'root' })
export class InterviewService {
  private readonly http = inject(HttpClient);

  private async call<T>(req: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(req);
    } catch (err) {
      throw toApiError(err);
    }
  }

  create(body: CreateSessionRequest) {
    return this.call(this.http.post<Session>('/api/sessions', body));
  }

  list(opts: { page?: number; pageSize?: number; status?: SessionStatus; scene?: Scene; mode?: SessionMode } = {}) {
    let params = new HttpParams().set('page', opts.page ?? 1).set('pageSize', opts.pageSize ?? 10);
    if (opts.status) params = params.set('status', opts.status);
    if (opts.scene) params = params.set('scene', opts.scene);
    if (opts.mode) params = params.set('mode', opts.mode);
    return this.call(this.http.get<Page<SessionListItem>>('/api/sessions', { params }));
  }

  get(id: string) {
    return this.call(this.http.get<SessionDetail>(`/api/sessions/${id}`));
  }

  finish(id: string) {
    return this.call(this.http.patch<Session>(`/api/sessions/${id}`, { action: 'finish' }));
  }

  pause(id: string) {
    return this.call(this.http.patch<Session>(`/api/sessions/${id}`, { action: 'pause' }));
  }

  resume(id: string) {
    return this.call(this.http.patch<Session>(`/api/sessions/${id}`, { action: 'resume' }));
  }

  cancel(id: string) {
    return this.call(this.http.patch<Session>(`/api/sessions/${id}`, { action: 'cancel' }));
  }

  createReport(id: string) {
    return this.call(this.http.post<Report>(`/api/sessions/${id}/report`, null));
  }

  getReport(id: string) {
    return this.call(this.http.get<Report>(`/api/sessions/${id}/report`));
  }

  saveCoachComment(id: string, coachComment: string | null) {
    return this.call(this.http.patch<Report>(`/api/sessions/${id}/report`, { coachComment }));
  }

  stats(filter?: { scene?: Scene; difficulty?: Difficulty; position?: string }) {
    let params = new HttpParams();
    if (filter?.scene) params = params.set('scene', filter.scene);
    if (filter?.difficulty) params = params.set('difficulty', filter.difficulty);
    if (filter?.position?.trim()) params = params.set('position', filter.position.trim());
    return this.call(this.http.get<Stats>('/api/me/stats', { params }));
  }

  /**
   * 推进面试并读取 SSE 流。HttpClient 不便处理 POST 流式响应，因此这里直接使用 fetch。
   * 回调按到达顺序收到事件；流中的 error 事件会以 ApiError 抛出。
   */
  async advance(id: string, answer: string | undefined, onEvent: (e: AdvanceEvent) => void, signal?: AbortSignal) {
    const res = await fetch(`/api/sessions/${id}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(answer === undefined ? {} : { answer }),
      credentials: 'same-origin',
      signal,
    }).catch(() => {
      throw new ApiError(0, 'NETWORK_ERROR', '无法连接服务器，请检查网络或稍后再试');
    });
    if (!res.ok || !res.body) throw await errorFromResponse(res);

    const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += value;
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() ?? '';
      for (const block of blocks) {
        const event = /^event: (.+)$/m.exec(block)?.[1];
        const raw = /^data: (.+)$/m.exec(block)?.[1];
        if (!event || !raw) continue;
        const data = JSON.parse(raw);
        if (event === 'error') throw new ApiError(502, data.error?.code ?? 'STREAM_ERROR', data.error?.message ?? '生成失败，请重试');
        onEvent({ type: event, ...data } as AdvanceEvent);
      }
    }
  }
}
