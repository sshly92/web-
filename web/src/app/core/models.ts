export type Scene = 'tech' | 'hr' | 'defense';
export type Difficulty = 'junior' | 'middle' | 'senior';
export type SessionStatus = 'in_progress' | 'evaluating' | 'completed' | 'cancelled';
export type TurnKind = 'question' | 'followup' | 'closing' | 'answer';

export interface User {
  id: string;
  email: string;
  nickname: string;
  role: 'student' | 'coach' | 'admin';
  createdAt: string;
}

export interface Turn {
  seq: number;
  role: 'interviewer' | 'candidate';
  kind: TurnKind;
  questionIndex: number;
  content: string;
  createdAt: string;
}

export interface Session {
  id: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  status: SessionStatus;
  currentQuestion: number;
  followupsOnCurrent: number;
  createdAt: string;
  endedAt: string | null;
}

export interface SessionDetail extends Session {
  hasMaterial: boolean;
  turns: Turn[];
}

export interface SessionListItem {
  id: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  status: SessionStatus;
  createdAt: string;
  endedAt: string | null;
  totalScore: number | null;
}

export interface Page<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
}

export interface CreateSessionRequest {
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  material?: string;
}

export interface Report {
  sessionId: string;
  totalScore: number;
  summary: string;
  dimensions: { key: string; label: string; score: number; comment: string }[];
  items: { questionIndex: number; question: string; score: number; comment: string; highlights: string[] }[];
  suggestions: string[];
  createdAt: string;
}

export interface Stats {
  completed: number;
  averageScore: number | null;
  bestScore: number | null;
  trend: { sessionId: string; date: string; score: number; position: string }[];
  dimensions: { key: string; label: string; average: number | null }[];
}

export const SCENES: { value: Scene; label: string; hint: string }[] = [
  { value: 'tech', label: '技术面试', hint: '项目经历、原理与排错思路' },
  { value: 'hr', label: 'HR 面试', hint: '动机、协作与职业规划' },
  { value: 'defense', label: '项目答辩', hint: '架构选型、难点与不足' },
];

export const DIFFICULTIES: { value: Difficulty; label: string }[] = [
  { value: 'junior', label: '入门' },
  { value: 'middle', label: '进阶' },
  { value: 'senior', label: '挑战' },
];

export const sceneLabel = (s: Scene) => SCENES.find((x) => x.value === s)?.label ?? s;
export const difficultyLabel = (d: Difficulty) => DIFFICULTIES.find((x) => x.value === d)?.label ?? d;

export const STATUS_LABEL: Record<SessionStatus, string> = {
  in_progress: '进行中',
  evaluating: '待评分',
  completed: '已完成',
  cancelled: '已放弃',
};
