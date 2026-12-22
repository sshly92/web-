import type { Report, Turn } from '../core/models';
import { markSegments, type Segment } from './highlight';

export interface QuestionRound {
  prompt: string;
  previous?: Segment[];
}

/** Pair by turn order. A manually finished interview may end with an unanswered follow-up. */
export function reportQuestions(report: Pick<Report, 'items'>, turns: Turn[]) {
  const byQuestion = new Map<number, Turn[]>();
  for (const turn of turns) {
    if (turn.kind === 'closing') continue;
    const group = byQuestion.get(turn.questionIndex) ?? [];
    group.push(turn);
    byQuestion.set(turn.questionIndex, group);
  }

  return report.items.map(item => {
    const group = byQuestion.get(item.questionIndex) ?? [];
    const rounds: QuestionRound[] = [];
    for (const turn of group.sort((a, b) => a.seq - b.seq)) {
      if (turn.kind === 'question' || turn.kind === 'followup') {
        rounds.push({ prompt: turn.content });
      } else if (turn.kind === 'answer' && rounds.length) {
        rounds[rounds.length - 1].previous = markSegments(turn.content, item.highlights);
      }
    }
    return {
      ...item,
      question: rounds[0]?.prompt ?? item.question,
      rounds,
      followups: Math.max(0, rounds.length - 1),
    };
  });
}
