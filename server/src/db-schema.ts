import { sql } from 'drizzle-orm';
import { type AnyPgColumn, boolean, check, date, foreignKey, index, integer, jsonb, pgEnum, pgTable, primaryKey, text, timestamp, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { REVIEW_NOTE_STATUSES, REVISION_STATUSES, SESSION_MODES, SESSION_STATUSES, type Report } from './domain.ts';

export const userRole = pgEnum('user_role', ['student', 'coach', 'admin']);
export const interviewScene = pgEnum('interview_scene', ['tech', 'hr', 'defense']);
export const interviewDifficulty = pgEnum('interview_difficulty', ['junior', 'middle', 'senior']);
export const sessionStatus = pgEnum('session_status', SESSION_STATUSES);
export const sessionMode = pgEnum('session_mode', SESSION_MODES);
export const turnRole = pgEnum('turn_role', ['interviewer', 'candidate']);
export const turnKind = pgEnum('turn_kind', ['question', 'followup', 'closing', 'answer']);
export const materialType = pgEnum('material_type', ['resume', 'readme']);
export const bankVisibility = pgEnum('bank_visibility', ['private', 'public']);
export const bankReview = pgEnum('bank_review', ['none', 'pending', 'approved', 'rejected']);
export const reviewNoteStatus = pgEnum('review_note_status', REVIEW_NOTE_STATUSES);
export const revisionStatus = pgEnum('revision_status', REVISION_STATUSES);

const instant = (name: string) => timestamp(name, { withTimezone: true, mode: 'string' });

export const users = pgTable('users', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  nickname: text('nickname').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: userRole('role').notNull().default('student'),
  targetPosition: text('target_position'),
  bannedAt: instant('banned_at'),
  banReason: text('ban_reason'),
  createdAt: instant('created_at').notNull(),
});

export const materials = pgTable('materials', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  type: materialType('type').notNull(),
  fileName: text('file_name').notNull(),
  extractedText: text('extracted_text').notNull(),
  skills: jsonb('skills').$type<string[]>().notNull().default([]),
  createdAt: instant('created_at').notNull(),
}, (table) => [index('idx_materials_owner').on(table.userId, table.createdAt.desc(), table.id.desc())]);

export const banks = pgTable('banks', {
  id: text('id').primaryKey(),
  // Only platform-managed banks are independent of a user account.
  ownerId: text('owner_id').references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  scene: interviewScene('scene').notNull(),
  visibility: bankVisibility('visibility').notNull().default('private'),
  reviewStatus: bankReview('review_status').notNull().default('none'),
  createdAt: instant('created_at').notNull(),
  updatedAt: instant('updated_at').notNull(),
}, (table) => [
  index('idx_banks_owner').on(table.ownerId),
  check('banks_official_public', sql`${table.ownerId} IS NOT NULL OR
    (${table.id} LIKE 'official-%' AND ${table.visibility} = 'public' AND ${table.reviewStatus} = 'approved')`),
]);

export interface StudyGuide {
  answer: string;
  explanation: string;
  source: { title: string; url: string };
}

export const questions = pgTable('questions', {
  id: text('id').primaryKey(),
  bankId: text('bank_id').notNull().references(() => banks.id, { onDelete: 'cascade' }),
  content: text('content').notNull(),
  keyPoints: jsonb('key_points').$type<string[]>().notNull().default([]),
  study: jsonb('study').$type<StudyGuide>(),
  difficulty: interviewDifficulty('difficulty').notNull(),
  createdAt: instant('created_at').notNull(),
}, (table) => [index('idx_questions_bank').on(table.bankId, table.createdAt)]);

export const camps = pgTable('camps', {
  id: text('id').primaryKey(),
  coachId: text('coach_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  inviteCode: text('invite_code').notNull().unique(),
  createdAt: instant('created_at').notNull(),
});

export const campMembers = pgTable('camp_members', {
  campId: text('camp_id').notNull().references(() => camps.id, { onDelete: 'cascade' }),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  joinedAt: instant('joined_at').notNull(),
}, (table) => [primaryKey({ columns: [table.campId, table.userId] }), index('idx_camp_members_user').on(table.userId)]);

export const assignments = pgTable('assignments', {
  id: text('id').primaryKey(),
  campId: text('camp_id').notNull().references(() => camps.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  scene: interviewScene('scene').notNull(),
  position: text('position').notNull(),
  difficulty: interviewDifficulty('difficulty').notNull(),
  questionCount: integer('question_count').notNull(),
  bankId: text('bank_id').references(() => banks.id, { onDelete: 'set null' }),
  dueAt: instant('due_at'),
  createdAt: instant('created_at').notNull(),
}, (table) => [index('idx_assignments_camp').on(table.campId, table.createdAt.desc())]);

export const sessions = pgTable('interview_sessions', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  scene: interviewScene('scene').notNull(),
  position: text('position').notNull(),
  difficulty: interviewDifficulty('difficulty').notNull(),
  questionCount: integer('question_count').notNull(),
  material: text('material'),
  status: sessionStatus('status').notNull(),
  currentQuestion: integer('current_question').notNull().default(0),
  followupsOnCurrent: integer('followups_on_current').notNull().default(0),
  bankId: text('bank_id').references(() => banks.id, { onDelete: 'set null' }),
  assignmentId: text('assignment_id').references(() => assignments.id, { onDelete: 'set null' }),
  mode: sessionMode('mode').notNull().default('full'),
  sourceNoteId: text('source_note_id'),
  questionPlan: jsonb('question_plan').$type<string[]>().notNull().default([]),
  version: integer('version').notNull().default(0),
  processingUntil: instant('processing_until'),
  deadlineAt: instant('deadline_at').notNull(),
  pausedAt: instant('paused_at'),
  timedOut: boolean('timed_out').notNull().default(false),
  createdAt: instant('created_at').notNull(),
  endedAt: instant('ended_at'),
}, (table) => [
  index('idx_sessions_user').on(table.userId, table.createdAt.desc()),
  index('idx_sessions_assignment').on(table.assignmentId),
  index('idx_sessions_source_note').on(table.userId, table.sourceNoteId),
  foreignKey({ columns: [table.sourceNoteId], foreignColumns: [reviewNotes.id], name: 'interview_sessions_source_note_id_fk' }).onDelete('set null'),
  uniqueIndex('idx_one_active_session').on(table.userId).where(sql`${table.status} = 'in_progress'`),
  check('valid_session_pause_metadata', sql`(${table.status}::text = 'paused') = (${table.pausedAt} IS NOT NULL)`),
]);

export const turns = pgTable('turns', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  sessionId: text('session_id').notNull().references((): AnyPgColumn => sessions.id, { onDelete: 'cascade' }),
  seq: integer('seq').notNull(),
  role: turnRole('role').notNull(),
  kind: turnKind('kind').notNull(),
  questionIndex: integer('question_index').notNull(),
  content: text('content').notNull(),
  createdAt: instant('created_at').notNull(),
}, (table) => [unique().on(table.sessionId, table.seq)]);

