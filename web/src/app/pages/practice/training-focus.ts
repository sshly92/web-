import type { Report } from '../../core/models';
import type { PracticeRubric } from './practice-round';

interface Focus extends PracticeRubric {
  cue: string;
}

const criteria: Record<string, Focus> = {
  depth: {
    cue: '选一个关键决定，讲清楚为什么这样做。',
    checks: ['解释了做法背后的原理或判断依据', '比较了另一种可行的选择', '说清了当前做法的代价和适用条件'],
    focus: '挑一个决定说透。先提出当时的限制，再说明你用什么依据排除了另一种做法，最后指出什么条件会让你改变选择。',
  },
  clarity: {
    cue: '第一句话直接回答问题，再展开细节。',
    checks: ['开头直接给出了自己的结论', '用具体的人和动作说明了过程', '解释了听众可能不熟悉的术语'],
    focus: '回听开头两句话。试着只保留结论和一个关键理由，把需要解释的背景移到后面。',
  },
  structure: {
    cue: '按背景、行动、结果组织一次回答。',
    checks: ['交代了目标和限制', '按先后顺序讲清了关键动作', '结尾用结果回应了开头的问题'],
    focus: '用一句话交代当时的目标，挑两个有因果关系的动作展开，最后说明怎样判断目标是否达成。',
  },
  evidence: {
    cue: '给出一个别人可以核对的例子。',
    checks: ['描述了一次具体经历', '区分了自己和团队分别做的事', '举出了可核对的结果、数据或反馈'],
    focus: '把“效果很好”换成一次能复现的验收或具体反馈。只有在确实记录过时才引用数字，并交代比较条件。',
  },
  adaptability: {
    cue: '先抓住对方新加的条件，再补充或修正观点。',
    checks: ['指出了问题中的限制或隐含前提', '针对关键条件补充了具体细节', '说清了条件变化时会怎样调整结论'],
    focus: '先回应最需要澄清的部分，再补充一个新事实。没有追问时，可以主动说明一个会改变原结论的条件。',
  },
};

export function trainingOptions(dimensions: Report['dimensions']) {
  return dimensions
    .filter(dim => Object.hasOwn(criteria, dim.key))
    .map(dim => ({ ...dim, ...criteria[dim.key] }));
}

export function lowestScore<T extends { score: number }>(items: T[]) {
  return items.reduce<T | null>((lowest, item) => !lowest || item.score < lowest.score ? item : lowest, null);
}
