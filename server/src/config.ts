import { DEFAULT_AI_DAILY_QUOTA, DEFAULT_SESSION_TIMEOUT_MINUTES } from './domain.ts';

const isProduction = process.env.NODE_ENV === 'production';

const jwtSecret = process.env.JWT_SECRET ?? (isProduction ? '' : 'dev-only-secret-change-me-in-production');
if (!jwtSecret) throw new Error('JWT_SECRET must be set in production');

export const config = {
  isProduction,
  host: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 3000),
  databaseUrl: process.env.DATABASE_URL ?? '',
  sessionTimeoutMinutes: Number(process.env.SESSION_TIMEOUT_MINUTES?.trim() || DEFAULT_SESSION_TIMEOUT_MINUTES),
  advanceRateLimit: Number(process.env.ADVANCE_RATE_LIMIT?.trim() || 20),
  trustedProxyHops: Number(process.env.TRUSTED_PROXY_HOPS?.trim() || 0),
  jwtSecret,
  ai: {
    apiKey: process.env.AI_API_KEY ?? '',
    baseUrl: process.env.AI_BASE_URL ?? 'https://api.deepseek.com',
    model: process.env.AI_MODEL ?? 'deepseek-chat',
  },
  mockStreamDelayMs: Number(process.env.MOCK_STREAM_DELAY_MS ?? 28),
  /** 每个用户每天最多调用 AI 的次数（提问与评估各算一次） */
  aiDailyQuota: Number(process.env.AI_DAILY_QUOTA?.trim() || DEFAULT_AI_DAILY_QUOTA),
  /** 用这些邮箱注册的账号自动成为管理员，逗号分隔 */
  adminEmails: (process.env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean),
};
