import { MockAiProvider } from './ai/mock.ts';
import { OpenAiCompatibleProvider } from './ai/openai.ts';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';

const ai = config.ai.apiKey ? new OpenAiCompatibleProvider(config.ai) : new MockAiProvider(config.mockStreamDelayMs);

if (!config.databaseUrl) throw new Error('Set DATABASE_URL in server/.env before starting MockMate');
const db = openDb(config.databaseUrl);
const app = await buildApp({
  db,
  ai,
  jwtSecret: config.jwtSecret,
  secureCookies: config.isProduction,
  logger: true,
  aiDailyQuota: config.aiDailyQuota,
  sessionTimeoutMinutes: config.sessionTimeoutMinutes,
  advanceRateLimit: config.advanceRateLimit,
  trustedProxyHops: config.trustedProxyHops,
  adminEmails: config.adminEmails,
});
app.addHook('onClose', () => db.$client.end());
db.$client.on('error', (error) => app.log.error(error, 'Idle PostgreSQL connection failed'));
try {
  await db.$client.query('SELECT deadline_at FROM interview_sessions LIMIT 0');
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  await app.close();
  if (error instanceof Error && 'code' in error && (error.code === '42P01' || error.code === '42703')) {
    throw new Error('Run npm run db:migrate before starting MockMate', { cause: error });
  }
  throw error;
}

process.once('SIGINT', () => void app.close());
process.once('SIGTERM', () => void app.close());
app.log.info(`AI provider: ${ai.name}`);
