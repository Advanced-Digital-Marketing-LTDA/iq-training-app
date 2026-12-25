const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? '' : 's'}`;

/** A wait in full minutes, hours or days, rounded up. */
export function sayWait(ms: number): string {
  if (ms <= HOUR - MINUTE) return counted(Math.ceil(ms / MINUTE), 'minute');
  if (ms <= DAY - HOUR) return counted(Math.ceil(ms / HOUR), 'hour');
  return counted(Math.ceil(ms / DAY), 'day');
}

/** The time from an answer to the next review, where 0 days stands for five minutes. */
export const sayGap = (days: number): string => (days === 0 ? '5 minutes' : counted(days, 'day'));
