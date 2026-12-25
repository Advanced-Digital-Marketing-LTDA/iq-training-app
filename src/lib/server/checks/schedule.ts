export interface TakenCheck {
  /** Weeks since the user's first check. */
  week: number;
  /** Has 60 questions with the sealed types, not 20 without. */
  isLong: boolean;
}

const LONG_WEEKS = [0, 6, 12];
export const LAST_WEEK = 12;

/** The check due in a week that has none yet. A long check that was missed is made up for by the next one. */
function dueIn(week: number, taken: readonly TakenCheck[]): TakenCheck | null {
  const lastLong = taken.reduce((last, check) => (check.isLong ? Math.max(last, check.week) : last), -1);
  const isLong = LONG_WEEKS.some(long => lastLong < long && long <= week);
  return isLong || week <= LAST_WEEK ? { week, isLong } : null;
}

/** The check that is due this week, or the first one after it. Null when the program is over. */
export function nextCheck(week: number, taken: readonly TakenCheck[]): TakenCheck | null {
  return dueIn(taken.some(check => check.week === week) ? week + 1 : week, taken);
}
