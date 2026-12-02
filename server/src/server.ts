import { MockAiProvider } from './ai/mock.ts';
import { OpenAiCompatibleProvider } from './ai/openai.ts';
import { buildApp } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';

const ai = config.ai.apiKey ? new OpenAiCompatibleProvider(config.ai) : new MockAiProvider(config.mockStreamDelayMs);

const app = await buildApp({
  db: openDb(config.dbFile),
  ai,
  jwtSecret: config.jwtSecret,
  secureCookies: config.isProduction,
  logger: true,
});

await app.listen({ host: config.host, port: config.port });
app.log.info(`AI provider: ${ai.name}`);
