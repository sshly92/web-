import { Component, computed, inject, linkedSignal, resource, signal } from '@angular/core';
import { FormField, FormRoot, disabled, form, max, maxLength, min, required } from '@angular/forms/signals';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { BankService, MaterialService } from '../../core/api';
import { ApiError } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { InterviewService } from '../../core/interview.service';
import { DIFFICULTIES, SCENES, difficultyLabel, sceneLabel, type CreateSessionRequest } from '../../core/models';

const MAX_FOLLOWUPS = { junior: 1, middle: 1, senior: 2 } as const;

const POSITION_SUGGESTIONS: Record<string, string[]> = {
  tech: ['前端开发实习生', '后端开发工程师', 'Java 开发', '测试开发', '算法实习生'],
  hr: ['管培生', '产品经理助理', '运营实习生', '前端开发实习生'],
  defense: ['Web 课程项目', '毕业设计', '大创项目', '竞赛路演'],
};

type Model = Required<Omit<CreateSessionRequest, 'bankId' | 'assignmentId' | 'materialId' | 'reviewNoteId' | 'revisionRequestId'>>;

@Component({
  selector: 'mm-new-interview',
  imports: [FormRoot, FormField, RouterLink],
  templateUrl: './new-interview.html',
  styleUrl: './new-interview.css',
})
export class NewInterviewPage {
  private readonly api = inject(InterviewService);
  private readonly banks = inject(BankService);
  private readonly materials = inject(MaterialService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  private readonly requestedScene = this.route.snapshot.queryParamMap.get('scene');
  private readonly requestedDifficulty = this.route.snapshot.queryParamMap.get('difficulty');
  private readonly requestedPosition = this.route.snapshot.queryParamMap.get('position')?.trim().slice(0, 40) ?? '';
  private readonly requestedBankId = this.route.snapshot.queryParamMap.get('bankId')?.trim() ?? '';

  protected readonly scenes = SCENES;
  protected readonly difficulties = DIFFICULTIES;
  protected readonly showMaterial = signal(false);
  protected readonly materialId = signal('');
  protected readonly materialOptions = resource({ loader: async () => {
    const first = await this.materials.list(1, 50);
    const items = [...first.items];
    const pages = Math.ceil(first.total / first.pageSize);
    for (let page = 2; page <= pages; page++) items.push(...(await this.materials.list(page, first.pageSize)).items);
    return items;
  } });
  protected readonly serverError = signal<string | null>(null);
  protected readonly activeId = signal<string | null>(null);

  private readonly model = signal<Model>({
    scene: SCENES.find(({ value }) => value === this.requestedScene)?.value ?? 'tech',
    position: this.requestedPosition || this.auth.user()?.targetPosition || '',
    difficulty: DIFFICULTIES.find(({ value }) => value === this.requestedDifficulty)?.value ?? 'junior',
    questionCount: 5,
    material: '',
  });

  protected readonly bankId = linkedSignal({
    source: () => this.model().scene,
    computation: (scene) => (this.requestedBankId && scene === (SCENES.find(({ value }) => value === this.requestedScene)?.value ?? 'tech') ? this.requestedBankId : ''),
  });
  protected readonly bankOptions = resource({
    params: () => this.model().scene,
    loader: async ({ params }) => (await this.banks.list('available', params)).filter((bank) => bank.questionCount > 0),
  });

  protected readonly suggestions = computed(() => POSITION_SUGGESTIONS[this.model().scene]);
  protected readonly positionLabel = computed(() => (this.model().scene === 'defense' ? '答辩项目' : '目标岗位'));
  protected readonly estimate = computed(() => Math.round(this.model().questionCount * 2.5));

  /** 右侧「面试单」：把当前选择翻译成面试官视角的一句话 */
  protected readonly slip = computed(() => {
    const m = this.model();
    const bank = this.bankOptions.hasValue() ? this.bankOptions.value().find((b) => b.id === this.bankId()) : undefined;
    const material = this.materialOptions.hasValue() ? this.materialOptions.value().find((x) => x.id === this.materialId()) : undefined;
    return {
      scene: sceneLabel(m.scene),
      position: m.position.trim(),
      difficulty: difficultyLabel(m.difficulty),
      count: m.questionCount,
      followups: MAX_FOLLOWUPS[m.difficulty],
      source: bank ? `题库「${bank.name}」` : 'AI 按场景出题',
      material: material ? material.fileName : m.material.trim() ? `粘贴的文字（${m.material.trim().length} 字）` : null,
    };
  });

  protected readonly f = form(
    this.model,
    (p) => {
      required(p.position, { message: '请填写岗位或项目名称' });
      maxLength(p.position, 40, { message: '不超过 40 个字' });
      maxLength(p.material, 6000, { message: '背景材料不超过 6000 字' });
      disabled(p.material, () => !!this.materialId());
      min(p.questionCount, 3);
      max(p.questionCount, 8);
    },
    {
      submission: {
        action: async (field) => {
          this.serverError.set(null);
          this.activeId.set(null);
          const v = field().value();
          const selectedBank = this.bankId();
          const selectedMaterial = this.materialId();
          try {
            const s = await this.api.create({
              scene: v.scene,
              position: v.position.trim(),
              difficulty: v.difficulty,
              questionCount: Number(v.questionCount),
              ...(selectedBank ? { bankId: selectedBank } : {}),
              ...(selectedMaterial ? { materialId: selectedMaterial } : v.material.trim() ? { material: v.material.trim() } : {}),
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
