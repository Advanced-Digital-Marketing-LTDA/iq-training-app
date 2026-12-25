import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { sayRange, sayTrend, signed } from '#lib/checks/words.js';
import type { User } from '#lib/server/accounts/sessions.js';
import { checkOverview } from '#lib/server/checks/checks.js';
import type { Connection } from '#lib/server/db/client.js';
import { checks, dailyLogs, practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { saveLog } from '#lib/server/habits/log.js';
import { dayOf, daysAfter } from '#lib/server/habits/weeks.js';
import type { ProgressReport } from '#lib/server/progress.js';
import { areaOf } from '#lib/server/questions/areas.js';
import type { CheckType } from '#lib/server/questions/index.js';
import { checkTaker } from '#lib/server/testing/checks.js';
import { readHabitChart } from '#lib/server/testing/habit-chart.js';
import { captureLogs } from '#lib/server/testing/log-capture.js';
import { takeProgram } from '#lib/server/testing/program.js';
import { formPost, localsFor, outcomeOf, requestEvent } from '#lib/server/testing/request-event.js';
import { actions, load } from './+page.server.js';
import ProgressPage from './+page.svelte';

const logs = captureLogs();
let web: Connection;
beforeAll(async () => {
  web = await connectWebDatabase(inject('databaseUrl'), logs.logger);
});
afterAll(() => web.pool.end());

async function newUser(): Promise<User> {
  const email = `${randomUUID()}@example.com`;
  const [row] = await web.db.insert(users).values({ email }).returning();
  return { id: row!.id, email };
}

const PATH = '/progress';
const eventFor = (user: User | null, request: Request) => requestEvent(request, PATH, localsFor(logs.logger, 'request', user));
const open = (user: User | null) => outcomeOf(() => load(eventFor(user, new Request(`https://a.example${PATH}`)) as unknown as Parameters<typeof load>[0]));
const submit = (user: User | null, fields: Record<string, string>) => outcomeOf(() => actions.default(eventFor(user, formPost(`https://a.example${PATH}`, fields)) as Parameters<typeof actions.default>[0]));
const reportOf = async (user: User) => (await open(user)).data as ProgressReport & { today: string };

async function textOf(user: User, form: unknown = null): Promise<string> {
  const { body } = render(ProgressPage, { props: { data: { ...(await reportOf(user)), email: user.email }, form, params: {} } as never });
  return body.replace(/<!--.*?-->/g, '').replace(/<title>.*?<\/title>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

const today = () => dayOf(new Date());
const logFor = (fields: Record<string, string> = {}) => ({ day: today(), sleep: '8', exercise: '20', offset: '0', ...fields });

/** How high the bars of the charts of sleep and exercise are on their axes. */
async function barsOf(user: User): Promise<number[][]> {
  const { body } = render(ProgressPage, { props: { data: { ...(await reportOf(user)), email: user.email }, form: null, params: {} } as never });
  return body.split('aria-label="Chart: ').slice(1).map(chart => readHabitChart(chart).bars.map(({ value }) => value));
}

describe('the progress page', () => {
  it('is only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    expect(await open(null)).toEqual(signIn);
    expect(await submit(null, logFor())).toEqual(signIn);
  });

  it('has a log but no score and no weeks before the first check', async () => {
    const user = await newUser();
    expect(await reportOf(user)).toEqual({
      trend: null,
      weeks: 12,
      habits: [],
      logs: [],
      areas: ['patterns', 'numbers', 'spatial', 'logic'].map(area => ({ area, planned: 7.5, practiced: 0 })),
      review: null,
      today: today()
    });
    await submit(user, logFor());
    expect(await reportOf(user)).toMatchObject({ habits: [], logs: [{ day: today(), sleepMinutes: 480, exerciseMinutes: 20 }] });
  });

  it('takes a log, and another one for the same day in its place', async () => {
    const [user, other] = [await newUser(), await newUser()];
    expect(await submit(user, logFor({ sleep: '7.5' }))).toEqual({ data: { saved: today() } });
    await submit(user, logFor({ sleep: '6', exercise: '0' }));
    expect((await reportOf(user)).logs).toEqual([{ day: today(), sleepMinutes: 360, exerciseMinutes: 0, utcOffsetMinutes: 0 }]);
    expect((await reportOf(other)).logs).toEqual([]);
  });

  it('stores a log for the user who is signed in, whoever the form names', async () => {
    const [user, other] = [await newUser(), await newUser()];
    await submit(user, logFor({ sleep: '6' }));
    await submit(other, logFor({ sleep: '9', userId: user.id, user_id: user.id, id: user.id }));
    expect((await reportOf(user)).logs).toMatchObject([{ day: today(), sleepMinutes: 360 }]);
    expect((await reportOf(other)).logs).toMatchObject([{ day: today(), sleepMinutes: 540 }]);
  });

  it('refuses a log that is not whole, and says why', async () => {
    const user = await newUser();
    const refused = await submit(user, logFor({ sleep: '25' }));
    expect(refused).toEqual({ status: 400, data: { message: 'Enter your sleep in hours, from 0 to 24, in steps of a quarter.' } });
    expect(await textOf(user, refused.data)).toContain('Enter your sleep in hours');
    expect(await web.db.$count(dailyLogs, eq(dailyLogs.userId, user.id))).toBe(0);
  });

  it('has the weeks begin with the day of the first check where the user is, also before that check is finished', async () => {
    const user = await newUser();
    await web.db.insert(checks).values({ userId: user.id, week: 0, isLong: true, startedAt: new Date('2026-03-02T03:00:00Z') });
    const save = (day: string, sleepMinutes: number) => saveLog(web.db, logs.logger, user.id, { day, sleepMinutes, exerciseMinutes: 12, utcOffsetMinutes: -480 });
    await save('2026-03-01', 480);
    await save('2026-03-07', 420);
    await save('2026-03-08', 390);
    const { trend, habits } = await reportOf(user);
    expect(trend).toBeNull();
    expect(habits).toEqual([{ week: 0, days: 2, sleepMinutes: 450, exerciseMinutes: 12 }, { week: 1, days: 1, sleepMinutes: 390, exerciseMinutes: 12 }]);
    const [sleep, exercise] = await barsOf(user);
    [7.5, 6.5].forEach((hours, i) => expect(sleep![i]).toBeCloseTo(hours));
    for (const minutes of exercise!) expect(minutes).toBeCloseTo(12);
  });

  it('keeps the weeks where they began when the user travels', async () => {
    const user = await newUser();
    // The evening of March 1 at the first check, and already March 2 where the user logs later.
    await web.db.insert(checks).values({ userId: user.id, week: 0, isLong: true, startedAt: new Date('2026-03-02T03:00:00Z') });
    const save = (day: string, utcOffsetMinutes: number) => saveLog(web.db, logs.logger, user.id, { day, sleepMinutes: 480, exerciseMinutes: 0, utcOffsetMinutes });
    await save('2026-02-28', 540);
    await save('2026-03-01', -480);
    await save('2026-03-08', 540);
    expect((await reportOf(user)).habits.map(({ week, days }) => ({ week, days }))).toEqual([{ week: 0, days: 1 }, { week: 1, days: 1 }]);
  });

  it('shows a whole program of 12 weeks as it was stored', { timeout: 60_000 }, async () => {
    const user = await newUser();
    await takeProgram(web.db, logs.logger, user.id);
    const report = await reportOf(user);

    const { trend } = await checkOverview(web.db, logs.logger, user.id);
    expect(report.trend).toEqual(trend);
    expect(trend!.checks.map(({ week }) => week)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // The user of the program gets better, most of all in numbers.
    expect(trend!.gain!.low).toBeGreaterThan(0);

    // Seven days a week, with 0 to 60 minutes of exercise, and an hour less sleep from week 6 on.
    expect(report.habits).toEqual(Array.from({ length: 12 }, (_, week) => ({ week, days: 7, sleepMinutes: week < 6 ? 465 : 405, exerciseMinutes: 30 })));
    expect(report.logs).toHaveLength(84);
    expect(report.logs[0]!.day).toBe(daysAfter(today(), -1));

    // Sixty questions of four minutes each.
    expect(report.areas.reduce((sum, { practiced }) => sum + practiced, 0)).toBe(240);
    expect(report.areas.reduce((sum, { planned }) => sum + planned, 0)).toBe(30);
    expect(report.areas.find(({ area }) => area === 'numbers')!.planned).toBeGreaterThan(7.5);
    expect(report.review).toEqual({ week: 8, to: 'numbers', minutes: 4.5 });

    const text = await textOf(user);
    expect(text).toContain(`${sayTrend(trend!.gain!)} Trend since your first check: ${signed(trend!.gain!.points)} points , with a range of ${sayRange(trend!.gain!)}`);
    expect(text).toContain('0 7 h 45 min 30 min 7');
    expect(text).toContain('11 6 h 45 min 30 min 7');
    expect(text).toMatch(new RegExp(`Week ${report.review!.week}: You gained clearly more in numbers`));
  });

  it('shows the last change of the plan, or the last look when nothing changed', { timeout: 60_000 }, async () => {
    const { takeCheck, daysPass } = checkTaker(web.db, logs.logger);
    /** Takes the checks of these weeks, with all answers right from these weeks on: in numbers, and everywhere. */
    const reportAfter = async (weeks: readonly number[], numbersFrom: number, allFrom: number) => {
      const user = await newUser();
      for (const [i, week] of weeks.entries()) {
        await takeCheck(user.id, (_, __, type) => week >= allFrom || (week >= numbersFrom && areaOf(type as CheckType) === 'numbers'));
        await daysPass(user.id, 7 * ((weeks[i + 1] ?? week) - week));
      }
      return reportOf(user);
    };
    expect((await reportAfter([0, 1, 2, 3, 4, 5, 6, 7, 8], 1, 5)).review).toEqual({ week: 4, to: 'numbers', minutes: 4.5 });
    expect((await reportAfter([0, 1, 2, 3, 4], 99, 99)).review).toEqual({ week: 4, to: null, minutes: 0 });
    const late = await reportAfter([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14], 99, 99);
    expect(late.review).toEqual({ week: 8, to: null, minutes: 0 });
    // The last check can be made up for after the program, and the charts reach as far.
    expect(late.weeks).toBe(14);
  });

  it('counts at most five minutes for a question that was left open', async () => {
    const user = await newUser();
    const row = { userId: user.id, type: 'syllogism', step: 0, level: 1, seed: 0, choice: 0, isRight: true, answeredAt: sql`now()` };
    await web.db.insert(practiceQuestions).values([{ ...row, timeTakenMs: 3_600_000 }, { ...row, type: 'ordering', timeTakenMs: 119_000, lesson: 'chain' }]);
    expect((await reportOf(user)).areas).toContainEqual({ area: 'logic', planned: 7.5, practiced: 6 });
  });
});
