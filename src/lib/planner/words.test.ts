import { expect, it } from 'vitest';
import { sayDone, sayReview } from './words.js';

it('explains each review of the plan in one sentence', () => {
  expect(sayReview({ week: 4, to: 'numbers', minutes: 4.5 })).toBe('You gained clearly more in numbers than in the other areas, so 4.5 more minutes a day go to numbers.');
  expect(sayReview({ week: 8, to: null, minutes: 0 })).toBe('No area gained clearly more than the others, so the time for each stays the same.');
});

it('says how much of a part is done', () => {
  expect(sayDone({ done: 0, minutes: 15 })).toBe('0 of 15 minutes done');
  expect(sayDone({ done: 14, minutes: 15 })).toBe('14 of 15 minutes done');
  expect(sayDone({ done: 15, minutes: 15 })).toBe('Done');
});
