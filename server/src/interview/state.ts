import type { Difficulty, InterviewerKind, Session, Turn } from '../domain.ts';

const MAX_FOLLOWUPS: Record<Difficulty, number> = { junior: 1, middle: 1, senior: 2 };
const SHORT_ANSWER = 100;

export type AdvanceCheck =
  | { ok: true; needsAnswer: boolean }
  | { ok: false; code: 'ANSWER_REQUIRED' | 'ANSWER_NOT_EXPECTED' | 'INTERVIEW_FINISHED'; message: string };

/** 判断本次 advance 请求是否合法：何时必须带回答、何时不能带 */
export function checkAdvance(turns: Turn[], answer: string | undefined): AdvanceCheck {
  const last = turns.at(-1);
  if (last?.kind === 'closing') return { ok: false, code: 'INTERVIEW_FINISHED', message: '面试已结束，请生成报告' };
  const awaitingAnswer = last?.role === 'interviewer';
  if (awaitingAnswer && !answer?.trim()) return { ok: false, code: 'ANSWER_REQUIRED', message: '请先回答当前问题' };
  if (!awaitingAnswer && answer !== undefined)
    return { ok: false, code: 'ANSWER_NOT_EXPECTED', message: '当前没有待回答的问题' };
  return { ok: true, needsAnswer: awaitingAnswer };
}

/** 由后端决定下一步：追问、换题或收尾。前端不能左右这个决定。 */
export function decideNext(session: Session, lastAnswer: string | undefined): InterviewerKind {
  if (session.currentQuestion === 0) return 'question';
  const canFollowUp = session.followupsOnCurrent < MAX_FOLLOWUPS[session.difficulty];
  if (lastAnswer !== undefined && canFollowUp) {
    const isShort = lastAnswer.trim().length < SHORT_ANSWER;
    const probeLongAnswer = session.followupsOnCurrent === 0 && session.currentQuestion % 2 === 1;
    if (isShort || probeLongAnswer) return 'followup';
  }
  return session.currentQuestion < session.questionCount ? 'question' : 'closing';
}

/** 生成一条面试官发言后的计数器变化 */
export function applyInterviewerTurn(session: Session, kind: InterviewerKind) {
  if (kind === 'question') return { currentQuestion: session.currentQuestion + 1, followupsOnCurrent: 0 };
  if (kind === 'followup') return { currentQuestion: session.currentQuestion, followupsOnCurrent: session.followupsOnCurrent + 1 };
  return { currentQuestion: session.currentQuestion, followupsOnCurrent: session.followupsOnCurrent };
}

export function questionIndexFor(session: Session, kind: InterviewerKind) {
  return kind === 'question' ? session.currentQuestion + 1 : session.currentQuestion;
}
