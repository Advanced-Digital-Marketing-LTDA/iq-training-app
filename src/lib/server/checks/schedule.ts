export interface TakenCheck {
  /** Weeks since the user's first check. */
  week: number;
  /** Has more questions than the others, with the sealed types among them. */
  isLong: boolean;
}

const LONG_WEEKS = [0, 6, 12];
const LAST_WEEK = 12;
/** A long check that was missed is made up for within this many weeks. Later than that it would come too close to the next one. */
const CATCH_UP = 3;

/** Whether a long check is the first or the last one, also when the last is made up for later. */
export const isFirstOrLast = ({ week, isLong }: TakenCheck): boolean => isLong && (week === 0 || week >= LAST_WEEK);

/** The check due in a week that has none yet. The last long check has no other after it, so it can always be made up for. */
function dueIn(week: number, taken: readonly TakenCheck[]): TakenCheck | null {
  const lastLong = taken.reduce((last, check) => (check.isLong ? Math.max(last, check.week) : last), -1);
  const isLong = LONG_WEEKS.some(long => lastLong < long && long <= week && (long === LAST_WEEK || week <= long + CATCH_UP));
  return isLong || week <= LAST_WEEK ? { week, isLong } : null;
}

/** The check that is due this week, or the first one after it. Null when the program is over. */
export function nextCheck(week: number, taken: readonly TakenCheck[]): TakenCheck | null {
  return dueIn(taken.some(check => check.week === week) ? week + 1 : week, taken);
}
