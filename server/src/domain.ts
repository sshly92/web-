export type Scene = 'tech' | 'hr' | 'defense';
export type MaterialType = 'resume' | 'readme';
export const MAX_BACKGROUND_CHARS = 6000;
export const MAX_ANSWER_CHARS = 4000;
export const MAX_REVIEW_NOTE_CHARS = 2000;
export const REVIEW_NOTE_STATUSES = ['pending', 'mastered'] as const;
export type ReviewNoteStatus = (typeof REVIEW_NOTE_STATUSES)[number];
export const REVISION_STATUSES = ['awaiting_revision', 'submitted', 'reviewed'] as const;
export type RevisionStatus = (typeof REVISION_STATUSES)[number];
export const MAX_REVISION_INSTRUCTION_CHARS = 500;
export type Difficulty = 'junior' | 'middle' | 'senior';
export const SESSION_STATUSES = ['in_progress', 'paused', 'evaluating', 'completed', 'cancelled'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const SESSION_MODES = ['full', 'replay'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];
export const SESSION_ACTIONS = ['pause', 'resume', 'finish', 'cancel'] as const;
export type SessionAction = (typeof SESSION_ACTIONS)[number];
export const DEFAULT_SESSION_TIMEOUT_MINUTES = 60;
export type TurnRole = 'interviewer' | 'candidate';
export type TurnKind = 'question' | 'followup' | 'closing' | 'answer';
export type InterviewerKind = Exclude<TurnKind, 'answer'>;

export const SCENE_LABEL: Record<Scene, string> = { tech: '技术面试', hr: 'HR 面试', defense: '项目答辩' };
export const DIFFICULTY_LABEL: Record<Difficulty, string> = { junior: '入门', middle: '进阶', senior: '挑战' };

export const DIMENSIONS = [
  { key: 'depth', label: '专业深度' },
  { key: 'clarity', label: '表达清晰' },
  { key: 'structure', label: '逻辑结构' },
  { key: 'evidence', label: '例证具体' },
  { key: 'adaptability', label: '追问应对' },
] as const;
export type DimensionKey = (typeof DIMENSIONS)[number]['key'];

export interface Session {
  id: string;
  userId: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  material: string | null;
  status: SessionStatus;
  currentQuestion: number;
  followupsOnCurrent: number;
  bankId: string | null;
  assignmentId: string | null;
  mode: SessionMode;
  sourceNoteId: string | null;
  /** 从题库抽出的主问题，按顺序使用；不足的部分由 AI 生成 */
  questionPlan: string[];
  version: number;
  deadlineAt: string;
  pausedAt: string | null;
  timedOut: boolean;
  createdAt: string;
  endedAt: string | null;
}

export type Role = 'student' | 'coach' | 'admin';

export interface CurrentUser {
  id: string;
  email: string;
  nickname: string;
  role: Role;
}

export interface Turn {
  seq: number;
  role: TurnRole;
  kind: TurnKind;
  questionIndex: number;
  content: string;
  createdAt: string;
}

export interface Report {
  sessionId: string;
  totalScore: number;
  summary: string;
  dimensions: { key: DimensionKey; label: string; score: number; comment: string }[];
  items: { questionIndex: number; question: string; score: number; comment: string; highlights: string[] }[];
  suggestions: string[];
  createdAt: string;
  coachComment?: string | null;
  coachCommentedAt?: string | null;
}

export type Evaluation = Omit<Report, 'sessionId' | 'createdAt' | 'coachComment' | 'coachCommentedAt'>;
export const DEFAULT_AI_DAILY_QUOTA = 120;
export const MAX_AI_DAILY_QUOTA = 1_000_000;
