export interface TakenCheck {
  /** Weeks since the user's first check. */
  week: number;
  /** Has more questions than the others, with the sealed types among them. */
  isLong: boolean;
}

/** The program can end from this week on, and ends at the latest with the check of the last week. */
const SHORTEST = 12;
const LONGEST = 36;
const LONG_EVERY = 6;
const MAIN_EVERY = 12;
/** A long check that was missed is made up for within this many weeks. Later than that it would come too close to the next one. */
const CATCH_UP = 3;

/** The week a long check belongs to, also when it is made up for later. */
const longWeekOf = (week: number) => Math.min(week - (week % LONG_EVERY), LONGEST);

/** Whether a check is one of the long ones, 12 weeks apart, that say the most about a gain. */
export const isMain = ({ week, isLong }: TakenCheck): boolean => isLong && longWeekOf(week) % MAIN_EVERY === 0;

/** Whether a check comes after the week in which the program could first end. */
export const isExtra = ({ week }: TakenCheck): boolean => week > SHORTEST;

/** Whether the program ends with this check when the gain is clear. */
export const canEnd = ({ week, isLong }: TakenCheck): boolean => isLong && week >= SHORTEST;

/** The check due in a week that has none yet. The last long check has no other after it, so it can always be made up for. */
function dueIn(week: number, taken: readonly TakenCheck[]): TakenCheck {
  const long = longWeekOf(week);
  const isTaken = taken.some(check => check.isLong && check.week >= long);
  return { week, isLong: !isTaken && (long === LONGEST || week <= long + CATCH_UP) };
}

/** The check that is due this week, or the first one after it. Null when the program is over: the gain was clear in a long check, or the last week has its check. */
export function nextCheck(week: number, taken: readonly TakenCheck[], isClear: boolean): TakenCheck | null {
  const last = taken.at(-1);
  if (last && canEnd(last) && (isClear || last.week >= LONGEST)) return null;
  return dueIn(last?.week === week ? week + 1 : week, taken);
}
