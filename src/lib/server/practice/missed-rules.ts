import { allEqual, type Attribute, type Figure } from '../questions/figure.js';
import type { Question, RuleUse } from '../questions/question.js';
import { mirrorShape, turnKey } from '../questions/shapes.js';

/** Rules that make a question longer or harder without being something to learn. */
const PADDING = new Set(['extra-hole', 'extra-name', 'shuffled', 'second-most', 'other-field', 'wide-group', 'same-field', 'rare-word']);

const byName = (uses: readonly RuleUse[]): RuleUse[] => [...new Map(uses.map(use => [use.rule, use])).values()];

/** The rules of the features that the chosen figure gets wrong. What such a feature teaches without a rule is that it stays the same all over the grid. */
function missedFeatures(rules: readonly RuleUse[], figures: readonly Figure[], chosen: Figure, right: Figure): RuleUse[] {
  const wrong = (Object.keys(right) as Attribute[]).filter(attribute => chosen[attribute] !== right[attribute]);
  return wrong.map(attribute => {
    if (allEqual(figures.map(figure => figure[attribute]))) return { rule: 'unchanged', attribute };
    const missed = rules.find(use => use.attribute === attribute);
    if (!missed) throw new RangeError(`The ${attribute} of the grid-puzzle question changes without a rule`);
    return missed;
  });
}

/** With two series that take turns, only the rule of a series that went wrong. The first rule says that they take turns. */
function missedSeries(rules: readonly RuleUse[], chosen: readonly number[], right: readonly number[]): RuleUse[] {
  return right.length === 1 ? [...rules] : byName(rules.slice(1).filter((_, i) => chosen[i] !== right[i]));
}

/** The rules that a chosen option shows were missed, or none when it is right. Where the option can't tell them apart, all the rules the question used. */
export function missedRules(question: Question, choice: number): RuleUse[] {
  const { type, options, answer, rules } = question;
  if (options[choice] === undefined) throw new RangeError(`Choice ${choice} is not an option of the ${type} question`);
  if (choice === answer) return [];
  switch (type) {
    case 'grid-puzzle':
      return missedFeatures(rules, question.prompt.figures, options[choice]!, options[answer]!);
    case 'number-series':
      return missedSeries(rules, options[choice]!, options[answer]!);
    case 'mental-rotation':
      return [{ rule: turnKey(mirrorShape(options[choice]!.cells)) === turnKey(question.prompt.cells) ? 'mirror-image' : 'other-shape' }];
    default:
      return byName(rules.filter(({ rule }) => !PADDING.has(rule)));
  }
}
