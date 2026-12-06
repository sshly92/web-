import { Component, inject, input, linkedSignal, output, signal } from '@angular/core';
import { FormField, FormRoot, form, maxLength, required } from '@angular/forms/signals';
import { BankService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import { SCENES, type Bank, type BankInput } from '../../core/models';

@Component({
  selector: 'mm-bank-form',
  imports: [FormField, FormRoot],
  template: `
    <form class="form-grid" [formRoot]="fields" novalidate>
      <label class="field">
        <span class="field-label">题库名称</span>
        <input class="input" [formField]="fields.name" />
        @if (fields.name().touched()) {
          @for (error of fields.name().errors(); track error.kind) {
            <span class="field-error">{{ error.message }}</span>
          }
        }
      </label>
      <div class="form-grid two">
        <label class="field">
          <span class="field-label">面试场景</span>
          <select class="input" [formField]="fields.scene">
            @for (scene of scenes; track scene.value) {
              <option [value]="scene.value">{{ scene.label }}</option>
            }
          </select>
        </label>
        <label class="field">
          <span class="field-label">可见范围</span>
          <select class="input" [formField]="fields.visibility">
            <option value="private">仅自己可见</option>
            <option value="public">公开</option>
          </select>
          @if (fields.visibility().value() === 'public') {
            <span class="field-hint">教练提交的公开题库需经管理员审核。</span>
          }
        </label>
      </div>
      <label class="field">
        <span class="field-label">简介（可选）</span>
        <textarea class="input" rows="2" [formField]="fields.description"></textarea>
        @if (fields.description().invalid()) {
          <span class="field-error">简介不超过 300 个字</span>
        }
      </label>
      @if (error()) { <p class="banner" role="alert">{{ error() }}</p> }
      <div class="form-actions">
        <button type="submit" class="btn" [disabled]="fields().submitting()">
          {{ fields().submitting() ? '正在保存…' : bank() ? '保存题库' : '创建题库' }}
        </button>
        <button type="button" class="btn btn-quiet" [disabled]="fields().submitting()" (click)="cancelled.emit()">取消</button>
      </div>
    </form>
  `,
})
export class BankForm {
  private readonly api = inject(BankService);
  readonly bank = input<Bank>();
  readonly saved = output<Bank>();
  readonly cancelled = output<void>();
  protected readonly scenes = SCENES;
  protected readonly error = signal('');

  private readonly model = linkedSignal<Required<BankInput>>(() => {
    const bank = this.bank();
    return {
      name: bank?.name ?? '',
      scene: bank?.scene ?? 'tech',
      visibility: bank?.visibility ?? 'private',
      description: bank?.description ?? '',
    };
  });

  protected readonly fields = form(this.model, (path) => {
    required(path.name, { message: '请填写题库名称' });
    maxLength(path.name, 40, { message: '题库名称不超过 40 个字' });
    maxLength(path.description, 300);
  }, {
    submission: {
      action: async (fields) => {
        this.error.set('');
        const value = fields().value();
        const body = { ...value, name: value.name.trim(), description: value.description.trim() };
        if (!body.name) return { kind: 'required', message: '请填写题库名称', fieldTree: fields.name };
        const bank = this.bank();
        try {
          this.saved.emit(bank ? await this.api.update(bank.id, body) : await this.api.create(body));
        } catch (error) {
          this.error.set(toApiError(error).message);
        }
        return undefined;
      },
    },
  });
}
