import { MAX_AI_DAILY_QUOTA, MAX_ANSWER_CHARS, MAX_BACKGROUND_CHARS, MAX_REVIEW_NOTE_CHARS, MAX_REVISION_INSTRUCTION_CHARS, REVIEW_NOTE_STATUSES, REVISION_STATUSES, SESSION_ACTIONS, SESSION_MODES, SESSION_STATUSES } from './domain.ts';

const errorResponse = {
  type: 'object',
  properties: {
    error: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string' },
        message: { type: 'string' },
        details: { type: 'array' },
        requestId: { type: 'string' },
      },
    },
  },
} as const;

export const errorResponses = { 400: errorResponse, 401: errorResponse, 403: errorResponse, 404: errorResponse, 409: errorResponse };

export const userSchema = {
  type: 'object',
  required: ['id', 'email', 'nickname', 'role', 'createdAt'],
  properties: {
    id: { type: 'string' },
    email: { type: 'string' },
    nickname: { type: 'string' },
    role: { type: 'string', enum: ['student', 'coach', 'admin'] },
    targetPosition: { type: ['string', 'null'] },
    createdAt: { type: 'string' },
  },
} as const;

export const updateProfileBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    nickname: { type: 'string', minLength: 1, maxLength: 24 },
    targetPosition: { type: ['string', 'null'], maxLength: 40 },
  },
} as const;

export const changePasswordBody = {
  type: 'object',
  required: ['currentPassword', 'newPassword'],
  additionalProperties: false,
  properties: {
    currentPassword: { type: 'string', maxLength: 72 },
    newPassword: { type: 'string', minLength: 8, maxLength: 72 },
  },
} as const;

export const registerBody = {
  type: 'object',
  required: ['email', 'password', 'nickname'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', format: 'email', maxLength: 120 },
    password: { type: 'string', minLength: 8, maxLength: 72 },
    nickname: { type: 'string', minLength: 1, maxLength: 24 },
  },
} as const;

export const loginBody = {
  type: 'object',
  required: ['email', 'password'],
  additionalProperties: false,
  properties: {
    email: { type: 'string', maxLength: 120 },
    password: { type: 'string', maxLength: 72 },
  },
} as const;

const sceneProp = { type: 'string', enum: ['tech', 'hr', 'defense'] } as const;
const difficultyProp = { type: 'string', enum: ['junior', 'middle', 'senior'] } as const;
const questionCountProp = { type: 'integer', minimum: 3, maximum: 8 } as const;

/** 四种创建方式：自定义参数（可选题库）、领取训练营任务、单题重练、或响应教练复练任务 */
export const createSessionBody = {
  type: 'object',
  additionalProperties: false,
  anyOf: [
    { required: ['assignmentId'] },
    { required: ['reviewNoteId'] },
    { required: ['revisionRequestId'] },
    { required: ['scene', 'position', 'difficulty', 'questionCount'] },
  ],
  properties: {
    scene: sceneProp,
    position: { type: 'string', minLength: 1, maxLength: 40 },
    difficulty: difficultyProp,
    questionCount: questionCountProp,
    material: { type: 'string', maxLength: MAX_BACKGROUND_CHARS },
    materialId: { type: 'string', minLength: 1, maxLength: 64 },
    bankId: { type: 'string', minLength: 1, maxLength: 64 },
    assignmentId: { type: 'string', minLength: 1, maxLength: 64 },
    reviewNoteId: { type: 'string', minLength: 1, maxLength: 64 },
    revisionRequestId: { type: 'string', minLength: 1, maxLength: 64 },
  },
} as const;

export const coachCommentBody = {
  type: 'object',
  required: ['coachComment'],
  additionalProperties: false,
  properties: { coachComment: { type: ['string', 'null'], maxLength: 1000 } },
} as const;

export const bankBody = {
  type: 'object',
  required: ['name', 'scene'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 40 },
    description: { type: 'string', maxLength: 300 },
    scene: sceneProp,
    visibility: { type: 'string', enum: ['private', 'public'], default: 'private' },
  },
} as const;

export const bankPatchBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: bankBody.properties,
} as const;

export const questionBody = {
  type: 'object',
  required: ['content'],
  additionalProperties: false,
  properties: {
    content: { type: 'string', minLength: 4, maxLength: 300 },
    keyPoints: { type: 'array', maxItems: 8, items: { type: 'string', minLength: 1, maxLength: 60 }, default: [] },
    difficulty: { ...difficultyProp, default: 'middle' },
  },
} as const;

export const questionPatchBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: questionBody.properties,
} as const;

export const questionBatchBody = {
  type: 'object',
  required: ['items'],
  additionalProperties: false,
  properties: {
    items: {
      type: 'array',
      minItems: 1,
      maxItems: 50,
      items: questionBody,
    },
  },
} as const;

export const bankListQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scope: { type: 'string', enum: ['mine', 'public', 'available'], default: 'available' },
    scene: sceneProp,
  },
} as const;

export const campBody = {
  type: 'object',
  required: ['name'],
  additionalProperties: false,
  properties: {
    name: { type: 'string', minLength: 1, maxLength: 40 },
    description: { type: 'string', maxLength: 300 },
  },
} as const;

export const joinCampBody = {
  type: 'object',
  required: ['inviteCode'],
  additionalProperties: false,
  properties: { inviteCode: { type: 'string', minLength: 4, maxLength: 16 } },
} as const;

