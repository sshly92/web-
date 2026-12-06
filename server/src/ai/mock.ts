import { setTimeout as sleep } from 'node:timers/promises';
import { DIMENSIONS, type DimensionKey, type Evaluation, type Scene, type Session, type Turn } from '../domain.ts';
import { pairQuestionsAndAnswers, type AiProvider, type InterviewerRequest } from './provider.ts';

const BANK: Record<Scene, string[]> = {
  tech: [
    '先请你介绍一个在「{position}」方向上做过的、最有挑战的项目：你负责哪一部分，难点在哪里？',
    '如果线上某个接口的响应时间突然从 100ms 变成了 3 秒，你会按什么顺序排查？',
    '前后端分离的项目里，权限校验应该放在哪里？为什么只在前端判断是不够的？',
    '说说你理解的 HTTP 缓存：强缓存和协商缓存分别是怎么工作的？',
    '你如何保证自己写的代码可测试、可维护？举一个具体的例子。',
    '讲一个你踩过的坑：当时的现象是什么，你是怎么定位的，最终原因是什么？',
    '如果让你给一个公开接口加限流，你会考虑哪些问题？',
    '你最近在学的一项新技术是什么？它解决了什么以前解决不好的问题？',
  ],
  hr: [
    '请用两分钟介绍一下你自己，重点说说和「{position}」相关的经历。',
    '为什么想申请这个岗位？你对它的日常工作有哪些了解？',
    '讲一次你和队友意见不一致的经历，最后是怎么解决的？',
    '说说一次你认为自己失败了的经历，你从中学到了什么？',
    '同时有三件紧急的事落到你身上时，你会怎么安排？',
    '你觉得自己最大的优点和一个需要改进的地方分别是什么？',
    '未来三年，你希望自己在职业上达到什么状态？',
    '如果入职后发现工作内容和预期差别很大，你会怎么处理？',
  ],
  defense: [
    '请用一分钟说明你们的项目解决了什么问题，主要给谁用？',
    '介绍一下系统的整体架构。为什么这样选型，而不是其他方案？',
    '你认为项目里最有技术含量的部分是什么？具体是怎么实现的？',
    '系统是怎么保证数据安全和权限正确的？如果有人绕过前端直接调接口会怎样？',
    '你们是怎么测试的？怎么证明系统是正确可用的？',
    '目前项目最大的不足是什么？如果再给你两周时间，你会优先改什么？',
    '团队是怎么分工协作的？你个人负责了哪些部分？',
    '如果用户量增长十倍，系统哪个环节会最先出问题？',
  ],
};

const FOLLOWUPS = [
  '你提到了「{snippet}」，能具体展开讲讲当时是怎么做的吗？',
  '这个做法有没有考虑过替代方案？为什么最后选择了它？',
  '能给一个具体的数据或例子来支撑你刚才的说法吗？',
  '如果让你重新做一次，你会改哪里？',
];

const MARKERS = ['首先', '其次', '然后', '最后', '第一', '第二', '因为', '所以', '比如', '例如', '结果', '最终', '通过'];

export function snippetOf(answer: string, max = 14) {
  const first = answer.trim().split(/[，。,.!?！？；;\n]/).find((s) => s.trim().length >= 4) ?? answer.trim();
  const s = first.trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}

function pickQuestion(session: Session, index: number) {
  const bank = BANK[session.scene];
  const offset = [...session.id].reduce((a, c) => a + c.charCodeAt(0), 0);
  const q = index === 1 ? bank[0] : bank[1 + ((offset + index) % (bank.length - 1))];
  return q.replace('{position}', session.position);
}

export function mockInterviewerText(req: InterviewerRequest): string {
  const { session, turns, kind, questionIndex } = req;
  if (kind === 'closing') return '好的，今天的面试就到这里，感谢你的回答。我会根据刚才的对话整理一份评估报告。';
  if (kind === 'followup') {
    const lastAnswer = turns.findLast((t) => t.kind === 'answer')?.content ?? '';
    const n = turns.filter((t) => t.kind === 'followup').length;
    return FOLLOWUPS[n % FOLLOWUPS.length].replace('{snippet}', snippetOf(lastAnswer));
  }
  const question = req.presetQuestion ?? pickQuestion(session, questionIndex);
  return questionIndex === 1 ? `你好，我是今天的面试官。我们直接开始吧。${question}` : question;
}

