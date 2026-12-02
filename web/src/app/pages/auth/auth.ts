import { Component, computed, inject, input, signal } from '@angular/core';
import { FormField, FormRoot, email, form, maxLength, minLength, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { Wordmark } from '../../shared/wordmark';

interface AuthModel {
  email: string;
  password: string;
  nickname: string;
}

@Component({
  selector: 'mm-auth',
  imports: [FormRoot, FormField, RouterLink, Wordmark],
  templateUrl: './auth.html',
  styleUrl: './auth.css',
})
export class AuthPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);

  /** 来自路由 data */
  readonly mode = input<'login' | 'register'>('login');
  /** 来自 query 参数，登录后跳回原页面 */
  readonly redirect = input<string | undefined>();

  protected readonly isRegister = computed(() => this.mode() === 'register');
  protected readonly serverError = signal<string | null>(null);

  private readonly model = signal<AuthModel>({ email: '', password: '', nickname: '' });

  protected readonly f = form(
    this.model,
    (p) => {
      required(p.email, { message: '请填写邮箱' });
      email(p.email, { message: '邮箱格式不正确' });
      required(p.password, { message: '请填写密码' });
      minLength(p.password, 8, { message: '密码至少 8 位', when: () => this.isRegister() });
      required(p.nickname, { message: '请填写昵称', when: () => this.isRegister() });
      maxLength(p.nickname, 24, { message: '昵称不超过 24 个字' });
    },
    {
      submission: {
        action: async (field) => {
          this.serverError.set(null);
          const { email, password, nickname } = field().value();
          try {
            if (this.isRegister()) await this.auth.register({ email, password, nickname: nickname.trim() });
            else await this.auth.login({ email, password });
          } catch (err) {
            const e = err as ApiError;
            if (e.code === 'EMAIL_TAKEN') return { kind: 'server', message: e.message, fieldTree: field.email };
            this.serverError.set(e.message);
            return undefined;
          }
          await this.router.navigateByUrl(this.safeRedirect());
          return undefined;
        },
      },
    },
  );

  private safeRedirect() {
    const r = this.redirect();
    return r && r.startsWith('/') && !r.startsWith('//') ? r : '/app';
  }
}
