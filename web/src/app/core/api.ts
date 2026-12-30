import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import { toApiError } from './api-error';
import type {
  AdminOverview,
  AdminUser,
  AssignmentInput,
  AuditLog,
  Bank,
  BankDetail,
  BankInput,
  Camp,
  CampDetail,
  CampMember,
  CampSession,
  LeaderboardEntry,
  MaterialDetail,
  MaterialSummary,
  MaterialType,
  Page,
  Question,
  QuestionInput,
  StudyGuide,
  Report,
  ReviewNote,
  ReviewNotesPage,
  ReviewNoteStatus,
  RevisionRequest,
  RevisionStatus,
  Role,
  Scene,
  Assignment,
  User,
} from './models';

type Query = Record<string, string | number | undefined>;

/** 统一把 HttpClient 的 Observable 转成 Promise，并把错误转成 ApiError */
@Injectable({ providedIn: 'root' })
export class Api {
  private readonly http = inject(HttpClient);

  private async run<T>(req: Observable<T>): Promise<T> {
    try {
      return await firstValueFrom(req);
    } catch (err) {
      throw toApiError(err);
    }
  }

  private params(q: Query = {}) {
    let p = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') p = p.set(k, v);
    return p;
  }

  get = <T>(url: string, q?: Query) => this.run(this.http.get<T>(url, { params: this.params(q) }));
  post = <T>(url: string, body: unknown = null) => this.run(this.http.post<T>(url, body));
  patch = <T>(url: string, body: unknown) => this.run(this.http.patch<T>(url, body));
  put = <T>(url: string, body: unknown) => this.run(this.http.put<T>(url, body));
  delete = (url: string) => this.run(this.http.delete<void>(url));
}

@Injectable({ providedIn: 'root' })
export class BankService {
  private readonly api = inject(Api);

  list(scope: 'mine' | 'public' | 'available' = 'available', scene?: Scene) {
    return this.api.get<{ items: Bank[] }>('/api/banks', { scope, scene }).then((r) => r.items);
  }
  get = (id: string) => this.api.get<BankDetail>(`/api/banks/${id}`);
  study = (questionId: string) => this.api.get<StudyGuide>(`/api/questions/${encodeURIComponent(questionId)}/study`);
  create = (body: BankInput) => this.api.post<Bank>('/api/banks', body);
  update = (id: string, body: Partial<BankInput>) => this.api.patch<Bank>(`/api/banks/${id}`, body);
  remove = (id: string) => this.api.delete(`/api/banks/${id}`);
  addQuestion = (bankId: string, body: QuestionInput) => this.api.post<Question>(`/api/banks/${bankId}/questions`, body);
  addQuestionsBatch = (bankId: string, items: QuestionInput[]) =>
    this.api.post<{ items: Question[]; added: number }>(`/api/banks/${bankId}/questions/batch`, { items });
  updateQuestion = (id: string, body: Partial<QuestionInput>) => this.api.patch<Question>(`/api/questions/${id}`, body);
  removeQuestion = (id: string) => this.api.delete(`/api/questions/${id}`);
}

@Injectable({ providedIn: 'root' })
export class CampService {
  private readonly api = inject(Api);

