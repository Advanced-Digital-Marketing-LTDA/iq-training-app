import { randomUUID } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import * as fc from 'fast-check';
import { render } from 'svelte/server';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { sayRange, sayTrend, signed } from '#lib/checks/words.js';
import type { User } from '#lib/server/accounts/sessions.js';
import { checkOverview } from '#lib/server/checks/checks.js';
import type { Connection } from '#lib/server/db/client.js';
import { checks, dailyLogs, practiceQuestions, users } from '#lib/server/db/schema.js';
import { connectWebDatabase } from '#lib/server/db/web.js';
import { saveLog } from '#lib/server/habits/log.js';
import { currentPlan } from '#lib/server/planner/session.js';
import { dayOf, daysAfter } from '#lib/server/habits/weeks.js';
import type { ProgressReport } from '#lib/server/progress.js';
import { areaOf } from '#lib/server/questions/areas.js';
import type { CheckType } from '#lib/server/questions/index.js';
import { checkTaker } from '#lib/server/testing/checks.js';
import { readHabitChart } from '#lib/server/testing/habit-chart.js';
import { forSome } from '#lib/server/testing/arbitraries.js';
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

const AREAS = ['patterns', 'numbers', 'spatial', 'logic'];
/** Sleep and exercise as the form sends them. */
const anyEntry = fc.record({ quarters: fc.integer({ min: 0, max: 96 }), exercise: fc.integer({ min: 0, max: 1440 }) });
const sent = ({ quarters, exercise }: { quarters: number; exercise: number }) => logFor({ sleep: String(quarters / 4), exercise: String(exercise) });
const saved = ({ quarters, exercise }: { quarters: number; exercise: number }) => ({ day: today(), sleepMinutes: quarters * 15, exerciseMinutes: exercise, utcOffsetMinutes: 0 });
const inHours = (minutes: number) => `${Math.floor(minutes / 60)} h ${minutes % 60} min`;

