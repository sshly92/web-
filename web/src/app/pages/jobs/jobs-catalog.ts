import type { Scene } from '../../core/models';

interface Job {
  id: string;
  label: string;
  position: string;
  scene: Scene;
  aliases: readonly string[];
}

export const JOBS = [
  { id: 'frontend', label: '前端开发', position: '前端开发实习生', scene: 'tech', aliases: ['前端', 'frontend'] },
  { id: 'backend', label: '后端开发', position: '后端开发工程师', scene: 'tech', aliases: ['后端', '服务端', 'backend', 'Java 开发'] },
  { id: 'testing', label: '测试开发', position: '测试开发工程师', scene: 'tech', aliases: ['测试', '质量保障', 'QA'] },
  { id: 'data', label: '数据分析', position: '数据分析师', scene: 'tech', aliases: ['数据分析', '商业分析', 'data analyst'] },
  { id: 'product', label: '产品经理', position: '产品经理助理', scene: 'hr', aliases: ['产品经理', '产品助理', '产品实习', 'product manager'] },
  { id: 'operations', label: '运营', position: '运营实习生', scene: 'hr', aliases: ['运营'] },
] as const satisfies readonly Job[];

export type JobId = typeof JOBS[number]['id'];

export function jobForPosition(position?: string | null) {
  if (!position) return undefined;
  const normalize = (text: string) => text.toLowerCase().replace(/[\s-]/g, '');
  const target = normalize(position);
  const matches = JOBS.filter(job => job.aliases.some(alias => target.includes(normalize(alias))));
  return matches.length === 1 ? matches[0] : undefined;
}

export function findJob(id?: string) {
  return JOBS.find(job => job.id === id);
}

export function interviewUrl(job: Job) {
  return '/app/new?scene=' + job.scene + '&position=' + encodeURIComponent(job.position);
}