export const reports = pgTable('reports', {
  sessionId: text('session_id').primaryKey().references(() => sessions.id, { onDelete: 'cascade' }),
  totalScore: integer('total_score').notNull(),
  summary: text('summary').notNull(),
  dimensions: jsonb('dimensions').$type<Report['dimensions']>().notNull(),
  items: jsonb('items').$type<Report['items']>().notNull(),
  suggestions: jsonb('suggestions').$type<Report['suggestions']>().notNull(),
  coachComment: text('coach_comment'),
  coachCommentedAt: instant('coach_commented_at'),
  createdAt: instant('created_at').notNull(),
}, (table) => [check('valid_report_score', sql`${table.totalScore} BETWEEN 0 AND 100`)]);

export const aiUsage = pgTable('ai_usage', {
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  day: date('day').notNull(),
  calls: integer('calls').notNull().default(0),
}, (table) => [primaryKey({ columns: [table.userId, table.day] }), index('idx_ai_usage_day').on(table.day)]);

export const auditLogs = pgTable('audit_logs', {
  id: integer('id').primaryKey().generatedByDefaultAsIdentity(),
  actorId: text('actor_id').notNull(),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(),
  targetId: text('target_id').notNull(),
  detail: text('detail').notNull().default(''),
  createdAt: instant('created_at').notNull(),
});

export const platformSettings = pgTable('platform_settings', {
  id: integer('id').primaryKey(),
  aiDailyQuota: integer('ai_daily_quota').notNull(),
}, (table) => [
  check('singleton_platform_settings', sql`${table.id} = 1`),
  check('valid_daily_quota', sql`${table.aiDailyQuota} BETWEEN 0 AND 1000000`),
]);

export const reviewNotes = pgTable('review_notes', {
  id: text('id').primaryKey(),
  userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  sessionId: text('session_id').notNull().references((): AnyPgColumn => sessions.id, { onDelete: 'cascade' }),
  questionTurnId: integer('question_turn_id').notNull().references(() => turns.id, { onDelete: 'cascade' }),
  questionIndex: integer('question_index').notNull(),
  note: text('note').notNull().default(''),
  status: reviewNoteStatus('status').notNull().default('pending'),
  createdAt: instant('created_at').notNull(),
  updatedAt: instant('updated_at').notNull(),
}, (table) => [
  unique('uq_review_notes_owner_turn').on(table.userId, table.questionTurnId),
  index('idx_review_notes_owner_updated').on(table.userId, table.updatedAt.desc(), table.id.desc()),
  index('idx_review_notes_session').on(table.userId, table.sessionId),
]);

export const revisionRequests = pgTable('revision_requests', {
  id: text('id').primaryKey(),
  campId: text('camp_id').notNull().references(() => camps.id, { onDelete: 'cascade' }),
  assignmentId: text('assignment_id').references(() => assignments.id, { onDelete: 'set null' }),
  sourceSessionId: text('source_session_id').notNull().references((): AnyPgColumn => sessions.id, { onDelete: 'cascade' }),
  studentId: text('student_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  coachId: text('coach_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  instruction: text('instruction').notNull(),
  status: revisionStatus('status').notNull().default('awaiting_revision'),
  revisionSessionId: text('revision_session_id').references((): AnyPgColumn => sessions.id, { onDelete: 'set null' }),
  createdAt: instant('created_at').notNull(),
  submittedAt: instant('submitted_at'),
  reviewedAt: instant('reviewed_at'),
}, (table) => [
  unique('uq_revision_source_session').on(table.sourceSessionId),
  index('idx_revision_student_status').on(table.studentId, table.status, table.createdAt.desc()),
  index('idx_revision_camp').on(table.campId, table.createdAt.desc()),
]);
