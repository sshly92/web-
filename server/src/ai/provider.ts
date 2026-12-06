import type { Evaluation, InterviewerKind, Session, Turn } from '../domain.ts';

export interface InterviewerRequest {
  session: Session;
  turns: Turn[];
  kind: InterviewerKind;
  questionIndex: number;
  /** 题库指定的主问题；为空时由 AI 自行出题 */
  presetQuestion?: string;
  signal?: AbortSignal;
}

export interface AiProvider {
  readonly name: string;
  /** 流式生成面试官的下一句话 */
  streamInterviewer(req: InterviewerRequest): AsyncIterable<string>;
  /** 返回未经校验的原始评估结果；调用方负责 Schema 校验 */
  evaluate(session: Session, turns: Turn[]): Promise<unknown>;
}

export function pairQuestionsAndAnswers(turns: Turn[]) {
  const map = new Map<number, { question: string; answers: string[]; followups: number }>();
  for (const t of turns) {
    if (t.kind === 'closing') continue;
    const entry = map.get(t.questionIndex) ?? { question: '', answers: [], followups: 0 };
    if (t.kind === 'question') entry.question = t.content;
    if (t.kind === 'followup') entry.followups++;
    if (t.kind === 'answer') entry.answers.push(t.content);
    map.set(t.questionIndex, entry);
  }
  return [...map.entries()].map(([questionIndex, v]) => ({ questionIndex, ...v }));
}

export type { Evaluation };
