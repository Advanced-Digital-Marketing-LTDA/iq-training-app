import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { missedRules } from '#lib/server/practice/missed-rules.js';
import { CHECK_TYPES, PRACTICE_TYPES, type Question } from '#lib/server/questions/index.js';
import type { CardRule, Condition, Fold, Trait } from '#lib/server/questions/question.js';
import { draw, forAnyQuestion, practiceQuestion } from '#lib/server/testing/questions.js';
import { sayCardRule } from './check-words.js';
import { sayAttendanceClue, sayClue, sayFigure, sayFold, sayOption, sayPlace, sayPointsClue, sayRule, sayStatement } from './words.js';

const sayOptions = (question: Question) => question.options.map((_, index) => sayOption(question, index));

describe('the words of a question', () => {
  it.each([...PRACTICE_TYPES, ...CHECK_TYPES])('tell the options of a %s question apart', async type => {
    await forAnyQuestion((level, seed) => {
      const said = sayOptions(draw(type, level, seed));
      expect(new Set(said).size).toBe(said.length);
    });
  }, 30_000);

  it.each(PRACTICE_TYPES)('explain every rule a wrong answer to a %s question can miss, each in its own way', async type => {
    await forAnyQuestion((level, seed) => {
      const question = practiceQuestion(type, level, seed);
      question.options.forEach((_, choice) => {
        const said = missedRules(question, choice).map(use => sayRule(type, use));
        expect(new Set(said).size).toBe(said.length);
      });
    });
  }, 30_000);

  it('tell the figures of a grid apart when any one feature differs', async () => {
    const features = { shape: fc.nat(4), count: fc.integer({ min: 1, max: 9 }), shade: fc.nat(4), angle: fc.nat(7), marks: fc.nat(63) };
    const changes = fc.constantFrom(...(Object.keys(features) as (keyof typeof features)[])).chain(name => fc.tuple(fc.constant(name), features[name]));
    await fc.assert(
      fc.property(fc.record(features), changes, (figure, [name, value]) => {
        expect(sayFigure({ ...figure, [name]: value }) === sayFigure(figure)).toBe(value === figure[name]);
      }),
      { numRuns: 500 }
    );
  });

  it('refuse a rule that has none', async () => {
    const unknown = fc.stringMatching(/^x-[a-z-]{0,12}$/);
    await fc.assert(
      fc.property(fc.constantFrom(...PRACTICE_TYPES), unknown, fc.option(fc.constantFrom('shape' as const, 'shade' as const), { nil: undefined }), (type, rule, attribute) => {
        expect(() => sayRule(type, { rule, attribute })).toThrow(`No words for the ${type} rule "${rule}"`);
      })
    );
    // A rule of a grid is about one feature, and has no words without it.
    expect(() => sayRule('grid-puzzle', { rule: 'shared' })).toThrow('No words for the grid-puzzle rule "shared"');
  });
});

describe('squares and holes in words', () => {
  it('are at the row counted from the top and the column counted from the left', async () => {
    const readBack = (said: string) => [...said.matchAll(/row (\d+) column (\d+)/g)].map(([, row, column]) => ({ x: Number(column) - 1, y: Number(row) - 1 }));
    await forAnyQuestion((level, seed) => {
      const folding = practiceQuestion('paper-folding', level, seed);
      expect(sayOptions(folding).map(readBack)).toEqual(folding.options);
      const rotation = draw('mental-rotation', level, seed);
      expect(sayOptions(rotation).map(readBack)).toEqual(rotation.options.map(({ cells }) => cells));
    });
  }, 30_000);
});

describe('a syllogism in words', () => {
  it('says each form the right way round', async () => {
    const group = fc.stringMatching(/^[a-z]{2,10}s$/);
    await fc.assert(
      fc.property(fc.constantFrom('all' as const, 'no' as const, 'some' as const, 'some-not' as const), group, group, (form, subject, object) => {
        const [, quantifier, first, not, second] = /^(All|No|Some) (\w+) are (not )?(\w+)$/.exec(sayStatement({ form, subject, object }))!;
        expect([`${quantifier!.toLowerCase()}${not ? '-not' : ''}`, first, second]).toEqual([form, subject, object]);
      })
    );
  });
});

