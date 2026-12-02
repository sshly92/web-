import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { toApiError } from './api-error';
import type { User } from './models';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly _user = signal<User | null>(null);

  readonly user = this._user.asReadonly();
  readonly isLoggedIn = computed(() => this._user() !== null);

  /** 应用启动时恢复登录状态；401 视为未登录，不算错误 */
  async restore() {
    try {
      this._user.set(await firstValueFrom(this.http.get<User>('/api/me')));
    } catch {
      this._user.set(null);
    }
  }

  async login(body: { email: string; password: string }) {
    try {
      this._user.set(await firstValueFrom(this.http.post<User>('/api/auth/login', body)));
    } catch (err) {
      throw toApiError(err);
    }
  }

  async register(body: { email: string; password: string; nickname: string }) {
    try {
      this._user.set(await firstValueFrom(this.http.post<User>('/api/auth/register', body)));
    } catch (err) {
      throw toApiError(err);
    }
  }

  async logout() {
    await firstValueFrom(this.http.post('/api/auth/logout', null)).catch(() => undefined);
    this._user.set(null);
  }
}
