import { describe, expect, it } from 'vitest';
import { cannotBeGuessed } from './questions.js';

describe('cannotBeGuessed', () => {
  it('fails for a shortcut that finds the answer', () => {
    expect(() => cannotBeGuessed('number-grid', 1, { first: (option, options) => -options.indexOf(option), nothing: () => 0 }, 0.05)).toThrow(/number-grid level 1/);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY])('refuses the score %s, which would never count as a hit', score => {
    expect(() => cannotBeGuessed('number-grid', 1, { broken: () => score }, 1)).toThrow(/number-grid level 1: broken gave/);
  });

  it('refuses to pass without a shortcut to try', () => {
    expect(() => cannotBeGuessed('number-grid', 1, {}, 1)).toThrow(/no shortcuts/i);
  });
});
