import { describe, expect, it } from 'vitest';
import { missedRules } from '#lib/server/practice/missed-rules.js';
import { PRACTICE_TYPES, type PracticeQuestion } from '#lib/server/questions/index.js';
import type { Fold } from '#lib/server/questions/question.js';
import { draw, forAnyQuestion, practiceQuestion } from '#lib/server/testing/questions.js';
import { sayClue, sayFigure, sayFold, sayOption, sayRule, sayStatement } from './words.js';

const sayOptions = (question: PracticeQuestion) => question.options.map((_, index) => sayOption(question, index));

describe('the words of a question', () => {
  it.each(PRACTICE_TYPES)('tell the options of a %s question apart', async type => {
    await forAnyQuestion((level, seed) => {
      const said = sayOptions(practiceQuestion(type, level, seed));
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
