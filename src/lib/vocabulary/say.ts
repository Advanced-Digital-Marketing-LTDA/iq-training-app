const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

const counted = (count: number, unit: string): string => `${count} ${unit}${count === 1 ? '' : 's'}`;

/** A wait in full minutes or, from an hour on, in days and full hours, rounded up. */
export function sayWait(ms: number): string {
  const minutes = Math.ceil(ms / MINUTE);
  if (minutes < 60) return counted(minutes, 'minute');
  const hours = Math.ceil(ms / HOUR);
  const days = Math.floor(hours / 24);
  return [days > 0 && counted(days, 'day'), hours % 24 > 0 && counted(hours % 24, 'hour')].filter(Boolean).join(' ');
}
