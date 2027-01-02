import * as fc from 'fast-check';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { MAX_RELATIONAL_LEVEL, type Premise, type Relation, type RelationalQuestion, relationalQuestion } from '#lib/server/experimental/relational.js';
import { sayAnswer, sayPremise, saySquare, sayStream, sayWhy } from './words.js';

const log = pino({ level: 'silent' });
const RELATIONS: Relation[] = ['same', 'opposite', 'more', 'less'];
const anyWord = fc.stringMatching(/^[BDFGKLMNPRTVZ][AEIOU][BDFGKLMNPRTVZ]$/);
const anyPair = fc.uniqueArray(anyWord, { minLength: 2, maxLength: 2 }) as fc.Arbitrary<[string, string]>;
const anyQuestion = fc.tuple(fc.integer({ min: 1, max: MAX_RELATIONAL_LEVEL }), fc.nat()).map(([level, seed]) => relationalQuestion(log, level, seed));
const oppositesIn = ({ premises }: RelationalQuestion) => premises.filter(({ relation }) => relation === 'opposite').length;

describe('the words of the relational questions', () => {
  it('say each relation in its own way, from the first word to the second, and the same in an answer', async () => {
    await fc.assert(
      fc.property(anyPair, ([left, right]) => {
        const said = RELATIONS.map(relation => sayPremise({ left, relation, right }));
        expect(new Set(said).size).toBe(RELATIONS.length);
        RELATIONS.forEach((relation, i) => {
          expect(said[i]!.startsWith(`${left} is `) && said[i]!.endsWith(` ${right}`)).toBe(true);
          expect(said[i]).toContain(relation);
          expect(sayAnswer([left, right], relation)).toBe(said[i]);
        });
        expect(said).not.toContain(sayAnswer([left, right], 'unknown'));
      })
    );
  });

  it('explain the right answer by what leads from one word asked about to the other', async () => {
    await fc.assert(
      fc.property(anyQuestion, question => {
        const { asked: [first, last], options, answer } = question;
        const right = options[answer]!;
        const why = sayWhy(question);
        expect(why).toContain(first);
        expect(why).toContain(last);
        if (right === 'more' || right === 'less') expect(why).toContain(`${first} is ${right} than ${last}.`);
        else if (right === 'unknown') expect(why.startsWith(options.includes('more') ? 'Some steps' : 'No chain')).toBe(true);
        else {
          const count = oppositesIn(question);
          expect(Number(/(\d+) opposite/.exec(why)?.[1] ?? 0)).toBe(count);
          expect(why.endsWith(right === 'same' ? 'they are the same.' : 'makes them opposites.')).toBe(true);
          expect(count % 2).toBe(right === 'same' ? 0 : 1);
          expect(/\b1 opposite\b/.test(why)).toBe(count === 1);
        }
      }),
      { numRuns: 500 }
    );
  });
});

describe('the words of a round', () => {
  it('say where a square is in the grid of three by three, and its letter', async () => {
    await fc.assert(
      fc.property(fc.nat(8), fc.constantFrom(...'BCDFGHJKLMNPQRSTVWXZ'), (cell, letter) => {
        const [, row, column, said] = /^Row (\d), column (\d): (\w)$/.exec(saySquare(cell, letter))!;
        expect([(Number(row) - 1) * 3 + Number(column) - 1, said]).toEqual([cell, letter]);
      })
    );
  });

  it('say how many matches were found and how many presses were wrong', async () => {
    const stream = fc.integer({ min: 1, max: 30 }).chain(matches => fc.record({ matches: fc.constant(matches), missed: fc.nat(matches), extra: fc.nat(30) }));
    await fc.assert(
      fc.property(stream, ({ matches, missed, extra }) => {
        const [, all, found, of, wrong, presses] = /^(?:All (\d+)|(\d+) of (\d+)) matches found, (no|\d+) wrong (press|presses)$/.exec(sayStream({ matches, missed, extra }))!;
        expect([Number(all ?? found), Number(all ?? of), all !== undefined]).toEqual([matches - missed, matches, missed === 0]);
        expect([wrong, presses]).toEqual([extra === 0 ? 'no' : String(extra), extra === 1 ? 'press' : 'presses']);
      })
    );
  });
});
