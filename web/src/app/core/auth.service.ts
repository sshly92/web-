import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { toApiError } from './api-error';
import type { Role, User } from './models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly _user = signal<User | null>(null);

  readonly user = this._user.asReadonly();
  readonly isLoggedIn = computed(() => this._user() !== null);
  readonly role = computed<Role | null>(() => this._user()?.role ?? null);
  readonly isCoach = computed(() => this.role() === 'coach' || this.role() === 'admin');
  readonly isAdmin = computed(() => this.role() === 'admin');

  /** 应用启动时恢复登录状态；401 视为未登录，不算错误 */
  async restore() {
    try {
      this._user.set(await firstValueFrom(this.http.get<User>('/api/me')));
    } catch {
      this._user.set(null);
    }
  }

  private async run(req: Promise<User>) {
    try {
      this._user.set(await req);
    } catch (err) {
      throw toApiError(err);
    }
  }

  login(body: { email: string; password: string }) {
    return this.run(firstValueFrom(this.http.post<User>('/api/auth/login', body)));
  }

  register(body: { email: string; password: string; nickname: string }) {
    return this.run(firstValueFrom(this.http.post<User>('/api/auth/register', body)));
  }

  updateProfile(body: { nickname?: string; targetPosition?: string | null }) {
    return this.run(firstValueFrom(this.http.patch<User>('/api/me', body)));
  }

  async changePassword(body: { currentPassword: string; newPassword: string }) {
    try {
      await firstValueFrom(this.http.put('/api/me/password', body));
    } catch (err) {
      throw toApiError(err);
    }
  }

  async logout() {
    await firstValueFrom(this.http.post('/api/auth/logout', null)).catch(() => undefined);
    this._user.set(null);
  }
}
