import { type Draft, MIN_LEVEL, type Operator, placeAnswer, plansCosting } from './question.js';
import { type Random, redrawUntil } from './random.js';

const MOST_OPERATORS = 4;
const MAX_NUMBER = 99;
/** A first number that is divided can be bigger, or the hardest levels would keep coming back to the few that divide three times. */
const MAX_DIVIDED_FIRST = 999;
const MAX_LATER_NUMBER = 12;
const MAX_RESULT = 999;
const WRONG_OPTIONS = 3;
/** How many wrong options also divide evenly, so that checking the divisions is not enough to find the answer. */
const EVEN_WRONG_OPTIONS = 2;

const OPERATORS: readonly { operator: Operator; rule: string; cost: number }[] = [
  { operator: '+', rule: 'plus', cost: 1 },
  { operator: '−', rule: 'minus', cost: 1 },
  { operator: '×', rule: 'times', cost: 2 },
  { operator: '÷', rule: 'divide', cost: 3 }
];

/** How many times to draw numbers for one set of options. Some sets have hardly any numbers that suit them. */
const NUMBER_TRIES = 100;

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

const endsTerm = (operator: Operator) => operator === '+' || operator === '−';

const smallestShared = (a: number, b: number) => {
  let multiple = a;
  while (multiple % b !== 0) multiple += a;
  return multiple;
};

/** What the number at `place` has to be a multiple of for the divisions straight after it to come out whole. */
function dividedBy(numbers: readonly number[], operators: readonly Operator[], place: number): number {
  if (place > 0 && !endsTerm(operators[place - 1]!)) return 1;
  let divisor = 1;
  for (let i = place; operators[i] === '÷'; i++) divisor *= numbers[i + 1]!;
  return divisor;
}

/**
 * Numbers that suit all the plans, drawn from the last to the first because a number that is divided depends on what divides it.
 * A big first number leaves room to subtract.
 */
function drawNumbers(random: Random, plans: readonly (readonly Operator[])[]): number[] {
  const numbers: number[] = [];
  // Divisors are smaller the more of them there are, so that what they divide stays small enough to show.
  const mostDivisions = Math.max(...plans.map(operators => operators.filter(operator => operator === '÷').length));
  for (let place = plans[0]!.length; place >= 0; place--) {
    const divides = plans.some(operators => operators[place - 1] === '÷');
    const multipleOf = plans.map(operators => dividedBy(numbers, operators, place)).reduce((shared, divisor) => smallestShared(shared, divisor), 1);
    const mostDivisor = divides ? Math.floor(18 / mostDivisions) : MAX_LATER_NUMBER;
    let most = place === 0 ? MAX_NUMBER : Math.min(MAX_LATER_NUMBER, mostDivisor);
    if (multipleOf > 1 && !divides) most = place === 0 ? MAX_DIVIDED_FIRST : MAX_NUMBER;
    numbers[place] = multipleOf === 1 ? random.int(2, most) : multipleOf * random.int(1, Math.max(1, Math.floor(most / multipleOf)));
  }
  return numbers;
}

/** What the plan gives, or null if that is not a whole number in range or one of the other plans gives it too. */
function onlyResult(numbers: readonly number[], plan: readonly Operator[], others: readonly (readonly Operator[])[]): number | null {
  const { top, bottom, whole } = work(numbers, plan);
  const result = top / bottom;
  if (!whole || result < 0 || result > MAX_RESULT) return null;
  const givesSame = (other: readonly Operator[]) => {
    const worked = work(numbers, other);
    return worked.top === result * worked.bottom;
  };
  return others.some(givesSame) ? null : result;
}

export function drawMissingOperator(random: Random, level: number): Draft<'missing-operator'> {
  // Options that cost the same can't be told apart by how hard they look, so an answer needs enough others of its cost and length.
  // At the lowest level there are only two, + and −, so all four operators are offered.
  const all = plansCosting(level, OPERATORS, MOST_OPERATORS).map(plan => plan.map(({ operator }) => operator));
  const alike = (right: readonly Operator[]) => (level === MIN_LEVEL ? fillings(1) : all.filter(({ length }) => length === right.length));
  const plans = all.filter(right => alike(right).length > WRONG_OPTIONS);
  // The answer is drawn once, and each set of wrong options gets many tries at its numbers. Drawing them all again every time would
  // favour operators that are easy to find numbers for, and give the answer away.
  const right = random.pick(plans);
  const isWrong = (operators: readonly Operator[]) => operators.join('') !== right.join('');
  const others = alike(right).filter(isWrong);
  const otherFillings = fillings(right.length).filter(isWrong);
  const { numbers, result, wrong } = redrawUntil(random, 'options that divide evenly and numbers with one solution', () => {
    const wrong = random.shuffle(others).slice(0, WRONG_OPTIONS);
    // At the lowest level the options without ÷ are enough, which keeps the numbers small.
    const suited = level === MIN_LEVEL ? wrong.filter(operators => !operators.includes('÷')) : wrong;
    const even = suited.slice(0, EVEN_WRONG_OPTIONS);
    for (let tries = 0; tries < NUMBER_TRIES; tries++) {
      const numbers = drawNumbers(random, [right, ...even]);
      if (numbers.some((number, i) => number > (i === 0 ? MAX_DIVIDED_FIRST : MAX_NUMBER)) || !even.every(operators => work(numbers, operators).whole)) continue;
      const result = onlyResult(numbers, right, otherFillings);
      if (result !== null) return { numbers, result, wrong };
    }
    return null;
  });
  return {
    prompt: { numbers, result },
    ...placeAnswer(random, right, wrong),
    rules: right.map(operator => ({ rule: OPERATORS.find(known => known.operator === operator)!.rule }))
  };
}