  list = () => this.api.get<{ items: Camp[] }>('/api/camps').then((r) => r.items);
  get = (id: string) => this.api.get<CampDetail>(`/api/camps/${id}`);
  create = (body: { name: string; description?: string }) => this.api.post<Camp>('/api/camps', body);
  update = (id: string, body: { name: string; description?: string }) => this.api.patch<Camp>(`/api/camps/${id}`, body);
  remove = (id: string) => this.api.delete(`/api/camps/${id}`);
  join = (inviteCode: string) => this.api.post<Camp>('/api/camps/join', { inviteCode });
  resetInviteCode = (id: string) => this.api.post<Camp>(`/api/camps/${id}/invite-code`);
  members = (id: string) => this.api.get<{ items: CampMember[] }>(`/api/camps/${id}/members`).then((r) => r.items);
  removeMember = (id: string, userId: string) => this.api.delete(`/api/camps/${id}/members/${userId}`);
  leaderboard = (id: string) => this.api.get<{ items: LeaderboardEntry[] }>(`/api/camps/${id}/leaderboard`).then((r) => r.items);
  sessions = (id: string) => this.api.get<{ items: CampSession[] }>(`/api/camps/${id}/sessions`).then((r) => r.items);
  addAssignment = (id: string, body: AssignmentInput) => this.api.post<Assignment>(`/api/camps/${id}/assignments`, body);
  removeAssignment = (id: string, assignmentId: string) => this.api.delete(`/api/camps/${id}/assignments/${assignmentId}`);
}

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly api = inject(Api);

  overview = () => this.api.get<AdminOverview>('/api/admin/overview');
  updateAiDailyQuota = (aiDailyQuota: number) => this.api.patch<{ aiDailyQuota: number }>('/api/admin/ai-quota', { aiDailyQuota });
  users = (q: { q?: string; role?: Role; page?: number }) => this.api.get<Page<AdminUser>>('/api/admin/users', q);
  setRole = (id: string, role: Role) => this.api.patch<User>(`/api/admin/users/${id}`, { role });
  setBanned = (id: string, banned: boolean, banReason?: string | null) =>
    this.api.patch<User>(`/api/admin/users/${id}`, { banned, ...(banReason !== undefined ? { banReason } : {}) });
  review = (bankId: string, decision: 'approved' | 'rejected') => this.api.patch(`/api/admin/banks/${bankId}/review`, { decision });
  auditLogs = () => this.api.get<{ items: AuditLog[] }>('/api/admin/audit-logs').then((r) => r.items);
}

@Injectable({ providedIn: 'root' })
export class MaterialService {
  private readonly api = inject(Api);

  list = (page = 1, pageSize = 20) => this.api.get<Page<MaterialSummary>>('/api/materials', { page, pageSize });
  get = (id: string) => this.api.get<MaterialDetail>(`/api/materials/${id}`);
  remove = (id: string) => this.api.delete(`/api/materials/${id}`);

  upload(file: File, type: MaterialType) {
    const form = new FormData();
    form.append('type', type);
    form.append('file', file);
    return this.api.post<MaterialDetail>('/api/materials', form);
  }
}

@Injectable({ providedIn: 'root' })
export class ReviewNoteService {
  private readonly api = inject(Api);

  list = (q?: { scene?: Scene; status?: ReviewNoteStatus; sessionId?: string; page?: number; pageSize?: number }) =>
    this.api.get<ReviewNotesPage>('/api/review-notes', q);
  get = (id: string) => this.api.get<ReviewNote>(`/api/review-notes/${id}`);
  save = (body: { sessionId: string; questionIndex: number; note?: string; status?: ReviewNoteStatus }) =>
    this.api.post<ReviewNote>('/api/review-notes', body);
  update = (id: string, body: { note?: string; status?: ReviewNoteStatus }) =>
    this.api.patch<ReviewNote>(`/api/review-notes/${id}`, body);
  remove = (id: string) => this.api.delete(`/api/review-notes/${id}`);
}

@Injectable({ providedIn: 'root' })
export class RevisionService {
  private readonly api = inject(Api);

  list = (q?: { campId?: string; status?: RevisionStatus }) =>
    this.api.get<{ items: RevisionRequest[] }>('/api/revisions', q).then((r) => r.items);
  bySession = (sessionId: string) =>
    this.api.get<{ revision: RevisionRequest | null }>(`/api/revisions/by-session/${sessionId}`).then((r) => r.revision);
  create = (body: { sourceSessionId: string; instruction: string }) => this.api.post<RevisionRequest>('/api/revisions', body);
  markReviewed = (id: string) => this.api.patch<RevisionRequest>(`/api/revisions/${id}/review`, {});
}

export type { Report };
