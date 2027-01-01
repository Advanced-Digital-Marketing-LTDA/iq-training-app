import { execFile } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { promisify } from 'node:util';
import { OUTSIDE_TEST_LABELS, OUTSIDE_TESTS } from '../src/lib/outside-tests/tests.js';
import { sayFullDay } from '../src/lib/progress/words.js';
import { dayOf, daysAfter } from '../src/lib/server/habits/weeks.js';
import { checkTaker } from '../src/lib/server/testing/checks.js';
import { join } from './account.js';
import { expect, test } from './fixtures.js';
import { oneOf } from './inputs.js';
import { storeFor } from './store.js';

// A score that does not fit is refused.
test.use({ allowedStatuses: [400] });

test('a result of an outside test is saved, corrected and removed, and the report counts it', async ({ page }) => {
  await storeFor(await join(page), (db, logger, userId) => checkTaker(db, logger).takeCheck(userId));
  await page.getByRole('link', { name: 'Progress' }).click();
  await page.getByRole('link', { name: 'Add the result' }).click();
  await expect(page).toHaveURL('/outside-tests');
  // A test that counts toward the match, taken within four weeks of the check.
  const name = oneOf(OUTSIDE_TESTS.filter(own => own !== 'other'));
  const day = daysAfter(dayOf(new Date()), -randomInt(27));
  const save = async (score: number) => {
    await page.getByRole('combobox', { name: 'Test' }).selectOption(name);
    await page.getByLabel('Day you took it').fill(day);
    await page.getByLabel('Full scale score').fill(String(score));
    await page.getByRole('button', { name: 'Save result' }).click();
  };
  const result = `${OUTSIDE_TEST_LABELS[name]}, ${sayFullDay(day)}`;
  const results = page.getByRole('main').getByRole('listitem');
  const saved = page.getByRole('status').filter({ hasText: 'Saved.' });
  await save(40 + randomInt(121));
  await expect(saved).toBeVisible();
  await expect(results).toHaveCount(1);
  await expect(results).toContainText(result);
  // The field takes scores of the other tests, which are higher than these go.
  await save(161 + randomInt(40));
  await expect(page.getByRole('alert')).toContainText('from 40 to 160');
  await expect(saved).toHaveCount(0);
  await save(40 + randomInt(121));
  await expect(saved).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(results).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const { stdout } = await promisify(execFile)(process.execPath, ['build/cli/report.js']);
  // The same test on another device can add one too, but this result is always among them.
  expect(Number(/Level at the first check: (\d+) of the 100 people needed\./.exec(stdout)?.[1])).toBeGreaterThan(0);

  await page.getByRole('button', { name: `Remove ${result}` }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Removed.' })).toBeVisible();
  await expect(results).toHaveCount(0);
});
