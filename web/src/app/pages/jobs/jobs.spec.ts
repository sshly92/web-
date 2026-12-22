import { GUIDE_CONTENT } from '../guide/guide-content';
import { JOB_GUIDES } from './job-guides';
import { findJob, interviewUrl, jobForPosition, JOBS } from './jobs-catalog';

describe('岗位专项', () => {
  it('keeps stable unique progress keys across all guide and job questions', () => {
    const existing = Object.values(GUIDE_CONTENT).flatMap(guide => guide.questions);
    const ids = new Set(existing.map(q => q.id));
    const samples = new Set<string>();
    for (const job of JOBS) {
      const guide = JOB_GUIDES[job.id];
      expect(guide.questions).toHaveLength(4);
      for (const q of guide.questions) {
        expect(ids.has(q.id)).toBe(false);
        ids.add(q.id);
        expect([q.topic, q.prompt, q.followUp, q.sample, q.focus, ...q.checks].every(s => s.trim())).toBe(true);
        expect(new Set(q.checks).size).toBe(3);
        samples.add(q.sample);
      }
    }
    expect(samples.size).toBe(24);
  });

  it('only suggests a single matching job and handles invalid job IDs', () => {
    expect(jobForPosition('高级 Front-End 工程师')?.id).toBe('frontend');
    expect(jobForPosition('Java开发实习生')?.id).toBe('backend');
    expect(jobForPosition('测试开发工程师')?.id).toBe('testing');
    expect(jobForPosition('前端测试工程师')).toBeUndefined();
    expect(jobForPosition('架构师')).toBeUndefined();
    expect(jobForPosition(null)).toBeUndefined();
    expect(findJob('constructor')).toBeUndefined();
  });

  it('passes the correct position and scene through the account redirect for every job', () => {
    for (const job of JOBS) {
      const link = new URL(interviewUrl(job), 'https://example.com');
      expect(link.pathname).toBe('/app/new');
      expect(link.searchParams.get('position')).toBe(job.position);
      expect(link.searchParams.get('scene')).toBe(job.scene);
      expect(jobForPosition(job.position)).toBe(job);
    }
  });
});
