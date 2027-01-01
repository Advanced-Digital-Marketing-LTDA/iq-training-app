import type { Page } from '@playwright/test';
import { randomInt } from 'node:crypto';
import { sayDay, sayDuration } from '../src/lib/progress/words.js';
import { takeProgram } from '../src/lib/server/testing/program.js';
import { dayOf, daysAfter } from '../src/lib/server/habits/weeks.js';
import { join } from './account.js';
import { expect, test } from './fixtures.js';
import { oneOf } from './inputs.js';
import { storeFor } from './store.js';

const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

test('a program of 12 weeks fits the screen, with sleep and exercise under the same weeks as the score', async ({ page }) => {
  test.setTimeout(90_000);
  await storeFor(await join(page), takeProgram);
  await page.setViewportSize({ width: 320 + randomInt(1600), height: 800 });
  await page.getByRole('link', { name: 'Progress' }).click();
  await expect(page.getByText('Your score is going up')).toBeVisible();
  const score = page.getByRole('region', { name: 'Chart of your checks' });
  await expect(score.locator('circle')).toHaveCount(13);
  const middle = async (of: ReturnType<typeof page.locator>) => {
    const box = (await of.boundingBox())!;
    return box.x + box.width / 2;
  };
  for (const name of ['Chart: Hours of sleep a night', 'Chart: Minutes of exercise a day']) {
    const bars = page.getByRole('region', { name }).locator('path');
    await expect(bars).toHaveCount(12);
    for (let week = 0; week < 12; week++) expect(Math.abs((await middle(bars.nth(week))) - (await middle(score.locator('circle').nth(week))))).toBeLessThan(2);
  }
  expect(await fitsTheScreen(page)).toBe(true);
});

/** A night's sleep in hours and a day's exercise in minutes, as they are typed. */
const anyLog = () => ({ sleep: randomInt(97) / 4, exercise: randomInt(1441) });

test.describe('where the day can be another one than on the server', () => {
  const sides = {
    east: ['Pacific/Kiritimati', 'Australia/Eucla', 'Asia/Tokyo', 'Asia/Kathmandu'],
    west: ['Pacific/Pago_Pago', 'America/Los_Angeles', 'America/St_Johns', 'America/Sao_Paulo']
  };
  for (const [side, zones] of Object.entries(sides)) {
    test.describe(`${side} of the server`, () => {
      // Chosen for each test, and named in its report.
      test.use({ timezoneId: async ({}, use) => use(oneOf(zones)) });

      test('the log is for the day of the user, and comes back to be corrected', async ({ page, timezoneId }) => {
        test.info().annotations.push({ type: 'time zone', description: timezoneId });
        await join(page);
        await page.getByRole('link', { name: 'Progress' }).click();
        const day = await page.evaluate(() => {
          const now = new Date();
          return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
        });
        await expect(page.getByLabel('Day', { exact: true })).toHaveValue(day);
        const [sleep, exercise] = [page.getByLabel('Sleep that night, in hours'), page.getByLabel('Exercise that day, in minutes')];
        const put = async (log: ReturnType<typeof anyLog>) => {
          await sleep.fill(String(log.sleep));
          await exercise.fill(String(log.exercise));
        };
        /** The table shows the log of a day as it was typed. */
        const shows = (on: string, log: ReturnType<typeof anyLog>) =>
          expect(page.getByRole('row').filter({ hasText: sayDay(on) }).getByRole('cell')).toHaveText([sayDuration(log.sleep * 60), sayDuration(log.exercise)]);
        const saved = page.getByRole('status').filter({ hasText: 'Saved.' });
        const save = page.getByRole('button', { name: 'Save sleep and exercise' });
        const first = anyLog();
        await put(first);
        await save.click();
        await expect(saved).toBeVisible();
        await shows(day, first);
        await page.reload();
        await expect(sleep).toHaveValue(String(first.sleep));
        const corrected = { ...first, exercise: (first.exercise + 1 + randomInt(1440)) % 1441 };
        await exercise.fill(String(corrected.exercise));
        await exercise.press('Enter');
        await shows(day, corrected);
        await expect(saved).toBeVisible();

        // Another day has values of its own, and what was typed stays when the day is corrected.
        // A log can be made up for a week back.
        const other = daysAfter(day, -1 - randomInt(6));
        const second = anyLog();
        await page.getByLabel('Day', { exact: true }).fill(other);
        await expect(saved).toHaveCount(0);
        await expect(sleep).toHaveValue('');
        await put(second);
        await page.getByLabel('Day', { exact: true }).fill(day);
        await expect(sleep).toHaveValue(String(second.sleep));
        await page.getByLabel('Day', { exact: true }).fill(other);
        await save.click();
        await shows(other, second);
        await page.getByLabel('Day', { exact: true }).fill(day);
        await expect(sleep).toHaveValue(String(corrected.sleep));
        await expect(exercise).toHaveValue(String(corrected.exercise));
        expect(await fitsTheScreen(page)).toBe(true);
      });

      test('what was put in before the page is ready stays', async ({ page, timezoneId }) => {
        test.info().annotations.push({ type: 'time zone', description: timezoneId });
        await join(page);
        const ready = Promise.withResolvers<void>();
        await page.route('**/*.js', async route => {
          await ready.promise;
          await route.continue();
        });
        await page.goto('/progress', { waitUntil: 'commit' });
        const fields = [page.getByLabel('Day', { exact: true }), page.getByLabel('Sleep that night, in hours'), page.getByLabel('Exercise that day, in minutes')];
        const log = anyLog();
        const values = [daysAfter(dayOf(new Date()), -2 - randomInt(5)), String(log.sleep), String(log.exercise)];
        for (const [i, field] of fields.entries()) await field.fill(values[i]!);
        // Without the time zone the log could land on the wrong day, so it can't be sent yet.
        const save = page.getByRole('button', { name: 'Save sleep and exercise' });
        await expect(page.getByRole('button', { name: 'Getting ready…' })).toBeDisabled();
        ready.resolve();
        await expect(save).toBeEnabled();
        const offset = await page.evaluate(() => -new Date().getTimezoneOffset());
        await expect(page.locator('[name=offset]')).toHaveValue(String(offset));
        for (const [i, field] of fields.entries()) await expect(field).toHaveValue(values[i]!);
      });
    });
  }
});
