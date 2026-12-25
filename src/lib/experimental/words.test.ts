import { describe, expect, it } from 'vitest';
import type { Premise, RelationalAnswer } from '#lib/server/experimental/relational.js';
import { sayAnswer, sayPremise, saySquare, sayStream, sayWhy } from './words.js';

const premise = (relation: Premise['relation']): Premise => ({ left: 'DAX', relation, right: 'KIV' });
const why = (options: readonly RelationalAnswer[], answer: number, ...relations: Premise['relation'][]) => sayWhy({ premises: relations.map(premise), asked: ['DAX', 'ZOR'], options, answer });

describe('the words of the relational questions', () => {
  it.each([
    ['same', 'DAX is the same as KIV'],
    ['opposite', 'DAX is the opposite of KIV'],
    ['more', 'DAX is more than KIV'],
    ['less', 'DAX is less than KIV']
  ] as const)('say %s', (relation, said) => {
    expect(sayPremise(premise(relation))).toBe(said);
    expect(sayAnswer(['DAX', 'KIV'], relation)).toBe(said);
  });

  it('say when the statements don’t tell', () => {
    expect(sayAnswer(['DAX', 'KIV'], 'unknown')).toBe('The statements don’t tell');
  });

  it('explain opposites by counting them', () => {
    const kind = ['same', 'opposite', 'unknown'] as const;
    expect(why(kind, 0, 'same', 'same')).toBe('Every statement between DAX and ZOR says “the same”, so they are the same.');
    expect(why(kind, 0, 'opposite', 'same', 'opposite')).toBe('There are 2 opposites between DAX and ZOR. An even number cancels out, so they are the same.');
    expect(why(kind, 1, 'opposite', 'same')).toBe('There is 1 opposite between DAX and ZOR. An odd number makes them opposites.');
    expect(why(kind, 1, 'opposite', 'opposite', 'opposite')).toBe('There are 3 opposites between DAX and ZOR. An odd number makes them opposites.');
    expect(why(kind, 2, 'opposite', 'same')).toBe('No chain of statements leads from DAX to ZOR.');
  });

  it('explain more and less by the direction of the steps', () => {
    const kind = ['more', 'less', 'unknown'] as const;
    expect(why(kind, 0, 'more', 'less')).toBe('Every step from DAX to ZOR goes down, so DAX is more than ZOR.');
    expect(why(kind, 1, 'more', 'less')).toBe('Every step from DAX to ZOR goes up, so DAX is less than ZOR.');
    expect(why(kind, 2, 'more', 'less')).toBe('Some steps from DAX to ZOR go up and some go down, so either one could be more.');
  });
});

describe('the words of a round', () => {
  it.each([
    [0, 'Row 1, column 1: K'],
    [5, 'Row 2, column 3: K'],
    [7, 'Row 3, column 2: K']
  ])('say where the square in cell %d is', (cell, said) => {
    expect(saySquare(cell, 'K')).toBe(said);
  });

  it.each([
    [{ matches: 6, missed: 0, extra: 0 }, 'All 6 matches found, no wrong presses'],
    [{ matches: 6, missed: 2, extra: 1 }, '4 of 6 matches found, 1 wrong press'],
    [{ matches: 6, missed: 6, extra: 3 }, '0 of 6 matches found, 3 wrong presses']
  ])('say how a stream went: %o', (stream, said) => {
    expect(sayStream(stream)).toBe(said);
  });
});