/** Reads a clue sentence back and checks it against who stands where. */
function holds(sentence: string, line: readonly string[]): boolean {
  const at = (name: string) => line.indexOf(name) + 1;
  const [, name, rest] = /^(\w+) is (.*)\.$/.exec(sentence)!;
  const left = /^somewhere to the left of (\w+)$/.exec(rest!);
  if (left) return at(name!) < at(left[1]!);
  const beside = /^right next to (\w+)$/.exec(rest!);
  if (beside) return Math.abs(at(name!) - at(beside[1]!)) === 1;
  const between = /^somewhere between (\w+) and (\w+)$/.exec(rest!);
  if (between) return (at(name!) - at(between[1]!)) * (at(name!) - at(between[2]!)) < 0;
  return at(name!) !== Number(/^not at place (\d+)$/.exec(rest!)![1]);
}

const arrangements = (names: readonly string[]): string[][] => (names.length === 0 ? [[]] : names.flatMap((name, i) => arrangements(names.toSpliced(i, 1)).map(rest => [name, ...rest])));

describe('ordering clues in words', () => {
  it('lead a careful reader to the right answer', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('ordering', level, seed);
      const clues = prompt.clues.map(sayClue);
      const fitting = arrangements(prompt.names).filter(line => clues.every(clue => holds(clue, line)));
      expect(new Set(fitting.map(line => line[prompt.place - 1]))).toEqual(new Set([options[answer]]));
    });
  }, 60_000);
});

/** Reads "Ana is not coming" back as a test for who comes. */
function reads(said: string): (coming: ReadonlySet<string>) => boolean {
  const [, name, not] = /^(\w+) is (not )?coming$/.exec(said)!;
  return coming => coming.has(name!) === (not === undefined);
}

describe('clues about who is coming in words', () => {
  it('lead a careful reader to the right answer', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('deduction', level, seed);
      const said = question.prompt.clues.map(sayAttendanceClue);
      const tests = said.map(sentence => {
        const [, one, two] = /^If (.*), then (.*)\.$/.exec(sentence) ?? /^(.*), or (.*), or both\.$/.exec(sentence) ?? /^It can’t be that (.*) and (.*)\.$/.exec(sentence) ?? /^(.*)\.$/.exec(sentence)!;
        const first = reads(one!);
        if (two === undefined) return first;
        const second = reads(two);
        if (sentence.startsWith('If')) return (coming: ReadonlySet<string>) => !first(coming) || second(coming);
        if (sentence.startsWith('It')) return (coming: ReadonlySet<string>) => !first(coming) || !second(coming);
        return (coming: ReadonlySet<string>) => first(coming) || second(coming);
      });
      const people = [...new Set(said.join(' ').match(/\w+(?= is )/g))];
      const guests = Array.from({ length: 2 ** people.length }, (_, bits) => new Set(people.filter((_, i) => (bits >> i) & 1))).filter(coming => tests.every(test => test(coming)));
      const isSure = sayOptions(question).map(option => guests.every(reads(option)));
      expect(isSure).toEqual(question.options.map((_, index) => index === question.answer));
    });
  }, 60_000);
});

const anyName = fc.stringMatching(/^[A-Z][a-z]{1,8}$/);
const anyNumber = fc.oneof(fc.constant(1), fc.integer({ min: 2, max: 200 }));

