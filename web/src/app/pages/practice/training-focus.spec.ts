import { lowestScore, trainingOptions } from './training-focus';

it('selects the first tied lowest score and keeps all five checklists distinct', () => {
  const scores = [85, 70, 70, 83, 90];
  const options = trainingOptions(['depth', 'clarity', 'structure', 'evidence', 'adaptability'].map(
    (key, index) => ({ key, label: key, comment: '', score: scores[index] }),
  ));
  expect(lowestScore(options)?.key).toBe('clarity');
  expect(lowestScore([])).toBeNull();
  expect(options).toHaveLength(5);
  expect(new Set(options.flatMap(o => o.checks)).size).toBe(15);
});
