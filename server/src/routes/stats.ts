import type { FastifyInstance } from 'fastify';
import { DIMENSIONS } from '../domain.ts';

export async function statsRoutes(app: FastifyInstance) {
  app.get('/stats', { preHandler: app.authenticate }, async (request) => {
    const reports = app.repo.completedReports(request.user.sub);
    const scores = reports.map((r) => r.totalScore);
    const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
    return {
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
