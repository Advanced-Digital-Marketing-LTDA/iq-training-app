import { type Draft, type Operator, placeAnswer, plansCosting } from './question.js';
import { type Random, redrawUntil } from './random.js';

const MOST_OPERATORS = 4;
const MAX_RESULT = 999;

const OPERATORS: readonly { operator: Operator; rule: string; cost: number }[] = [
  { operator: '+', rule: 'plus', cost: 1 },
  { operator: '−', rule: 'minus', cost: 1 },
  { operator: '×', rule: 'times', cost: 2 },
  { operator: '÷', rule: 'divide', cost: 3 }
];

/** A result as an exact fraction. `whole` is false when some step on the way was not a whole number. */
interface Worked {
  top: number;
  bottom: number;
  whole: boolean;
}

/** Works a sum out from left to right, with × and ÷ before + and −. */
function work(numbers: readonly number[], operators: readonly Operator[]): Worked {
  let total = { top: 0, bottom: 1 };
  let term = { top: numbers[0]!, bottom: 1 };
  let whole = true;
  const closeTerm = () => {
    total = { top: total.top * term.bottom + term.top * total.bottom, bottom: total.bottom * term.bottom };
  };
  operators.forEach((operator, i) => {
    const number = numbers[i + 1]!;
    if (operator === '×') term.top *= number;
    else if (operator === '÷') term.bottom *= number;
    else {
      closeTerm();
      term = { top: operator === '+' ? number : -number, bottom: 1 };
    }
    whole &&= term.top % term.bottom === 0;
  });
  closeTerm();
  return { ...total, whole };
}

/** Every way to fill the gaps. */
function fillings(gaps: number): Operator[][] {
  if (gaps === 0) return [[]];
  return fillings(gaps - 1).flatMap(rest => OPERATORS.map(({ operator }) => [...rest, operator]));
}

export function drawMissingOperator(random: Random, level: number): Draft<'missing-operator'> {
  const plans = plansCosting(level, OPERATORS, MOST_OPERATORS);
  const { plan, numbers, result, wrong } = redrawUntil(random, 'numbers with one solution', () => {
    // The operators are drawn again each time, because small numbers never suit some of them, such as four minuses.
    const operators = random.pick(plans);
    const right = operators.map(({ operator }) => operator);
    const drawn = Array.from({ length: right.length + 1 }, () => random.int(2, 12));
    const { top, bottom, whole } = work(drawn, right);
    const value = top / bottom;
    if (!whole || value < 0 || value > MAX_RESULT) return null;
    const others = fillings(right.length).filter(filling => filling.join('') !== right.join(''));
    const tried = others.map(filling => ({ filling, worked: work(drawn, filling) }));
    if (tried.some(({ worked }) => worked.top === value * worked.bottom)) return null;
    return { plan: operators, numbers: drawn, result: value, wrong: tried };
  });
  // The closest wrong results are offered, so a rough estimate is not enough.
  const distance = ({ top, bottom }: Worked) => Math.abs(top / bottom - result);
  const closest = random.shuffle(wrong).sort((a, b) => distance(a.worked) - distance(b.worked)).slice(0, 3);
  return {
    prompt: { numbers, result },
    ...placeAnswer(random, plan.map(({ operator }) => operator), closest.map(({ filling }) => filling)),
    rules: plan.map(({ rule }) => ({ rule }))
  };
}
