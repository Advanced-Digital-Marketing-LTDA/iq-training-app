import { NAMES } from './names.js';
import { type Attendance, type AttendanceClue, type Choice, type Draft, placeAnswer, plansCosting, rulesOf } from './question.js';
import type { Random } from './random.js';

/** A clue about two people that leads from what is known of the first to the second. */
interface Link extends Choice {
  say: (known: Attendance, next: Attendance) => AttendanceClue;
  /** A clue of the same form from which nothing follows for the second. Both clues name the second in the same part, so neither stands out. */
  sayDeadEnd: (known: Attendance, next: Attendance) => AttendanceClue;
}

const MOST_LINKS = 5;

const opposite = ({ name, isComing }: Attendance): Attendance => ({ name, isComing: !isComing });

const sayIf = (first: Attendance, second: Attendance): AttendanceClue => ({ form: 'if', first, second });

const LINKS: readonly Link[] = [
  { rules: ['forward'], cost: 1, say: sayIf, sayDeadEnd: (known, next) => sayIf(opposite(known), next) },
  { rules: ['backward'], cost: 2, say: (known, next) => sayIf(opposite(next), opposite(known)), sayDeadEnd: (known, next) => sayIf(next, known) },
  { rules: ['either'], cost: 2, say: (known, next) => ({ form: 'either', first: opposite(known), second: next }), sayDeadEnd: (known, next) => ({ form: 'either', first: known, second: next }) },
  { rules: ['not-both'], cost: 2, say: (known, next) => ({ form: 'not-both', first: known, second: opposite(next) }), sayDeadEnd: (known, next) => ({ form: 'not-both', first: opposite(known), second: next }) }
];

/** The order of the two people in an "either" or "not-both" clue means nothing, so it is drawn. */
function mixed(random: Random, clue: AttendanceClue): AttendanceClue {
  if (clue.form === 'fact' || clue.form === 'if') return clue;
  const [first, second] = random.shuffle([clue.first, clue.second]) as [Attendance, Attendance];
  return { ...clue, first, second };
}

/**
 * One fact and a chain of clues that lead from it to the right option. The last person known before it also comes up in a clue
 * that leads nowhere, and the two other options are about the person in that one. Which of the two clues works depends on the whole chain.
 */
export function drawDeduction(random: Random, level: number): Draft<'deduction'> {
  const plan = random.pick(plansCosting(level, LINKS, MOST_LINKS));
  const [open, ...chain] = random
    .shuffle(NAMES)
    .slice(0, plan.length + 2)
    .map((name): Attendance => ({ name, isComing: random.int(0, 1) === 1 })) as [Attendance, ...Attendance[]];
  const right = chain.at(-1)!;
  const clues = plan.map(({ say }, i) => say(chain[i]!, chain[i + 1]!));
  const deadEnd = plan.at(-1)!.sayDeadEnd(chain.at(-2)!, open);
  const known: AttendanceClue = { form: 'fact', first: chain[0]! };
  return {
    prompt: { clues: random.shuffle([known, deadEnd, ...clues]).map(clue => mixed(random, clue)) },
    ...placeAnswer(random, right, [opposite(right), open, opposite(open)]),
    rules: rulesOf(plan)
  };
}
