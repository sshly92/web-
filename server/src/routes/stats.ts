import type { FastifyInstance } from 'fastify';
import { nextDailyReset, today } from '../db.ts';
import { DIMENSIONS } from '../domain.ts';

export async function statsRoutes(app: FastifyInstance) {
  app.get('/stats', { preHandler: app.authenticate }, async (request) => {
    const reports = await app.repo.completedReports(request.currentUser.id);
    const scores = reports.map((r) => r.totalScore);
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    const at = new Date();
    const [limit, used] = await Promise.all([app.repo.aiDailyQuota(), app.repo.aiCallsOn(request.currentUser.id, today(at))]);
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
    };
  });
}
