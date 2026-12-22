import type { FastifyInstance } from 'fastify';
import { nextDailyReset, today } from '../db.ts';
import { DIMENSIONS, type Difficulty, type Scene } from '../domain.ts';
import { statsQuery } from '../schemas.ts';

export async function statsRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { scene?: Scene; difficulty?: Difficulty; position?: string } }>(
    '/stats',
    { preHandler: app.authenticate, schema: { querystring: statsQuery } },
    async (request) => {
      const { scene, difficulty, position } = request.query;
      const reports = await app.repo.completedReports(request.currentUser.id, { scene, difficulty, position });
      const scores = reports.map((r) => r.totalScore);
      const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
      const at = new Date();
      const [limit, used] = await Promise.all([app.repo.aiDailyQuota(), app.repo.aiCallsOn(request.currentUser.id, today(at))]);

      let comparison = null;
      if (reports.length >= 2) {
        const previous = reports[reports.length - 2];
        const latest = reports[reports.length - 1];
        comparison = {
          previous: {
            sessionId: previous.sessionId,
            date: previous.createdAt,
            totalScore: previous.totalScore,
            position: previous.position,
            scene: previous.scene,
            difficulty: previous.difficulty,
          },
          latest: {
            sessionId: latest.sessionId,
            date: latest.createdAt,
            totalScore: latest.totalScore,
            position: latest.position,
            scene: latest.scene,
            difficulty: latest.difficulty,
          },
          totalDelta: latest.totalScore - previous.totalScore,
          dimensions: DIMENSIONS.map((d) => {
            const prevScore = previous.dimensions.find((x) => x.key === d.key)?.score ?? 0;
            const latestScore = latest.dimensions.find((x) => x.key === d.key)?.score ?? 0;
            return {
              key: d.key,
              label: d.label,
              previous: prevScore,
              latest: latestScore,
              delta: latestScore - prevScore,
            };
          }),
        };
      }

      return {
        aiQuota: { limit, used, remaining: Math.max(0, limit - used), resetsAt: nextDailyReset(at).toISOString() },
        completed: reports.length,
        averageScore: avg(scores),
        bestScore: scores.length ? Math.max(...scores) : null,
        trend: reports.slice(-12).map((r) => ({ sessionId: r.sessionId, date: r.createdAt, score: r.totalScore, position: r.position })),
        dimensions: DIMENSIONS.map((d) => ({
          key: d.key,
          label: d.label,
          average: avg(reports.map((r) => r.dimensions.find((x) => x.key === d.key)?.score ?? 0)),
        })),
        comparison,
      };
    },
  );
}
