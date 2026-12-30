export type Scene = 'tech' | 'hr' | 'defense';
export type Difficulty = 'junior' | 'middle' | 'senior';
export type SessionStatus = 'in_progress' | 'paused' | 'evaluating' | 'completed' | 'cancelled';
export type SessionMode = 'full' | 'replay';
export type TurnKind = 'question' | 'followup' | 'closing' | 'answer';
export type Role = 'student' | 'coach' | 'admin';
export type MaterialType = 'resume' | 'readme';

export interface MaterialSummary {
  id: string;
  type: MaterialType;
  fileName: string;
  charCount: number;
  skills: string[];
  createdAt: string;
}

export interface MaterialDetail extends MaterialSummary {
  extractedText: string;
}

/* 复盘笔记 */
export type ReviewNoteStatus = 'pending' | 'mastered';

export interface ReviewNote {
  id: string;
  sessionId: string;
  questionTurnId: number;
  questionIndex: number;
  note: string;
  status: ReviewNoteStatus;
  createdAt: string;
  updatedAt: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  sessionCreatedAt: string;
  question: string;
  answers: string[];
  followups: number;
  followUpQuestions: string[];
  score: number | null;
  comment: string;
  highlights: string[];
  replayCount: number;
  latestReplaySessionId: string | null;
  latestReplayScore: number | null;
}

export interface ReviewNotesPage extends Page<ReviewNote> {
  counts: { total: number; pending: number; mastered: number };
}

/* 教练复练任务 */
export type RevisionStatus = 'awaiting_revision' | 'submitted' | 'reviewed';

export interface RevisionRequest {
  id: string;
  campId: string;
  campName: string;
  assignmentId: string | null;
  assignmentTitle: string | null;
  sourceSessionId: string;
  studentId: string;
  studentNickname: string;
  coachId: string;
  coachNickname: string;
  instruction: string;
  status: RevisionStatus;
  revisionSessionId: string | null;
  revisionSessionStatus: string | null;
  sourceScore: number | null;
  revisionScore: number | null;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  createdAt: string;
  submittedAt: string | null;
  reviewedAt: string | null;
}

export interface User {
  id: string;
  email: string;
  nickname: string;
  role: Role;
  targetPosition: string | null;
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
  bankId: string | null;
  assignmentId: string | null;
  mode: SessionMode;
  sourceNoteId: string | null;
  plannedQuestions: number;
  deadlineAt: string;
  pausedAt: string | null;
  timedOut: boolean;
  createdAt: string;
  endedAt: string | null;
}

export interface SessionDetail extends Session {
  access: 'owner' | 'coach' | 'admin';
  ownerNickname: string | null;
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
  mode: SessionMode;
  sourceNoteId: string | null;
  assignmentTitle: string | null;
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
  scene?: Scene;
  position?: string;
  difficulty?: Difficulty;
  questionCount?: number;
  material?: string;
  materialId?: string;
  bankId?: string;
  assignmentId?: string;
  reviewNoteId?: string;
  revisionRequestId?: string;
}

export interface Report {
  sessionId: string;
  totalScore: number;
  summary: string;
  dimensions: { key: string; label: string; score: number; comment: string }[];
  items: { questionIndex: number; question: string; score: number; comment: string; highlights: string[] }[];
  suggestions: string[];
  createdAt: string;
  coachComment: string | null;
  coachCommentedAt: string | null;
}

export interface StatsComparisonEntry {
  sessionId: string;
  date: string;
  totalScore: number;
  position: string;
  scene: Scene;
  difficulty: Difficulty;
}

export interface StatsComparison {
  previous: StatsComparisonEntry;
  latest: StatsComparisonEntry;
  totalDelta: number;
  dimensions: { key: string; label: string; previous: number; latest: number; delta: number }[];
}

export interface Stats {
  aiQuota: { limit: number; used: number; remaining: number; resetsAt: string };
  completed: number;
  averageScore: number | null;
  bestScore: number | null;
  trend: { sessionId: string; date: string; score: number; position: string }[];
  dimensions: { key: string; label: string; average: number | null }[];
  comparison: StatsComparison | null;
}

