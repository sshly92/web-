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
    createdAt: { type: 'string' },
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

export const createSessionBody = {
  type: 'object',
  required: ['scene', 'position', 'difficulty', 'questionCount'],
  additionalProperties: false,
  properties: {
    scene: { type: 'string', enum: ['tech', 'hr', 'defense'] },
    position: { type: 'string', minLength: 1, maxLength: 40 },
    difficulty: { type: 'string', enum: ['junior', 'middle', 'senior'] },
    questionCount: { type: 'integer', minimum: 3, maximum: 8 },
    material: { type: 'string', maxLength: 6000 },
  },
} as const;

export const advanceBody = {
  type: 'object',
  additionalProperties: false,
  properties: {
    answer: { type: 'string', minLength: 1, maxLength: 3000 },
  },
} as const;

export const patchSessionBody = {
  type: 'object',
  required: ['action'],
  additionalProperties: false,
  properties: {
    action: { type: 'string', enum: ['finish', 'cancel'] },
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
    status: { type: 'string', enum: ['in_progress', 'evaluating', 'completed', 'cancelled'] },
    page: { type: 'integer', minimum: 1, default: 1 },
    pageSize: { type: 'integer', minimum: 1, maximum: 50, default: 10 },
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