export const assignmentBody = {
  type: 'object',
  required: ['title', 'scene', 'position', 'difficulty', 'questionCount'],
  additionalProperties: false,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 40 },
    scene: sceneProp,
    position: { type: 'string', minLength: 1, maxLength: 40 },
    difficulty: difficultyProp,
    questionCount: questionCountProp,
    bankId: { type: ['string', 'null'], maxLength: 64 },
    dueAt: { type: ['string', 'null'], format: 'date-time' },
  },
} as const;

export const memberParams = {
  type: 'object',
  required: ['id', 'userId'],
  properties: { id: { type: 'string', maxLength: 64 }, userId: { type: 'string', maxLength: 64 } },
} as const;

export const adminUsersQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: 60 },
    role: { type: 'string', enum: ['student', 'coach', 'admin'] },
    page: { type: 'integer', minimum: 1, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  },
} as const;

export const aiQuotaBody = {
  type: 'object',
  additionalProperties: false,
  required: ['aiDailyQuota'],
  properties: { aiDailyQuota: { type: 'integer', minimum: 0, maximum: MAX_AI_DAILY_QUOTA } },
} as const;

export const adminUserPatchBody = {
  type: 'object',
  minProperties: 1,
  anyOf: [{ required: ['role'] }, { required: ['banned'] }],
  additionalProperties: false,
  properties: {
    role: { type: 'string', enum: ['student', 'coach', 'admin'] },
    banned: { type: 'boolean' },
    banReason: { type: ['string', 'null'], maxLength: 120 },
  },
} as const;

export const reviewBody = {
  type: 'object',
  required: ['decision'],
  additionalProperties: false,
  properties: { decision: { type: 'string', enum: ['approved', 'rejected'] } },
} as const;

export const advanceBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string', minLength: 1, maxLength: MAX_ANSWER_CHARS },
  },
} as const;

export const patchSessionBody = {
  type: 'object',
  required: ['action'],
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: SESSION_ACTIONS },
  },
} as const;

export const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', minLength: 1, maxLength: 64 } },
} as const;

export const listQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    status: { type: 'string', enum: SESSION_STATUSES },
    scene: sceneProp,
    mode: { type: 'string', enum: SESSION_MODES },
    page: { type: 'integer', minimum: 1, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
  },
} as const;

export const statsQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scene: sceneProp,
    difficulty: difficultyProp,
    position: { type: 'string', maxLength: 40 },
  },
} as const;

export const materialsListQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    page: { type: 'integer', minimum: 1, maximum: 100_000, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  },
} as const;

const reviewNoteStatusProp = { type: 'string', enum: REVIEW_NOTE_STATUSES } as const;

export const reviewNoteCreateBody = {
  type: 'object',
  required: ['sessionId', 'questionIndex'],
  additionalProperties: false,
  properties: {
    sessionId: { type: 'string', minLength: 1, maxLength: 64 },
    questionIndex: { type: 'integer', minimum: 1, maximum: 50 },
    note: { type: 'string', maxLength: MAX_REVIEW_NOTE_CHARS },
    status: reviewNoteStatusProp,
  },
} as const;

export const reviewNotePatchBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    note: { type: 'string', maxLength: MAX_REVIEW_NOTE_CHARS },
    status: reviewNoteStatusProp,
  },
} as const;

export const reviewNotesListQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    scene: sceneProp,
    status: reviewNoteStatusProp,
    sessionId: { type: 'string', minLength: 1, maxLength: 64 },
    page: { type: 'integer', minimum: 1, maximum: 100_000, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 20 },
  },
} as const;

export const revisionCreateBody = {
  type: 'object',
  required: ['sourceSessionId', 'instruction'],
  additionalProperties: false,
  properties: {
    sourceSessionId: { type: 'string', minLength: 1, maxLength: 64 },
    instruction: { type: 'string', minLength: 4, maxLength: MAX_REVISION_INSTRUCTION_CHARS },
  },
} as const;

export const revisionListQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    campId: { type: 'string', minLength: 1, maxLength: 64 },
    status: { type: 'string', enum: REVISION_STATUSES },
    page: { type: 'integer', minimum: 1, maximum: 100_000, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
  },
} as const;

/** AI 评估结果的 Schema：模型输出必须通过它才会入库 */
export const evaluationSchema = {
  type: 'object',
  required: ['totalScore', 'summary', 'dimensions', 'items', 'suggestions'],
  properties: {
    totalScore: { type: 'integer', minimum: 0, maximum: 100 },
    summary: { type: 'string', minLength: 1, maxLength: 400 },
    dimensions: {
      type: 'array',
      minItems: 5,
      maxItems: 5,
      items: {
        type: 'object',
        required: ['key', 'label', 'score', 'comment'],
        properties: {
          key: { type: 'string', enum: ['depth', 'clarity', 'structure', 'evidence', 'adaptability'] },
          label: { type: 'string' },
          score: { type: 'integer', minimum: 0, maximum: 100 },
          comment: { type: 'string', maxLength: 200 },
        },
      },
    },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['questionIndex', 'question', 'score', 'comment', 'highlights'],
        properties: {
          questionIndex: { type: 'integer', minimum: 1 },
          question: { type: 'string' },
          score: { type: 'integer', minimum: 0, maximum: 100 },
          comment: { type: 'string', maxLength: 300 },
          highlights: { type: 'array', maxItems: 3, items: { type: 'string', maxLength: 60 } },
        },
      },
    },
    suggestions: { type: 'array', minItems: 1, maxItems: 5, items: { type: 'string', maxLength: 160 } },
  },
} as const;
