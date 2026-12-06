import { DatePipe } from '@angular/common';
import { Component, inject, resource, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MaterialService } from '../../core/api';
import { toApiError } from '../../core/api-error';
import type { MaterialSummary, MaterialType } from '../../core/models';

const MAX_BYTES = 5 * 1024 * 1024;
const PAGE_SIZE = 20;

@Component({
  selector: 'mm-materials',
  imports: [DatePipe, RouterLink],
  templateUrl: './materials.html',
  styleUrl: './materials.css',
})
export class MaterialsPage {
  private readonly api = inject(MaterialService);
  protected readonly page = signal(1);
  protected readonly materials = resource({ params: this.page, loader: ({ params }) => this.api.list(params, PAGE_SIZE) });
  protected readonly materialId = signal('');
  protected readonly detail = resource({ params: () => this.materialId() || undefined, loader: ({ params }) => this.api.get(params) });
  protected readonly type = signal<MaterialType>('resume');
  protected readonly file = signal<File | null>(null);
  protected readonly dragging = signal(false);
  protected readonly uploading = signal(false);
  protected readonly deleting = signal('');
  protected readonly error = signal('');
  protected readonly notice = signal('');
  protected readonly labels = { resume: '简历', readme: '项目材料' };
  protected readonly message = (error: unknown) => toApiError(error).message;

  protected choose(files: FileList | null) {
    this.notice.set('');
    this.error.set('');
    this.file.set(null);
    if (!files?.length) return;
    const file = files[0];
    if (files.length !== 1) this.error.set('每次请选择一个文件。');
    else if (!/\.(pdf|md|markdown|txt)$/i.test(file.name)) this.error.set('请选择 PDF、Markdown 或 TXT 文件。');
    else if (file.size > MAX_BYTES) this.error.set('文件大小不能超过 5 MiB。');
    else if (file.size === 0) this.error.set('所选文件为空。');
    else this.file.set(file);
  }

  protected drop(event: DragEvent) {
    event.preventDefault();
    this.dragging.set(false);
    if (!this.uploading()) this.choose(event.dataTransfer?.files ?? null);
  }

  protected async upload() {
    const file = this.file();
    if (!file || this.uploading()) return;
    this.error.set('');
    this.notice.set('');
    this.uploading.set(true);
    try {
      const created = await this.api.upload(file, this.type());
      this.file.set(null);
      this.notice.set('材料已上传。');
      if (this.page() === 1) this.materials.reload();
      else this.page.set(1);
      this.materialId.set(created.id);
    } catch (error) {
      this.error.set(this.message(error));
    } finally {
      this.uploading.set(false);
    }
  }

  protected async remove(item: MaterialSummary) {
    if (this.deleting() || !confirm(`删除「${item.fileName}」？`)) return;
    this.deleting.set(item.id);
    this.error.set('');
    this.notice.set('');
    try {
      await this.api.remove(item.id);
      if (this.materialId() === item.id) this.materialId.set('');
      this.notice.set('材料已删除。');
      if (this.page() > 1 && this.materials.hasValue() && this.materials.value().items.length === 1) this.page.update((page) => page - 1);
      else this.materials.reload();
    } catch (error) {
      this.error.set(this.message(error));
    } finally {
      this.deleting.set('');
    }
  }
}
