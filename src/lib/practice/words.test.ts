import { describe, expect, it } from 'vitest';
import { missedRules } from '#lib/server/practice/missed-rules.js';
import { CHECK_TYPES, PRACTICE_TYPES, type Question } from '#lib/server/questions/index.js';
import { SHARED_NAMES } from '#lib/server/questions/odd-word-out.js';
import type { Condition, Fold } from '#lib/server/questions/question.js';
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

  it('name every group of words, each in its own way', () => {
    expect(new Set(SHARED_NAMES.map(rule => sayRule('odd-word-out', { rule }))).size).toBe(SHARED_NAMES.length);
  });

  it('tell the figures of a grid apart when any one feature differs', () => {
    const figure = { shape: 1, count: 2, shade: 3, angle: 5, marks: 0b100001 };
    expect(sayFigure(figure)).toBe('2 × L, dark, turned 225 degrees, marks at top and top left');
    expect(sayFigure({ ...figure, marks: 0 })).toBe('2 × L, dark, turned 225 degrees');
  });

  it('refuse a rule that has none', () => {
    expect(() => sayRule('ordering', { rule: 'extra-name' })).toThrow('No words for the ordering rule "extra-name"');
    expect(() => sayRule('grid-puzzle', { rule: 'shared' })).toThrow('No words for the grid-puzzle rule "shared"');
    expect(() => sayRule('grid-puzzle', { rule: 'other', attribute: 'shape' })).toThrow('No words for the grid-puzzle rule "other"');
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
  it('says each form the right way round', () => {
    const say = (form: 'all' | 'no' | 'some' | 'some-not') => sayStatement({ form, subject: 'poets', object: 'pilots' });
    expect([say('all'), say('no'), say('some'), say('some-not')]).toEqual(['All poets are pilots', 'No poets are pilots', 'Some poets are pilots', 'Some poets are not pilots']);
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

describe('clues about points in words', () => {
  it('say who has more, and by how much', () => {
    const pair = { name: 'Ana', other: 'Ben' };
    expect([
      sayPointsClue({ kind: 'more', ...pair, by: 3 }), sayPointsClue({ kind: 'fewer', ...pair, by: 1 }), sayPointsClue({ kind: 'more', ...pair, by: 1 }), sayPointsClue({ kind: 'times', ...pair, times: 2 }), sayPointsClue({ kind: 'times', ...pair, times: 3 }),
      sayPointsClue({ kind: 'total', names: ['Ana', 'Ben'], total: 30 }), sayPointsClue({ kind: 'known', name: 'Ana', points: 12 }), sayPointsClue({ kind: 'known', name: 'Ana', points: 1 })
    ]).toEqual([
      'Ana has 3 more points than Ben.', 'Ana has 1 fewer point than Ben.', 'Ana has 1 more point than Ben.', 'Ana has twice as many points as Ben.', 'Ana has 3 times as many points as Ben.',
      'Ana and Ben have 30 points together.', 'Ana has 12 points.', 'Ana has 1 point.'
    ]);
  });
});

describe('the place in a comparison in words', () => {
  it('asks for the one that is meant', () => {
    expect((['most', 'second-most', 'fewest'] as const).map(sayPlace)).toEqual(['Who has the most points?', 'Who has the second most points?', 'Who has the fewest points?']);
  });
});

describe('a fold in words', () => {
  it('names the part of the sheet that goes over', () => {
    // The corner or side of a sheet where each value is highest or lowest, with y growing downwards.
    const spots: Record<string, [number, number]> = { 'right side': [1, 0], 'left side': [-1, 0], bottom: [0, 1], top: [0, -1], 'bottom right corner': [1, 1], 'top left corner': [-1, -1], 'top right corner': [1, -1], 'bottom left corner': [-1, 1] };
    const value: Record<Fold['line'], (x: number, y: number) => number> = { x: x => x, y: (_, y) => y, 'x+y': (x, y) => x + y, 'x-y': (x, y) => x - y };
    for (const line of ['x', 'y', 'x+y', 'x-y'] as const) {
      for (const over of ['more', 'less'] as const) {
        const [x, y] = spots[/^Fold the (.*) over$/.exec(sayFold({ line, at: 0, over }))![1]!]!;
        expect(Math.sign(value[line](x, y))).toBe(over === 'more' ? 1 : -1);
        // A corner fold is named by a corner, and a straight one by a side.
        expect(Math.abs(x) + Math.abs(y)).toBe(line.length === 1 ? 1 : 2);
      }
    }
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

  it('says “or both” only when either of two is enough', () => {
    const one: Condition = { side: 'number', traits: [{ trait: 'high', not: true }], join: 'or' };
    expect(sayCardRule({ form: 'if-then', first: one, second: { side: 'letter', traits: [{ trait: 'vowel', not: false }], join: 'and' } })).toBe('If the number is not more than 50, then the letter is a vowel.');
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
