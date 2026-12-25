import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { createRandom, redrawUntil } from './random.js';

const key = fc.string();

describe('createRandom', () => {
  it('draws from the SHA-256 of the key and a block number, so any version of the app repeats a stored seed', () => {
    // printf 'grid:0' | sha256sum and printf 'grid:1' | sha256sum, read as 32-bit words and scaled to 0-999.
    const random = createRandom('grid');
    expect(Array.from({ length: 10 }, () => random.int(0, 999))).toEqual([491, 329, 51, 893, 818, 721, 810, 698, 335, 198]);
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

  it('refuses an empty range or list instead of returning nothing', () => {
    expect(() => createRandom('a').int(3, 2)).toThrow(RangeError);
    expect(() => createRandom('a').pick([])).toThrow(new RangeError('Nothing to pick from for a'));
    for (const [min, max] of [[Number.NaN, 3], [0, Number.NaN], [0.5, 3], [0, 2.5]]) expect(() => createRandom('a').int(min!, max!)).toThrow(RangeError);
  });

  it('shuffles into every order without losing an item or changing the list it was given', () => {
    const random = createRandom('orders');
    const items = [1, 2, 3];
    const orders = new Set(Array.from({ length: 300 }, () => random.shuffle(items).join('')));
    expect([...orders].sort()).toEqual(['123', '132', '213', '231', '312', '321']);
    expect(items).toEqual([1, 2, 3]);
  });
});

describe('redrawUntil', () => {
  it('returns the first draw that is accepted', () => {
    let draws = 0;
    expect(redrawUntil(createRandom('grid:1:1'), 'a grid', () => (++draws === 3 ? draws : null))).toBe(3);
  });

  it('stops with an error naming the type, level and seed when nothing is ever accepted', () => {
    let draws = 0;
    expect(() => redrawUntil(createRandom('grid:4:17'), 'a shape', () => (draws++, null))).toThrow(/a shape for grid:4:17/);
    expect(draws).toBe(10_000);
  });
});