describe('the progress page', () => {
  it('is only for a user who is signed in', async () => {
    const signIn = { status: 303, location: '/sign-in' };
    await forSome(anyEntry, async entry => {
      expect(await open(null)).toEqual(signIn);
      expect(await submit(null, sent(entry))).toEqual(signIn);
    });
  });

  it('has a log but no score and no weeks before the first check', async () => {
    await forSome(anyEntry, async entry => {
      const user = await newUser();
      expect(await reportOf(user)).toEqual({ trend: null, weeks: 12, habits: [], logs: [], areas: AREAS.map(area => ({ area, planned: 7.5, practiced: 0 })), review: null, today: today() });
      await submit(user, sent(entry));
      expect(await reportOf(user)).toMatchObject({ habits: [], logs: [saved(entry)] });
    });
  });

  it('takes a log, and another one for the same day in its place, for the user who is signed in, whoever the form names', async () => {
    const other = await newUser();
    await forSome(fc.tuple(anyEntry, anyEntry), async ([first, second]) => {
      const user = await newUser();
      expect(await submit(user, sent(first))).toEqual({ data: { saved: today() } });
      await submit(user, { ...sent(second), userId: other.id, user_id: other.id, id: other.id });
      expect((await reportOf(user)).logs).toEqual([saved(second)]);
    });
    expect((await reportOf(other)).logs).toEqual([]);
  });

  it('refuses a log that is not whole, and says why', async () => {
    const user = await newUser();
    const wrong = (field: string, value: fc.Arbitrary<string>, about: RegExp) => value.map(text => ({ change: { [field]: text }, about }));
    const broken = fc.oneof(
      wrong('sleep', fc.integer({ min: 25, max: 1000 }).map(String), /sleep/),
      wrong('exercise', fc.integer({ min: 1441, max: 10_000 }).map(String), /exercise/),
      wrong('day', fc.constant(daysAfter(today(), 1)), /day/),
      wrong('offset', fc.integer({ min: 841, max: 10_000 }).map(String), /time zone/)
    );
    await forSome(broken, async ({ change, about }) => {
      const refused = await submit(user, logFor(change));
      expect(refused).toEqual({ status: 400, data: { message: expect.stringMatching(about) } });
      expect(await textOf(user, refused.data)).toContain((refused.data as { message: string }).message);
    }, 10);
    expect(await web.db.$count(dailyLogs, eq(dailyLogs.userId, user.id))).toBe(0);
  });

  /** A first check that was started at some time, and a way to save logs on the days counted from the day that it was at `offset` from UTC. */
  async function firstCheckAt(startedAt: Date, offset: number) {
    const user = await newUser();
    await web.db.insert(checks).values({ userId: user.id, week: 0, isLong: true, startedAt });
    const save = (after: number, sleepMinutes: number, utcOffsetMinutes = offset) => saveLog(web.db, logs.logger, user.id, { day: daysAfter(dayOf(startedAt, offset), after), sleepMinutes, exerciseMinutes: 12, utcOffsetMinutes });
    return { user, save };
  }
  const anyStart = fc.date({ min: new Date('2020-01-01'), max: new Date('2100-01-01'), noInvalidDate: true });
  const anyOffset = fc.integer({ min: -720, max: 840 });
  const anySleep = fc.integer({ min: 60, max: 600 });

  it('has the weeks begin with the day of the first check where the user is, also before that check is finished', async () => {
    const nights = fc.uniqueArray(fc.record({ after: fc.integer({ min: -6, max: 20 }), sleep: anySleep }), { minLength: 1, maxLength: 6, selector: ({ after }) => after }).filter(all => all.some(({ after }) => after >= 0));
    await forSome(fc.record({ startedAt: anyStart, offset: anyOffset, nights }), async ({ startedAt, offset, nights }) => {
      const { user, save } = await firstCheckAt(startedAt, offset);
      for (const { after, sleep } of nights) await save(after, sleep);
      const { trend, habits } = await reportOf(user);
      expect(trend).toBeNull();
      const weeks = [0, 1, 2].map(week => ({ week, own: nights.filter(({ after }) => after >= week * 7 && after < (week + 1) * 7) })).filter(({ own }) => own.length > 0);
      const meanOf = (own: { sleep: number }[]) => own.reduce((sum, { sleep }) => sum + sleep, 0) / own.length;
      expect(habits).toEqual(weeks.map(({ week, own }) => ({ week, days: own.length, sleepMinutes: meanOf(own), exerciseMinutes: 12 })));
      const [sleepBars, exerciseBars] = await barsOf(user);
      weeks.forEach(({ own }, i) => expect(sleepBars![i]).toBeCloseTo(meanOf(own) / 60));
      for (const minutes of exerciseBars!) expect(minutes).toBeCloseTo(12);
    });
  });

  it('keeps the weeks where they began when the user travels', async () => {
    const later = fc.uniqueArray(fc.record({ after: fc.integer({ min: 1, max: 20 }), offset: anyOffset }), { maxLength: 5, selector: ({ after }) => after });
    await forSome(fc.record({ startedAt: anyStart, home: anyOffset, later }), async ({ startedAt, home, later }) => {
      const { user, save } = await firstCheckAt(startedAt, home);
      await save(-1, 480);
      await save(0, 480);
      for (const { after, offset } of later) await save(after, 480, offset);
      const days = [0, ...later.map(({ after }) => after)];
      const inWeek = (week: number) => days.filter(after => Math.floor(after / 7) === week).length;
      expect((await reportOf(user)).habits.map(({ week, days }) => ({ week, days }))).toEqual([0, 1, 2].filter(week => inWeek(week) > 0).map(week => ({ week, days: inWeek(week) })));
    });
  });

  it('shows a whole program of 12 weeks as it was stored', { timeout: 60_000 }, async () => {
    const user = await newUser();
    await takeProgram(web.db, logs.logger, user.id);
    const report = await reportOf(user);

    const { trend } = await checkOverview(web.db, logs.logger, user.id);
    expect(report.trend).toEqual(trend);
    expect(trend!.checks.map(({ week }) => week)).toEqual(Array.from({ length: 13 }, (_, week) => week));
    // The user of the program gets better, most of all in numbers.
    expect(trend!.gain!.low).toBeGreaterThan(0);

    expect(report.habits.map(({ week }) => week)).toEqual(Array.from({ length: 12 }, (_, week) => week));
    expect(report.habits.reduce((sum, { days }) => sum + days, 0)).toBe(report.logs.length);
    for (const part of ['sleepMinutes', 'exerciseMinutes'] as const) expect(report.habits.reduce((sum, week) => sum + week.days * week[part], 0)).toBeCloseTo(report.logs.reduce((sum, log) => sum + log[part], 0));

    // Every question of the program took four minutes.
    const answered = await web.db.$count(practiceQuestions, eq(practiceQuestions.userId, user.id));
    expect(report.areas.reduce((sum, { practiced }) => sum + practiced, 0)).toBe(4 * answered);
    expect(report.areas.reduce((sum, { planned }) => sum + planned, 0)).toBe(30);
    expect(report.areas.find(({ area }) => area === 'numbers')!.planned).toBeGreaterThan(7.5);
    // A look at week 4 or week 8 moved the time last, and it moved what the other three areas give.
    expect(report.review).toEqual({ week: expect.toBeOneOf([4, 8]), to: 'numbers', minutes: 4.5 });

    const text = await textOf(user);
    expect(text).toContain(`${sayTrend(trend!.gain!)} Trend since your first check: ${signed(trend!.gain!.points)} points , with a range of ${sayRange(trend!.gain!)}`);
    for (const { week, days, sleepMinutes, exerciseMinutes } of report.habits) expect(text).toContain(`${week} ${inHours(sleepMinutes)} ${exerciseMinutes} min ${days}`);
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
      const { reviews } = await currentPlan(web.db, logs.logger, user.id);
      return { report: await reportOf(user), reviews };
    };
    const program = fc.record({ numbersFrom: fc.integer({ min: 1, max: 2 }), allFrom: fc.integer({ min: 5, max: 7 }), last: fc.integer({ min: 5, max: 8 }), late: fc.option(fc.integer({ min: 13, max: 14 })) });
    await forSome(program, async ({ numbersFrom, allFrom, last, late }) => {
      const weeks = [...Array.from({ length: last + 1 }, (_, week) => week), ...(late === null ? [] : [late])];
      const moved = await reportAfter(weeks, numbersFrom, allFrom);
      const movedLast = moved.reviews.findLast(({ to }) => to !== null);
      // The first look is at week 4, and it moves what an even share has to give.
      expect(moved.reviews[0]).toEqual({ week: 4, to: 'numbers', minutes: 4.5 });
      expect(movedLast).toMatchObject({ to: 'numbers' });
      expect(moved.report.review).toEqual(movedLast);
      // The last check can be made up for after the program, and the charts reach as far.
      expect(moved.report.weeks).toBe(Math.max(12, weeks.at(-1)!));

      const still = await reportAfter(weeks, 99, 99);
      expect(still.report.review).toEqual(still.reviews.at(-1));
      expect(still.report.review).toMatchObject({ to: null, minutes: 0 });
    }, 2);
  });

  it('counts at most five minutes for a question that was left open', async () => {
    const took = fc.integer({ min: 0, max: 100_000 });
    await forSome(fc.tuple(took, took), async ([mixed, lesson]) => {
      const user = await newUser();
      const row = { userId: user.id, type: 'syllogism', step: 0, level: 1, seed: 0, choice: 0, isRight: true, answeredAt: sql`now()` };
      await web.db.insert(practiceQuestions).values([{ ...row, timeTakenMs: mixed * 1000 }, { ...row, type: 'ordering', timeTakenMs: lesson * 1000, lesson: 'chain' }]);
      expect((await reportOf(user)).areas).toContainEqual({ area: 'logic', planned: 7.5, practiced: Math.floor((Math.min(mixed, 300) + Math.min(lesson, 300)) / 60) });
    }, 10);
  });
});
