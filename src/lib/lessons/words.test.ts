import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { expect, it } from 'vitest';
import { LESSON_NAMES, LESSONS } from '#lib/server/lessons/lessons.js';
import { practiceQuestion } from '#lib/server/testing/questions.js';
import { sayLesson } from './words.js';

/** The words work through one question each. When a generator gives another question for the same seed, they are wrong and have to be rewritten. */
it('work through the questions they were written for', () => {
  const digests = LESSON_NAMES.map(name => {
    const { type, level, seed } = LESSONS[name].example;
    const { prompt, options, answer } = practiceQuestion(type, level, seed);
    return `${name} ${createHash('sha256').update(JSON.stringify([prompt, options, answer])).digest('hex').slice(0, 12)}`;
  });
  expect(digests).toEqual([
    'one-feature f2a600216e83',
    'feature-step 105145f46e78',
    'each-once f72c96c22c99',
    'add-marks 4b923fa17d6b',
    'compare-marks 2a61085881fe',
    'same-step fe7873c7603b',
    'growing-step e681df4f74f7',
    'two-series 278220cfd228',
    'from-before 223555aa309c',
    'combine-line fdbf173ec22d',
    'points-line e29935054832',
    'points-total 140725352bb9',
    'mirror-image 3e70e666ab66',
    'count-arms b304b3bd08ad',
    'straight-fold 98b298117f0c',
    'corner-fold f9fd7be0d042',
    'chain daacadd49fd5',
    'no 058370060744',
    'in-between e611a67dc9c3',
    'some 495ef265cbbe',
    'next-to 7759bb6f0469',
    'some-not d01354f698a1',
    'if-then 81e5d4d79e49',
    'either-or ef0514d29080',
    'word-groups 9c4893ab3b39'
  ]);
});

it('say how far a lesson is: how much of the round is done, or else how the last one went', async () => {
  const progress = fc.record({ inRound: fc.nat(30), timesDone: fc.nat(30), lastRight: fc.nat(30) });
  await fc.assert(
    fc.property(progress, fc.integer({ min: 1, max: 30 }), (done, total) => {
      const said = sayLesson(done, total);
      const numbers = (said.match(/\d+/g) ?? []).map(Number);
      expect(numbers).toEqual(done.inRound > 0 ? [done.inRound, total] : done.timesDone > 0 ? [done.lastRight, total] : []);
      expect([/questions done$/.test(said), said.startsWith('Finished')]).toEqual([done.inRound > 0, done.inRound === 0 && done.timesDone > 0]);
    })
  );
});