function scoreAnswer(text: string) {
  const len = text.trim().length;
  const lengthScore = Math.min(1, Math.log10(Math.max(len, 1)) / Math.log10(400));
  const markers = MARKERS.filter((m) => text.includes(m)).length;
  const hasNumber = /\d/.test(text);
  return {
    depth: 35 + lengthScore * 50 + (hasNumber ? 8 : 0),
    clarity: 50 + lengthScore * 30 + Math.min(markers, 3) * 4,
    structure: 40 + Math.min(markers, 5) * 10,
    evidence: 35 + (hasNumber ? 25 : 0) + (/比如|例如|举个例子/.test(text) ? 20 : 0) + lengthScore * 15,
    adaptability: 45 + lengthScore * 40,
  } satisfies Record<DimensionKey, number>;
}

function highlightsOf(text: string) {
  return text
    .split(/[，。,.!?！？；;\n]/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && (MARKERS.some((m) => s.includes(m)) || /\d/.test(s)))
    .slice(0, 2)
    .map((s) => (s.length > 40 ? `${s.slice(0, 40)}…` : s));
}

const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));

export function mockEvaluate(turns: Turn[]): Evaluation {
  const pairs = pairQuestionsAndAnswers(turns).filter((p) => p.answers.length > 0);
  const totals: Record<DimensionKey, number> = { depth: 0, clarity: 0, structure: 0, evidence: 0, adaptability: 0 };
  const items = pairs.map((p) => {
    const text = p.answers.join('\n');
    const s = scoreAnswer(text);
    for (const k of Object.keys(totals) as DimensionKey[]) totals[k] += s[k];
    const score = clamp((s.depth + s.clarity + s.structure + s.evidence + s.adaptability) / 5);
    const comment =
      score >= 80 ? '回答完整，有具体细节支撑，继续保持。'
      : score >= 60 ? '方向正确，但细节偏少，可以补充具体做法和结果。'
      : '回答过于简略，建议按"背景—行动—结果"展开。';
    const question = p.question.replace(/^你好，我是今天的面试官。我们直接开始吧。/, '');
    return { questionIndex: p.questionIndex, question, score, comment, highlights: highlightsOf(text) };
  });
  const n = Math.max(items.length, 1);
  const dimensions = DIMENSIONS.map((d) => {
    const score = clamp(totals[d.key] / n);
    return { key: d.key, label: d.label, score, comment: score >= 75 ? '表现稳定' : score >= 55 ? '还有提升空间' : '需要重点练习' };
  });
  const totalScore = clamp(dimensions.reduce((a, d) => a + d.score, 0) / dimensions.length);
  const weakest = [...dimensions].sort((a, b) => a.score - b.score).slice(0, 2);
  return {
    totalScore,
    summary: `本场共回答 ${items.length} 道主问题，综合得分 ${totalScore}。相对薄弱的是「${weakest[0].label}」和「${weakest[1].label}」。`,
    dimensions,
    items,
    suggestions: [
      '回答前先给结论，再用 2–3 个要点展开。',
      '多用具体数字描述结果，例如"响应时间从 3 秒降到 200 毫秒"。',
      `针对「${weakest[0].label}」，挑两道本场的题目重新作答并对比。`,
    ],
  };
}

/** 不依赖外部服务的 Provider：开发、测试和演示时使用 */
export class MockAiProvider implements AiProvider {
  readonly name = 'mock';
  readonly delayMs: number;

  constructor(delayMs = 0) {
    this.delayMs = delayMs;
  }

  async *streamInterviewer(req: InterviewerRequest) {
    const text = mockInterviewerText(req);
    for (let i = 0; i < text.length; i += 2) {
      if (req.signal?.aborted) return;
      if (this.delayMs) await sleep(this.delayMs);
      yield text.slice(i, i + 2);
    }
  }

  async evaluate(_session: Session, turns: Turn[]) {
    if (this.delayMs) await sleep(this.delayMs * 20);
    return mockEvaluate(turns);
  }
}
