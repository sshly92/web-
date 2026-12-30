import { inArray, isNull, sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { banks, questions } from '../db-schema.ts';
import { catalog } from './catalog.ts';
import { studyFor } from './study-index.ts';

const levels = ['junior', 'middle', 'senior'] as const;

/** Runs under the existing migration lock. Never attach platform questions to a user's bank. */
export async function seedOfficialBanks(db: NodePgDatabase) {
  const timestamp = new Date().toISOString();
  const bankRows = catalog.map(({ id, scene, name, description }) => ({
    id, scene, name, description, ownerId: null, visibility: 'public' as const,
    reviewStatus: 'approved' as const, createdAt: timestamp, updatedAt: timestamp,
  }));
  const questionRows = catalog.flatMap(({ id: bankId, levels: entries }) => levels.flatMap((difficulty, level) =>
    entries[difficulty].map(([content, ...keyPoints], i) => {
      const slot = `${level + 1}-${String(i + 1).padStart(2, '0')}`;
      return {
        id: `${bankId}-${slot}`, bankId, content, keyPoints, difficulty, createdAt: timestamp,
        study: studyFor(bankId, slot),
      };
    }),
  ));

  await db.transaction(async (tx) => {
    await tx.insert(banks).values(bankRows).onConflictDoUpdate({
      target: banks.id,
      set: { name: sql`excluded.name`, description: sql`excluded.description`, scene: sql`excluded.scene`, updatedAt: timestamp },
      setWhere: sql`banks.owner_id IS NULL AND (banks.name, banks.description, banks.scene)
        IS DISTINCT FROM (excluded.name, excluded.description, excluded.scene)`,
    });
    const owned = await tx.select({ id: banks.id }).from(banks).where(isNull(banks.ownerId));
    const ids = new Set(owned.map(b => b.id));
    if (bankRows.some(b => !ids.has(b.id))) throw new Error('Official bank ID conflicts with an existing user bank');

    await tx.insert(questions).values(questionRows).onConflictDoUpdate({
      target: questions.id,
      set: {
        content: sql`excluded.content`, keyPoints: sql`excluded.key_points`, difficulty: sql`excluded.difficulty`,
        study: sql`excluded.study`,
      },
      setWhere: sql`questions.bank_id = excluded.bank_id AND (questions.content, questions.key_points, questions.difficulty, questions.study)
        IS DISTINCT FROM (excluded.content, excluded.key_points, excluded.difficulty, excluded.study)`,
    });
    const totals = await tx.select({ bankId: questions.bankId, count: sql<number>`count(*)::int` })
      .from(questions).where(inArray(questions.bankId, bankRows.map(b => b.id))).groupBy(questions.bankId);
    if (totals.length !== bankRows.length || totals.some(row => row.count !== 40)) {
      throw new Error('Unexpected official question count, check for conflicting IDs before retrying');
    }
  });
}
