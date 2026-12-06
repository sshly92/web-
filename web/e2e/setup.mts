import { readFile, stat } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../dist/web/browser', import.meta.url));
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

export default async function setup() {
  const configuredOrigin = process.env.MOCKMATE_E2E_ORIGIN;
  if (configuredOrigin) {
    const target = new URL(configuredOrigin);
    if (!['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
      throw new Error('MOCKMATE_E2E_ORIGIN must be an HTTP(S) URL without credentials.');
    }
    const response = await fetch(new URL('/api/health', target), { signal: AbortSignal.timeout(10_000) });
    if (!response.ok || (await response.json()).ai !== 'mock') {
      throw new Error('Browser acceptance needs an isolated, healthy deployment with Mock AI.');
    }
    process.env.MOCKMATE_E2E_ORIGIN = target.origin;
    return;
  }

  if (!process.env.TEST_DATABASE_URL) {
    try { loadEnvFile(fileURLToPath(new URL('../../server/.env', import.meta.url))); } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
    }
  }
  if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL before running browser tests.');
  await stat(resolve(root, 'index.html'));

  const [{ MockAiProvider }, { buildApp }, { migrateDb, openDb }] = await Promise.all([
    import('../../server/src/ai/mock.ts'),
    import('../../server/src/app.ts'),
    import('../../server/src/db.ts'),
  ]);

  const url = new URL(process.env.TEST_DATABASE_URL);
  const controller = openDb(url.toString());
  const dbName = `mockmate_e2e_${crypto.randomUUID().replaceAll('-', '')}`;
  let created = false;
  let db: ReturnType<typeof openDb> | undefined;
  let app: Awaited<ReturnType<typeof buildApp>> | undefined;

  const cleanup = async () => {
    try {
      await app?.close();
    } finally {
      try {
        await db?.$client.end();
        if (created) await controller.$client.query(`DROP DATABASE "${dbName}"`);
      } finally {
        await controller.$client.end();
      }
    }
  };
  try {
    await controller.$client.query(`CREATE DATABASE "${dbName}"`);
    created = true;
    url.pathname = `/${dbName}`;
    db = openDb(url.toString());
    await migrateDb(db);
    app = await buildApp({ db, ai: new MockAiProvider(10), jwtSecret: crypto.randomUUID() });
    app.get<{ Params: { '*': string } }>('/*', async (request, reply) => {
      const path = request.params['*'];
      if (path.startsWith('api/')) return reply.callNotFound();
      const file = resolve(root, extname(path) ? path : 'index.html');
      if (!file.startsWith(root + sep)) return reply.callNotFound();
      const mime = types[extname(file)];
      if (!mime) return reply.callNotFound();
      const body = await readFile(file).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return null;
      });
      return body ? reply.type(mime).send(body) : reply.callNotFound();
    });
    process.env.MOCKMATE_E2E_ORIGIN = await app.listen({ host: '127.0.0.1', port: 0 });
  } catch (error) {
    await cleanup();
    throw error;
  }
  return cleanup;
}
