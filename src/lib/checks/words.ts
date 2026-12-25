import type { Points } from '#lib/server/checks/score.js';

/** A number of points above or below the start, with its sign. */
export const signed = (points: number): string => (points === 0 ? '0' : `${points > 0 ? '+' : '−'}${Math.abs(points)}`);

export const sayRange = ({ low, high }: Points): string => `${signed(low)} to ${signed(high)}`;

/** What the range allows to be said about the direction. A range that includes 0 does not tell. */
export function sayTrend({ low, high }: Points): string {
  if (low > 0) return 'Your score is going up';
  return high < 0 ? 'Your score is going down' : 'No clear change yet';
}

const SECONDS_PER_QUESTION = 45;

export const minutesFor = (questions: number): number => (questions * SECONDS_PER_QUESTION) / 60;

export const sayOpening = (days: number): string => `Your next check opens in ${days} ${days === 1 ? 'day' : 'days'}.`;
