import { Component, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, minLength, required } from '@angular/forms/signals';
import { toApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';

@Component({
  selector: 'mm-settings',
  imports: [FormField, FormRoot],
  templateUrl: './settings.html',
  styles: `
    .settings { align-items: start; gap: var(--space-5); }
    .panel h2 { font-size: var(--t-md); }
    .email { overflow-wrap: anywhere; }
  `,
})
export class SettingsPage {
  protected readonly auth = inject(AuthService);
  protected readonly profileFeedback = signal<{ error: boolean; message: string } | null>(null);
  protected readonly passwordFeedback = signal<{ error: boolean; message: string } | null>(null);

  protected readonly profile = form(signal({
    nickname: this.auth.user()?.nickname ?? '',
    targetPosition: this.auth.user()?.targetPosition ?? '',
  }), (path) => {
    required(path.nickname, { message: '请填写昵称' });
    maxLength(path.nickname, 24, { message: '昵称不超过 24 个字' });
    maxLength(path.targetPosition, 40, { message: '目标岗位不超过 40 个字' });
  }, {
    submission: {
      action: async (fields) => {
        this.profileFeedback.set(null);
        const value = fields().value();
        const nickname = value.nickname.trim();
        if (!nickname) return { kind: 'required', message: '请填写昵称', fieldTree: fields.nickname };
        try {
          await this.auth.updateProfile({ nickname, targetPosition: value.targetPosition.trim() || null });
          this.profileFeedback.set({ error: false, message: '个人资料已保存' });
        } catch (error) {
          this.profileFeedback.set({ error: true, message: toApiError(error).message });
        }
        return undefined;
      },
    },
  });

  protected readonly passwords = form(signal({ currentPassword: '', newPassword: '' }), (path) => {
    required(path.currentPassword, { message: '请填写当前密码' });
    maxLength(path.currentPassword, 72, { message: '密码不超过 72 个字符' });
    required(path.newPassword, { message: '请填写新密码' });
    minLength(path.newPassword, 8, { message: '新密码至少 8 个字符' });
    maxLength(path.newPassword, 72, { message: '新密码不超过 72 个字符' });
  }, {
    submission: {
      action: async (fields) => {
        this.passwordFeedback.set(null);
        try {
          await this.auth.changePassword(fields().value());
          fields().reset({ currentPassword: '', newPassword: '' });
          this.passwordFeedback.set({ error: false, message: '密码已修改' });
        } catch (error) {
          this.passwordFeedback.set({ error: true, message: toApiError(error).message });
        }
      },
    },
  });
}