describe('clues about points in words', () => {
  it('say who has more, and by how much', async () => {
    const plural = (count: number) => (count === 1 ? 'point' : 'points');
    await fc.assert(
      fc.property(anyName, anyName, anyNumber, fc.integer({ min: 2, max: 9 }), (name, other, count, times) => {
        for (const kind of ['more', 'fewer'] as const) {
          const [, ...said] = /^(\w+) has (\d+) (more|fewer) (points?) than (\w+)\.$/.exec(sayPointsClue({ kind, name, other, by: count }))!;
          expect(said).toEqual([name, String(count), kind, plural(count), other]);
        }
        const [, who, how, whom] = /^(\w+) has (twice|\d+ times) as many points as (\w+)\.$/.exec(sayPointsClue({ kind: 'times', name, other, times }))!;
        expect([who, how, whom]).toEqual([name, times === 2 ? 'twice' : `${times} times`, other]);
        expect(/^(\w+) and (\w+) have (\d+) points together\.$/.exec(sayPointsClue({ kind: 'total', names: [name, other], total: count + times }))!.slice(1)).toEqual([name, other, String(count + times)]);
        expect(/^(\w+) has (\d+) (points?)\.$/.exec(sayPointsClue({ kind: 'known', name, points: count }))!.slice(1)).toEqual([name, String(count), plural(count)]);
      })
    );
  });
});

describe('the place in a comparison in words', () => {
  it('asks for the one that is meant', async () => {
    await fc.assert(
      fc.property(fc.constantFrom('most' as const, 'second-most' as const, 'fewest' as const), place => {
        expect(/^Who has the (.*) points\?$/.exec(sayPlace(place))![1]!.replace(' ', '-')).toBe(place);
      })
    );
  });
});

describe('a fold in words', () => {
  it('names the part of the sheet that goes over, wherever the fold is', async () => {
    // The corner or side of a sheet where each value is highest or lowest, with y growing downwards.
    const spots: Record<string, [number, number]> = { 'right side': [1, 0], 'left side': [-1, 0], bottom: [0, 1], top: [0, -1], 'bottom right corner': [1, 1], 'top left corner': [-1, -1], 'top right corner': [1, -1], 'bottom left corner': [-1, 1] };
    const value: Record<Fold['line'], (x: number, y: number) => number> = { x: x => x, y: (_, y) => y, 'x+y': (x, y) => x + y, 'x-y': (x, y) => x - y };
    await fc.assert(
      fc.property(fc.constantFrom<Fold['line']>('x', 'y', 'x+y', 'x-y'), fc.constantFrom<Fold['over']>('more', 'less'), fc.integer({ min: -12, max: 24 }), (line, over, at) => {
        const [x, y] = spots[/^Fold the (.*) over$/.exec(sayFold({ line, at, over }))![1]!]!;
        expect(Math.sign(value[line](x, y))).toBe(over === 'more' ? 1 : -1);
        // A corner fold is named by a corner, and a straight one by a side.
        expect(Math.abs(x) + Math.abs(y)).toBe(line.length === 1 ? 1 : 2);
      })
    );
  });
});

