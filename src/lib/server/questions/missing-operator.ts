import { type Draft, MIN_LEVEL, type Operator, placeAnswer, plansCosting } from './question.js';
import { type Random, redrawUntil } from './random.js';

const MOST_OPERATORS = 4;
const MAX_NUMBER = 99;
const MAX_RESULT = 999;
const WRONG_OPTIONS = 3;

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

/** A big first number leaves room to subtract, and a number that is divided straight away is a multiple of what divides it. */
function drawNumbers(random: Random, operators: readonly Operator[]): number[] {
  const numbers = [random.int(2, MAX_NUMBER), ...operators.map(() => random.int(2, 12))];
  return numbers.map((number, i) => {
    const startsTerm = i === 0 || operators[i - 1] === '+' || operators[i - 1] === '−';
    if (!startsTerm || operators[i] !== '÷') return number;
    const divisions = operators.slice(i).findIndex(operator => operator !== '÷');
    const divisors = numbers.slice(i + 1, divisions === -1 ? undefined : i + 1 + divisions);
    const divisor = divisors.reduce((product, value) => product * value, 1);
    return divisor * random.int(1, Math.max(1, Math.floor(MAX_NUMBER / divisor)));
  });
}

export function drawMissingOperator(random: Random, level: number): Draft<'missing-operator'> {
  // Options that cost the same can't be told apart by how hard they look, so an answer needs enough others of its cost and length.
  // At the lowest level there are only two, + and −, so all four operators are offered.
  const all = plansCosting(level, OPERATORS, MOST_OPERATORS).map(plan => plan.map(({ operator }) => operator));
  const alike = (right: readonly Operator[]) => (level === MIN_LEVEL ? fillings(1) : all.filter(({ length }) => length === right.length));
  const plans = all.filter(right => alike(right).length > WRONG_OPTIONS);
  // The operators are drawn once and only the numbers again. Drawing both again would favour operators that are easy to find
  // numbers for, and give the answer away among the other options.
  const right = random.pick(plans);
  const candidates = fillings(right.length);
  const { numbers, result } = redrawUntil(random, 'numbers with one solution', () => {
    const drawn = drawNumbers(random, right);
    const { top, bottom, whole } = work(drawn, right);
    const value = top / bottom;
    if (!whole || drawn.some(number => number > MAX_NUMBER) || value < 0 || value > MAX_RESULT) return null;
    const solutions = candidates.map(filling => work(drawn, filling)).filter(worked => worked.top === value * worked.bottom);
    return solutions.length === 1 ? { numbers: drawn, result: value } : null;
  });
  const wrong = random.shuffle(alike(right).filter(operators => operators.join('') !== right.join(''))).slice(0, WRONG_OPTIONS);
  return {
    prompt: { numbers, result },
    ...placeAnswer(random, right, wrong),
    rules: right.map(operator => ({ rule: OPERATORS.find(known => known.operator === operator)!.rule }))
  };
}
