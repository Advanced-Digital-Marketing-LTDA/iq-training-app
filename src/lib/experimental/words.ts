import type { Premise, RelationalAnswer, RelationalQuestion } from '#lib/server/experimental/relational.js';
import type { Exercise } from '#lib/server/experimental/rotation.js';
import type { RoundResult } from '#lib/server/experimental/rounds.js';

export const EXERCISE_NAMES: Record<Exercise, string> = { 'n-back': 'Harder n-back', relational: 'Relational reasoning' };

const RELATIONS: Record<Premise['relation'], string> = { same: 'is the same as', opposite: 'is the opposite of', more: 'is more than', less: 'is less than' };

export const sayPremise = ({ left, relation, right }: Premise): string => `${left} ${RELATIONS[relation]} ${right}`;

export const sayAnswer = ([left, right]: RelationalQuestion['asked'], answer: RelationalAnswer): string => (answer === 'unknown' ? 'The statements don’t tell' : sayPremise({ left, relation: answer, right }));

/** Why the right answer is right. */
export function sayWhy({ premises, asked: [first, last], options, answer }: RelationalQuestion): string {
  const right = options[answer]!;
  if (right === 'more') return `Every step from ${first} to ${last} goes down, so ${first} is more than ${last}.`;
  if (right === 'less') return `Every step from ${first} to ${last} goes up, so ${first} is less than ${last}.`;
  if (right === 'unknown') return options.includes('more') ? `Some steps from ${first} to ${last} go up and some go down, so either one could be more.` : `No chain of statements leads from ${first} to ${last}.`;
  const opposites = premises.filter(({ relation }) => relation === 'opposite').length;
  if (opposites === 0) return `Every statement between ${first} and ${last} says “the same”, so they are the same.`;
  const count = opposites === 1 ? 'There is 1 opposite' : `There are ${opposites} opposites`;
  return `${count} between ${first} and ${last}. ${right === 'same' ? 'An even number cancels out, so they are the same.' : 'An odd number makes them opposites.'}`;
}

/** Where a square is in the grid of three by three, and its letter. */
export const saySquare = (cell: number, letter: string): string => `Row ${Math.floor(cell / 3) + 1}, column ${(cell % 3) + 1}: ${letter}`;

/** How one stream of an n-back round went. */
export function sayStream({ matches, missed, extra }: RoundResult['streams']['place']): string {
  const found = missed === 0 ? `All ${matches} matches found` : `${matches - missed} of ${matches} matches found`;
  return `${found}, ${extra === 0 ? 'no' : extra} wrong press${extra === 1 ? '' : 'es'}`;
}