/* 题库 */
export type ReviewStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface Bank {
  id: string;
  isOfficial: boolean;
  suggestedPosition: string | null;
  name: string;
  description: string;
  scene: Scene;
  visibility: 'private' | 'public';
  reviewStatus: ReviewStatus;
  questionCount: number;
  ownerNickname: string;
  isMine: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Question {
  id: string;
  content: string;
  difficulty: Difficulty;
  keyPoints: string[];
  createdAt: string;
}

export interface StudyGuide {
  answer: string;
  explanation: string;
  source: { title: string; url: string };
}

export interface BankDetail extends Bank {
  questions: Question[];
}

export interface BankInput {
  name: string;
  description?: string;
  scene: Scene;
  visibility?: 'private' | 'public';
}

export interface QuestionInput {
  content: string;
  keyPoints?: string[];
  difficulty?: Difficulty;
}

/* 训练营 */
export interface Camp {
  id: string;
  name: string;
  description: string;
  coachNickname: string;
  memberCount: number;
  assignmentCount: number;
  isCoach: boolean;
  inviteCode: string | null;
  createdAt: string;
}

export interface Assignment {
  id: string;
  campId: string;
  title: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  bankId: string | null;
  bankName: string | null;
  dueAt: string | null;
  createdAt: string;
  myCompleted: number;
  myBest: number | null;
  finishedMembers: number;
}

export interface CampDetail extends Camp {
  assignments: Assignment[];
}

export interface AssignmentInput {
  title: string;
  scene: Scene;
  position: string;
  difficulty: Difficulty;
  questionCount: number;
  bankId?: string | null;
  dueAt?: string | null;
}

export interface CampMember {
  userId: string;
  nickname: string;
  email: string;
  joinedAt: string;
  completed: number;
  averageScore: number | null;
  bestScore: number | null;
  lastPracticeAt: string | null;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  bestScore: number;
  completed: number;
  isMe: boolean;
}

export interface CampSession {
  sessionId: string;
  status: SessionStatus;
  nickname: string;
  assignmentId: string;
  assignmentTitle: string;
  totalScore: number | null;
  commented: boolean;
  createdAt: string;
}

/* 管理 */
export interface AiUsageTrendPoint {
  day: string;
  calls: number;
  activeUsers: number;
}

export interface AdminOverview {
  users: { total: number; student: number; coach: number; admin: number };
  sessions: { total: number; completed: number; today: number };
  camps: number;
  aiCallsToday: number;
  aiDailyQuota: number;
  aiProvider: string;
  aiUsageTrend: AiUsageTrendPoint[];
  pendingBanks: Bank[];
}

export interface AdminUser extends User {
  bannedAt: string | null;
  banReason: string | null;
  sessionCount: number;
  aiCallsToday: number;
}

export interface AuditLog {
  id: number;
  actor: string;
  action: string;
  targetType: string;
  targetId: string;
  detail: string;
  createdAt: string;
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

export const ROLE_LABEL: Record<Role, string> = { student: '学员', coach: '教练', admin: '管理员' };

export const REVIEW_LABEL: Record<ReviewStatus, string> = {
  none: '仅自己可见',
  pending: '待审核',
  approved: '已公开',
  rejected: '未通过审核',
};

export const sceneLabel = (s: Scene) => SCENES.find((x) => x.value === s)?.label ?? s;
export const difficultyLabel = (d: Difficulty) => DIFFICULTIES.find((x) => x.value === d)?.label ?? d;

export const STATUS_LABEL: Record<SessionStatus, string> = {
  in_progress: '进行中',
  paused: '已暂停',
  evaluating: '待评分',
  completed: '已完成',
  cancelled: '已放弃',
};

export const REVIEW_NOTE_STATUS_LABEL: Record<ReviewNoteStatus, string> = {
  pending: '待复盘',
  mastered: '已掌握',
};

export const REVISION_STATUS_LABEL: Record<RevisionStatus, string> = {
  awaiting_revision: '待复练',
  submitted: '已提交复练',
  reviewed: '已复核',
};
