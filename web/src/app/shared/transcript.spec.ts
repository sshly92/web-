import type { Turn } from '../core/models';
import { reportQuestions } from './transcript';

function turn(seq: number, kind: Turn['kind'], content: string, questionIndex = 1): Turn {
  return { seq, questionIndex, kind, role: kind === 'answer' ? 'candidate' : 'interviewer', content, createdAt: '' };
}

const item = { questionIndex: 1, question: '模型概括的问题', comment: '', score: 70, highlights: ['交付时间'] };

it('uses the original prompt and associates each answer with its own turn in sequence order', () => {
  const turns = [
    turn(4, 'answer', '交付时间提前了。'),
    turn(2, 'answer', '我负责协调。'),
    turn(5, 'question', '下一题', 2),
    turn(1, 'question', '你负责什么？'),
    turn(3, 'followup', '有什么效果？'),
    turn(6, 'closing', '结束', 2),
  ];
  const [first, second] = reportQuestions({ items: [item, { ...item, questionIndex: 2 }] }, turns);
  expect(first.question).toBe('你负责什么？');
  expect(first.followups).toBe(1);
  expect(first.rounds[0].previous).toEqual([{ text: '我负责协调。', marked: false }]);
  expect(first.rounds[1].previous?.[0]).toEqual({ text: '交付时间', marked: true });
  expect(second.rounds).toEqual([{ prompt: '下一题' }]);
});

it('keeps an unanswered follow-up empty and never invents missing turns from model output', () => {
  const [first, missing] = reportQuestions({ items: [item, { ...item, questionIndex: 2 }] }, [
    turn(1, 'question', '原题'), turn(2, 'answer', '回答'), turn(3, 'followup', '尚未回答的追问'),
  ]);
  expect(first.rounds[1]).toEqual({ prompt: '尚未回答的追问' });
  expect(missing.rounds).toHaveLength(0);
});
