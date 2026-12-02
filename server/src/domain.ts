export type Scene = 'tech' | 'hr' | 'defense';
export type Difficulty = 'junior' | 'middle' | 'senior';
export type SessionStatus = 'in_progress' | 'evaluating' | 'completed' | 'cancelled';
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
  createdAt: string;
  endedAt: string | null;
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
}

export type Evaluation = Omit<Report, 'sessionId' | 'createdAt'>;
