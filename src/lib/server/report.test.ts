import { expect, it } from 'vitest';
import type { Comparison } from './experimental/comparison.js';
import type { Match } from './outside-tests/match.js';
import { sayReport } from './report.js';

const lead = { points: 4.26, low: 1.04, high: 7.48 };
const none: Match = { level: { people: 3, finding: null }, gain: { people: 0, finding: null } };

it('tells how many people are missing while there are too few', () => {
  expect(sayReport({ finishers: 12, looks: [], nextLook: 300 }, none).split('\n')).toEqual([
    'Experimental exercises',
    '12 users who trained have come to the end of 12 weeks. The next comparison comes at 300.',
    '',
    'Outside IQ tests',
    'Level at the first check: 3 of the 100 people needed.',
    'Average gain after 12 weeks or more: 0 of the 100 people needed.'
  ]);
});

it('gives each result with its range', () => {
  const comparison: Comparison = {
    finishers: 1000,
    looks: [
      { users: 300, lead: { points: -0.04, low: -3, high: 2.92 }, better: null },
      { users: 1000, lead, better: 'n-back' }
    ],
    nextLook: null
  };
  const match: Match = {
    level: { people: 140, finding: { base: 80.04, perPoint: 0.756, correlation: 0.702, within: 14.96 } },
    gain: { people: 101, finding: { appPoints: 9.96, outside: { points: 3.14, low: 1.06, high: 5.22 } } }
  };
  expect(sayReport(comparison, match).split('\n')).toEqual([
    'Experimental exercises',
    '1000 users who trained have come to the end of 12 weeks.',
    'First 300 users: No clear difference. N-back minus relational reasoning, six weeks of each: 0.0 points, range -3.0 to 2.9.',
    'First 1000 users: N-back adds more to the score. N-back minus relational reasoning, six weeks of each: 4.3 points, range 1.0 to 7.5.',
    '',
    'Outside IQ tests',
    'Level at the first check: outside score = 80.0 + 0.76 x level in points. Correlation 0.70. 95 of 100 people are within 15.0 IQ points of it. (140 people)',
    'Average gain after 12 weeks or more: 10.0 points in the app went with 3.1 IQ points outside, range 1.1 to 5.2. Taking an IQ test twice raises its score too. (101 people)'
  ]);
  expect(sayReport({ ...comparison, looks: [{ users: 300, lead, better: 'relational' }] }, match)).toContain('First 300 users: Relational reasoning adds more to the score.');
});
