import { createHash } from 'node:crypto';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { notWholeFrom } from '../testing/arbitraries.js';
import { createRandom, redrawUntil } from './random.js';

const key = fc.string();

/** Every order of the items. */
const orders = <T>(items: T[]): T[][] => (items.length === 0 ? [[]] : items.flatMap((item, i) => orders(items.toSpliced(i, 1)).map(rest => [item, ...rest])));

describe('createRandom', () => {
  // Stored questions are redrawn from their seed, so no version of the app may draw otherwise.
  it('draws the 32-bit words of the SHA-256 of the key and a block number, scaled to the range', async () => {
    const range = fc.tuple(fc.integer({ min: -1000, max: 1000 }), fc.integer({ min: 0, max: 100_000 }));
    await fc.assert(
      fc.property(key, fc.array(range, { minLength: 1, maxLength: 30 }), (name, ranges) => {
        const blocks = [0, 1, 2, 3].map(block => createHash('sha256').update(`${name}:${block}`).digest('hex'));
        const words = blocks.join('').match(/.{8}/g)!.map(word => Number.parseInt(word, 16));
        const random = createRandom(name);
        expect(ranges.map(([min, span]) => random.int(min, min + span))).toEqual(ranges.map(([min, span], i) => min + Math.floor((words[i]! * (span + 1)) / 2 ** 32)));
      })
    );
  });

  it('keeps every whole number inside the range and reaches both ends', async () => {
    await fc.assert(
      fc.property(key, fc.integer({ min: -50, max: 50 }), fc.integer({ min: 0, max: 5 }), (name, min, span) => {
        const random = createRandom(name);
        const seen = new Set(Array.from({ length: 200 }, () => random.int(min, min + span)));
        expect([...seen].sort((a, b) => a - b)).toEqual(Array.from({ length: span + 1 }, (_, i) => min + i));
      })
    );
  });

  it('refuses an empty range or list instead of returning nothing', async () => {
    const whole = fc.integer({ min: -100, max: 100 });
    const broken = fc.double().filter(value => !Number.isInteger(value));
    const badRange = fc.oneof(fc.tuple(whole, fc.integer({ min: 1, max: 100 })).map(([max, over]) => [max + over, max]), fc.tuple(broken, whole), fc.tuple(whole, broken));
    await fc.assert(
      fc.property(key, badRange, (name, [min, max]) => {
        expect(() => createRandom(name).int(min!, max!)).toThrow(RangeError);
        expect(() => createRandom(name).pick([])).toThrow(RangeError);
      })
    );
  });

  it('picks from the list, and shuffles it into every order without changing the list it was given', async () => {
    await fc.assert(
      fc.property(key, fc.uniqueArray(fc.integer(), { minLength: 1, maxLength: 3 }), (name, items) => {
        const random = createRandom(name);
        const given = [...items];
        const seen = new Set(Array.from({ length: 200 }, () => random.shuffle(items).join()));
        const picked = new Set(Array.from({ length: 200 }, () => random.pick(items)));
        expect([...seen].sort()).toEqual(orders(given).map(order => order.join()).sort());
        expect(picked).toEqual(new Set(given));
        expect(items).toEqual(given);
      })
    );
  });
});

describe('redrawUntil', () => {
  it('returns the first draw that is accepted, and gives up with an error naming the question when none is', async () => {
    const accepted = fc.oneof(fc.integer({ min: 1, max: 10_000 }), notWholeFrom(1, 10_000).map(() => Number.POSITIVE_INFINITY));
    await fc.assert(
      fc.property(key, key, accepted, (name, what, at) => {
        let draws = 0;
        const draw = () => redrawUntil(createRandom(name), what, () => (++draws === at ? draws : null));
        if (at <= 10_000) expect(draw()).toBe(at);
        else expect(draw).toThrow(`Could not draw ${what} for ${name} in 10000 tries`);
      }),
      { numRuns: 30 }
    );
  });
});
