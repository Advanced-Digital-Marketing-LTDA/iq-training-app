export interface DailyLog {
  /** The day where the user is, as 2026-03-01. */
  day: string;
  /** In the night before the day. */
  sleepMinutes: number;
  exerciseMinutes: number;
  /** How far the clock of the user was ahead of UTC. */
  utcOffsetMinutes: number;
}

/** Averages over the logged days of a week. */
export interface WeekHabits {
  /** Counted from 0, as the checks are. */
  week: number;
  /** How many days were logged. */
  days: number;
  sleepMinutes: number;
  exerciseMinutes: number;
}

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** The day it is at a time where the clock is so far ahead of UTC. */
export const dayOf = (time: Date, utcOffsetMinutes = 0): string => new Date(time.getTime() + utcOffsetMinutes * MINUTE).toISOString().slice(0, 10);
export const daysAfter = (day: string, count: number): string => dayOf(new Date(Date.parse(day) + count * DAY));

/** The weeks from the start day on that have a log, up to and with the last week. */
export function weeklyHabits(start: string, logs: readonly Pick<DailyLog, 'day' | 'sleepMinutes' | 'exerciseMinutes'>[], lastWeek: number): WeekHabits[] {
  const weeks = Map.groupBy(logs, ({ day }) => Math.floor((Date.parse(day) - Date.parse(start)) / (7 * DAY)));
  return [...weeks]
    .filter(([week]) => week >= 0 && week <= lastWeek)
    .toSorted(([a], [b]) => a - b)
    .map(([week, own]) => {
      const mean = (name: 'sleepMinutes' | 'exerciseMinutes') => own.reduce((sum, log) => sum + log[name], 0) / own.length;
      return { week, days: own.length, sleepMinutes: mean('sleepMinutes'), exerciseMinutes: mean('exerciseMinutes') };
    });
}