describe('a rule about cards in words', () => {
  const TESTS: Record<string, (face: string) => boolean> = {
    'is a vowel': face => 'AEU'.includes(face),
    'comes before N': face => face < 'N',
    'is even': face => Number(face) % 2 === 0,
    'is more than 50': face => Number(face) > 50
  };
  /** Reads "the letter is a vowel or comes before N (or both)" back as a side and a test for what is on it. */
  function read(said: string) {
    const [, side, rest] = /^the (letter|number) (.*?)(?: \(or both\))?$/i.exec(said)!;
    const meets = (words: string) => (face: string) => {
      const positive = words.replace('is not', 'is').replace('does not come', 'comes');
      return TESTS[positive]!(face) === (positive === words);
    };
    const [join, words] = rest!.includes(' or ') ? ['or', rest!.split(' or ')] as const : ['and', rest!.split(' and ')] as const;
    expect(said.endsWith('(or both)')).toBe(join === 'or');
    return { side, test: (face: string) => (join === 'or' ? words.some(word => meets(word)(face)) : words.every(word => meets(word)(face))) };
  }
  /** The two sides of a card that break the rule: what the first part must be, and the second. */
  const FORMS: [RegExp, boolean, boolean][] = [
    [/^If (.*), then (.*)\.$/, true, false],
    [/^There is no card on which (.*) while (.*)\.$/, true, true],
    [/^(.*) only if (.*)\.$/, true, false],
    [/^(.*) unless (.*)\.$/, false, false]
  ];

  it('leads a careful reader to the cards of the right answer', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('rule-testing', level, seed);
      const said = sayCardRule(question.prompt.rule);
      const [form, ...breaks] = FORMS.find(([pattern]) => pattern.test(said))!;
      const parts = form.exec(said)!.slice(1).map(read);
      const cards = question.prompt.cards.map(String);
      const turn = cards.filter(card => parts.some(({ side, test }, i) => side === (/\d/.test(card) ? 'number' : 'letter') && test(card) === breaks[i]));
      expect(sayOption(question, question.answer).split(', ')).toEqual(turn);
    });
  }, 30_000);

  it('says every rule so that it reads back with the same meaning, and “or both” only when either is enough', async () => {
    const MEANINGS: Record<Trait['trait'], (face: string) => boolean> = { vowel: TESTS['is a vowel']!, early: TESTS['comes before N']!, even: TESTS['is even']!, high: TESTS['is more than 50']! };
    const FACES = { letter: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'], number: Array.from({ length: 99 }, (_, i) => String(i + 1)) };
    const condition = (side: Condition['side']): fc.Arbitrary<Condition> =>
      fc
        .tuple(fc.shuffledSubarray<Trait['trait']>(side === 'letter' ? ['vowel', 'early'] : ['even', 'high'], { minLength: 1 }), fc.array(fc.boolean(), { minLength: 2, maxLength: 2 }), fc.constantFrom<Condition['join']>('and', 'or'))
        .map(([traits, nots, join]) => ({ side, traits: traits.map((trait, i) => ({ trait, not: nots[i]! })), join: traits.length === 1 ? 'and' : join }));
    const anyCondition = fc.constantFrom<Condition['side']>('letter', 'number').chain(condition);
    const rule = fc.record({ form: fc.constantFrom<CardRule['form']>('if-then', 'only-if', 'no-has', 'unless'), first: anyCondition, second: anyCondition });
    await fc.assert(
      fc.property(rule, ({ form, first, second }) => {
        const said = sayCardRule({ form, first, second });
        const [pattern, ...breaks] = FORMS.find(([each]) => each.test(said))!;
        // Which cards break the rule is what its form means.
        expect(breaks).toEqual({ 'if-then': [true, false], 'only-if': [true, false], 'no-has': [true, true], unless: [false, false] }[form]);
        pattern.exec(said)!.slice(1).map(read).forEach(({ side, test }, i) => {
          const meant = [first, second][i]!;
          expect(side).toBe(meant.side);
          for (const face of FACES[meant.side]) {
            const met = meant.traits.map(({ trait, not }) => MEANINGS[trait](face) !== not);
            expect(test(face)).toBe(meant.join === 'or' ? met.some(Boolean) : met.every(Boolean));
          }
        });
      }),
      { numRuns: 500 }
    );
  });
});

describe('the signs of a sum in words', () => {
  it('make it true for the right answer only', async () => {
    const value = (numbers: readonly number[], signs: readonly string[]) => {
      const terms = [numbers[0]!];
      signs.forEach((sign, i) => {
        const number = numbers[i + 1]!;
        if (sign === '×') terms.push(terms.pop()! * number);
        else if (sign === '÷') terms.push(terms.pop()! / number);
        else terms.push(sign === '+' ? number : -number);
      });
      return terms.reduce((sum, term) => sum + term, 0);
    };
    await forAnyQuestion((level, seed) => {
      const question = draw('missing-operator', level, seed);
      const { numbers, result } = question.prompt;
      const isTrue = sayOptions(question).map(said => Math.abs(value(numbers, said.split(/ +/)) - result) < 1e-9);
      expect(isTrue).toEqual(question.options.map((_, index) => index === question.answer));
    });
  });
});
