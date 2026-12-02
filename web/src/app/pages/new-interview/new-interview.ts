import { Component, computed, inject, signal } from '@angular/core';
import { FormField, FormRoot, form, max, maxLength, min, required } from '@angular/forms/signals';
import { Router, RouterLink } from '@angular/router';
import { ApiError } from '../../core/api-error';
import { InterviewService } from '../../core/interview.service';
import { DIFFICULTIES, SCENES, type CreateSessionRequest } from '../../core/models';

const POSITION_SUGGESTIONS: Record<string, string[]> = {
  tech: ['前端开发实习生', '后端开发工程师', 'Java 开发', '测试开发', '算法实习生'],
  hr: ['管培生', '产品经理助理', '运营实习生', '前端开发实习生'],
  defense: ['Web 课程项目', '毕业设计', '大创项目', '竞赛路演'],
};

type Model = Required<CreateSessionRequest>;

@Component({
  selector: 'mm-new-interview',
  imports: [FormRoot, FormField, RouterLink],
  templateUrl: './new-interview.html',
  styleUrl: './new-interview.css',
})
export class NewInterviewPage {
  private readonly api = inject(InterviewService);
  private readonly router = inject(Router);

  protected readonly scenes = SCENES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly showMaterial = signal(false);
  protected readonly serverError = signal<string | null>(null);
  protected readonly activeId = signal<string | null>(null);

  private readonly model = signal<Model>({
    scene: 'tech',
    position: '',
    difficulty: 'junior',
    questionCount: 5,
    material: '',
  });

  protected readonly suggestions = computed(() => POSITION_SUGGESTIONS[this.model().scene]);
  protected readonly positionLabel = computed(() => (this.model().scene === 'defense' ? '答辩项目' : '目标岗位'));
  protected readonly estimate = computed(() => Math.round(this.model().questionCount * 2.5));

  protected readonly f = form(
    this.model,
    (p) => {
      required(p.position, { message: '请填写岗位或项目名称' });
      maxLength(p.position, 40, { message: '不超过 40 个字' });
      maxLength(p.material, 6000, { message: '背景材料不超过 6000 字' });
      min(p.questionCount, 3);
      max(p.questionCount, 8);
    },
    {
      submission: {
        action: async (field) => {
          this.serverError.set(null);
          this.activeId.set(null);
          const v = field().value();
          try {
            const s = await this.api.create({
              scene: v.scene,
              position: v.position.trim(),
              difficulty: v.difficulty,
              questionCount: Number(v.questionCount),
              ...(v.material.trim() ? { material: v.material.trim() } : {}),
            });
            await this.router.navigate(['/interview', s.id]);
          } catch (err) {
            const e = err as ApiError;
            this.serverError.set(e.message);
            if (e.code === 'SESSION_ALREADY_IN_PROGRESS') {
              const active = await this.api.list({ status: 'in_progress', pageSize: 1 }).catch(() => null);
              this.activeId.set(active?.items[0]?.id ?? null);
            }
          }
          return undefined;
        },
      },
    },
  );

  protected pick(position: string) {
    this.f.position().value.set(position);
  }
}
