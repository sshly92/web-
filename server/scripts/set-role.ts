// 用法：npm run set-role -- <email> <student|coach|admin>
import { config } from '../src/config.ts';
import { openDb } from '../src/db.ts';
import { sql } from 'drizzle-orm';

const [email, role] = process.argv.slice(2);
if (!email || !['student', 'coach', 'admin'].includes(role)) {
  console.error('用法：npm run set-role -- <email> <student|coach|admin>');
  process.exit(1);
}

if (!config.databaseUrl) throw new Error('Set DATABASE_URL in server/.env');
const db = openDb(config.databaseUrl);
try {
  const result = await db.execute(sql`UPDATE users SET role = ${role} WHERE email = ${email.trim().toLowerCase()}`);
  if (!result.rowCount) {
    console.error(`没有找到用户：${email}`);
    process.exitCode = 1;
  } else {
    console.log(`已将 ${email} 设置为 ${role}`);
  }
} finally {
  await db.$client.end();
}
