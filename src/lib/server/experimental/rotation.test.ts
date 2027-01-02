import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { notWholeFrom } from '../testing/arbitraries.js';
import { captureLogs } from '../testing/log-capture.js';
import { EXERCISES, exerciseOn } from './rotation.js';

const { logger, lines } = captureLogs();

const turnOn = (msSinceFirstCheck: number, place: number) => exerciseOn(logger, msSinceFirstCheck, place);
const BLOCK = 14 * 24 * 3_600_000;
const anyBlock = fc.nat(500);
const anyPlace = fc.integer({ min: 1, max: 1_000_000 });

describe('the exercise of a day', () => {
  it('stays for two weeks from the first check on, and then gives way to the other one', async () => {
    await fc.assert(
      fc.property(anyBlock, fc.nat(BLOCK - 1), anyPlace, (block, into, place) => {
        const now = turnOn(block * BLOCK + into, place);
        expect(EXERCISES).toContain(now);
        expect(turnOn(block * BLOCK, place)).toBe(now);
        expect(turnOn((block + 1) * BLOCK - 1, place)).toBe(now);
        expect(turnOn((block + 1) * BLOCK + into, place)).not.toBe(now);
        expect(turnOn((block + 2) * BLOCK + into, place)).toBe(now);
      })
    );
  });

  it('is the other one for every second user, and n-back first for those with an odd place', async () => {
    await fc.assert(
      fc.property(fc.nat(500 * BLOCK), anyPlace, (at, place) => {
        expect(turnOn(at, place + 1)).not.toBe(turnOn(at, place));
        expect(turnOn(at % BLOCK, place)).toBe(place % 2 === 1 ? 'n-back' : 'relational');
      })
    );
  });

  it('fails loudly before the first check, or for a place that nobody has', async () => {
    const before = fc.oneof(fc.integer({ max: -1 }), fc.constant(Number.NaN));
    const nowhere = notWholeFrom(1, Number.MAX_SAFE_INTEGER - 1000).filter(place => !Number.isInteger(place) || place < 1);
    await fc.assert(
      fc.property(fc.oneof(fc.tuple(before, anyPlace), fc.tuple(fc.nat(BLOCK), nowhere)), ([at, place]) => {
        expect(() => turnOn(at, place)).toThrow(RangeError);
        // As the log writes it: a number that JSON has no word for becomes null.
        expect(lines().at(-1)).toMatchObject(JSON.parse(JSON.stringify({ level: 50, place, msg: 'Exercise could not be chosen' })));
      })
    );
  });
});
