const isProduction = process.env.NODE_ENV === 'production';

const jwtSecret = process.env.JWT_SECRET ?? (isProduction ? '' : 'dev-only-secret-change-me-in-production');
if (!jwtSecret) throw new Error('JWT_SECRET must be set in production');

export const config = {
  isProduction,
  host: process.env.HOST ?? '127.0.0.1',
  port: Number(process.env.PORT ?? 3000),
  dbFile: process.env.DB_FILE ?? 'data/mockmate.db',
  jwtSecret,
  ai: {
    apiKey: process.env.AI_API_KEY ?? '',
    baseUrl: process.env.AI_BASE_URL ?? 'https://api.deepseek.com',
    model: process.env.AI_MODEL ?? 'deepseek-chat',
  },
  mockStreamDelayMs: Number(process.env.MOCK_STREAM_DELAY_MS ?? 28),
};
