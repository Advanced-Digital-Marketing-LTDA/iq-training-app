import { eq } from 'drizzle-orm';
import { connect } from '../src/lib/server/db/client.js';
import { users } from '../src/lib/server/db/schema.js';
import { captureLogs } from '../src/lib/server/testing/log-capture.js';
import { takeProgram } from '../src/lib/server/testing/program.js';
import { join } from './account.js';
import { expect, test } from './fixtures.js';

/** Stores a whole program for the user, through the app's own code. */
async function storeProgram(email: string) {
  const { logger } = captureLogs();
  const { pool, db } = connect(process.env.DATABASE_URL!, logger, { applicationName: 'iqtraining-e2e', max: 2 });
  try {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    await takeProgram(db, logger, user!.id);
  } finally {
    await pool.end();
  }
}

test('a program of 12 weeks fits the screen, with sleep and exercise under the same weeks as the score', async ({ page }) => {
  test.setTimeout(90_000);
  await storeProgram(await join(page));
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
    for (const week of [0, 5, 11]) expect(Math.abs((await middle(bars.nth(week))) - (await middle(score.locator('circle').nth(week))))).toBeLessThan(2);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test.describe('where the day is another one than on the server', () => {
  const zones = [['Pacific/Kiritimati', '840'], ['Pacific/Pago_Pago', '-660']] as const;
  for (const [timezoneId, offset] of zones) {
    test.describe(timezoneId, () => {
      test.use({ timezoneId });

      test('the log is for the day of the user, and comes back to be corrected', async ({ page }) => {
        await join(page);
        await page.getByRole('link', { name: 'Progress' }).click();
        const day = await page.evaluate(() => {
          const now = new Date();
          return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(part => String(part).padStart(2, '0')).join('-');
        });
        await expect(page.getByLabel('Day', { exact: true })).toHaveValue(day);
        const [sleep, exercise] = [page.getByLabel('Sleep that night, in hours'), page.getByLabel('Exercise that day, in minutes')];
        await sleep.fill('7.5');
        await exercise.fill('25');
        await page.getByRole('button', { name: 'Save sleep and exercise' }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
        await expect(page.getByRole('row').filter({ hasText: '7 h 30 min' })).toContainText('25 min');
        await page.reload();
        await expect(sleep).toHaveValue('7.5');
        await exercise.fill('40');
        await exercise.press('Enter');
        await expect(page.getByRole('row').filter({ hasText: '7 h 30 min' })).toContainText('40 min');
        await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();

        // Another day has values of its own, and what was typed stays when the day is corrected.
        const other = new Date(Date.parse(day) - 24 * 3_600_000).toISOString().slice(0, 10);
        await page.getByLabel('Day', { exact: true }).fill(other);
        await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toHaveCount(0);
        await expect(sleep).toHaveValue('');
        await sleep.fill('6');
        await exercise.fill('10');
        await page.getByLabel('Day', { exact: true }).fill(day);
        await expect(sleep).toHaveValue('6');
        await page.getByLabel('Day', { exact: true }).fill(other);
        await page.getByRole('button', { name: 'Save sleep and exercise' }).click();
        await expect(page.getByRole('row').filter({ hasText: '6 h' })).toContainText('10 min');
        await page.getByLabel('Day', { exact: true }).fill(day);
        await expect(sleep).toHaveValue('7.5');
        await expect(exercise).toHaveValue('40');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      });

      test('what was put in before the page is ready stays', async ({ page }) => {
        await join(page);
        const ready = Promise.withResolvers<void>();
        await page.route('**/*.js', async route => {
          await ready.promise;
          await route.continue();
        });
        await page.goto('/progress', { waitUntil: 'commit' });
        const fields = [page.getByLabel('Day', { exact: true }), page.getByLabel('Sleep that night, in hours'), page.getByLabel('Exercise that day, in minutes')];
        const values = [new Date(Date.now() - 3 * 24 * 3_600_000).toISOString().slice(0, 10), '6.5', '15'];
        for (const [i, field] of fields.entries()) await field.fill(values[i]!);
        // Without the time zone the log could land on the wrong day, so it can't be sent yet.
        const save = page.getByRole('button', { name: 'Save sleep and exercise' });
        await expect(page.getByRole('button', { name: 'Getting ready…' })).toBeDisabled();
        ready.resolve();
        await expect(save).toBeEnabled();
        await expect(page.locator('[name=offset]')).toHaveValue(offset);
        for (const [i, field] of fields.entries()) await expect(field).toHaveValue(values[i]!);
      });
    });
  }
});
