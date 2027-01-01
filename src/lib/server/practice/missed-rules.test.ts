import { describe, expect, it } from 'vitest';
import { PRACTICE_TYPES, type Question } from '../questions/index.js';
import * as fc from 'fast-check';
import { notWholeFrom } from '../testing/arbitraries.js';
import { anySeed, draw, forAnyQuestion, levels, practiceQuestion } from '../testing/questions.js';
import { missedRules } from './missed-rules.js';

const wrongChoices = ({ options, answer }: Question) => options.map((_, i) => i).filter(i => i !== answer);

/** Every way to turn cells by quarters, moved to the corner and written in one order. */
function turned(cells: readonly { x: number; y: number }[]): string[] {
  const written = (shape: { x: number; y: number }[]) => {
    const [left, top] = [Math.min(...shape.map(({ x }) => x)), Math.min(...shape.map(({ y }) => y))];
    const places = new Set(shape.map(({ x, y }) => (y - top) * 100 + x - left));
    return [...places].toSorted((a, b) => a - b).join();
  };
  let shape = [...cells];
  return [0, 1, 2, 3].map(() => {
    shape = shape.map(({ x, y }) => ({ x: -y, y: x }));
    return written(shape);
  });
}

type GridPuzzle = Extract<Question, { type: 'grid-puzzle' }>;
const FEATURES = ['shape', 'count', 'shade', 'angle', 'marks'] as const;
const wrongFeatures = ({ options, answer }: GridPuzzle, choice: number) => FEATURES.filter(feature => options[choice]![feature] !== options[answer]![feature]);
const staysTheSame = ({ prompt }: GridPuzzle, feature: (typeof FEATURES)[number]) => new Set(prompt.figures.map(figure => figure[feature])).size === 1;

describe('missed rules', () => {
  it.each(PRACTICE_TYPES)('name at least one rule for every wrong answer to a %s question, and none for the right one', async type => {
    await forAnyQuestion((level, seed) => {
      const question = practiceQuestion(type, level, seed);
      expect(missedRules(question, question.answer)).toEqual([]);
      for (const choice of wrongChoices(question)) {
        const missed = missedRules(question, choice);
        expect(missed.length).toBeGreaterThan(0);
        expect(new Set(missed.map(use => JSON.stringify(use))).size).toBe(missed.length);
      }
    });
  }, 30_000);

  it('of a grid puzzle are those of the features that the chosen figure gets wrong', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('grid-puzzle', level, seed);
      for (const choice of wrongChoices(question)) {
        const missed = missedRules(question, choice);
        expect(missed.map(({ attribute }) => attribute)).toEqual(wrongFeatures(question, choice));
        for (const use of missed) {
          if (staysTheSame(question, use.attribute!)) expect(use.rule).toBe('unchanged');
          else expect(question.rules).toContainEqual(use);
        }
      }
    });
  });

  it('of a grid puzzle can’t be named when a feature changes over the grid without a rule', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('grid-puzzle', level, seed);
      const unexplained = { ...question, rules: [] };
      for (const choice of wrongChoices(question)) {
        const changing = wrongFeatures(question, choice).find(feature => !staysTheSame(question, feature));
        if (changing) expect(() => missedRules(unexplained, choice)).toThrow(`The ${changing} of the grid-puzzle question changes without a rule`);
      }
    });
  });

  it('of two number series that take turns are those of the series that goes wrong', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('number-series', level, seed);
      const { options, answer, rules } = question;
      const right = options[answer]!;
      for (const choice of wrongChoices(question)) {
        const chosen = options[choice]!;
        const own = right.length === 1 ? rules : rules.slice(1).filter((_, i) => chosen[i] !== right[i]);
        expect(new Set(missedRules(question, choice).map(({ rule }) => rule))).toEqual(new Set(own.map(({ rule }) => rule)));
      }
    });
  });

  it('of mental rotation tell a mirror image from another shape', async () => {
    await forAnyQuestion((level, seed) => {
      const question = draw('mental-rotation', level, seed);
      const mirrored = turned(question.prompt.cells.map(({ x, y }) => ({ x: -x, y })));
      const named = wrongChoices(question).map(choice => {
        const isMirror = mirrored.includes(turned(question.options[choice]!.cells)[0]!);
        expect(missedRules(question, choice)).toEqual([{ rule: isMirror ? 'mirror-image' : 'other-shape' }]);
        return isMirror;
      });
      expect(named.filter(Boolean)).toHaveLength(1);
    });
  });

  it.each(['number-grid', 'paper-folding', 'syllogism', 'ordering', 'comparison', 'deduction', 'odd-word-out'] as const)('of a %s question are the rules it used, without what only makes it longer', async type => {
    const PADDING = ['extra-hole', 'extra-name', 'shuffled', 'second-most', 'other-field', 'wide-group', 'same-field', 'rare-word'];
    await forAnyQuestion((level, seed) => {
      const question = draw(type, level, seed);
      const used = new Set(question.rules.map(({ rule }) => rule).filter(rule => !PADDING.includes(rule)));
      for (const choice of wrongChoices(question)) expect(missedRules(question, choice).map(({ rule }) => rule)).toEqual([...used]);
    });
  }, 30_000);

  it('refuse a choice that is not an option', async () => {
    const anyBad = fc.tuple(fc.constantFrom(...PRACTICE_TYPES), fc.constantFrom(...levels), anySeed).chain(([type, level, seed]) => {
      const question = practiceQuestion(type, level, seed);
      return fc.tuple(fc.constant(question), notWholeFrom(0, question.options.length - 1));
    });
    await fc.assert(
      fc.property(anyBad, ([question, bad]) => {
        expect(() => missedRules(question, bad)).toThrow(`Choice ${bad} is not an option of the ${question.type} question`);
      })
    );
  });
});
