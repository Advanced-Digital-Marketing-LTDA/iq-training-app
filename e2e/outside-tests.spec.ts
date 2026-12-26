import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from './account.js';
import { expect, test } from './fixtures.js';

test('a result of an outside test is saved, corrected and removed, and the report counts it', async ({ page }) => {
  await join(page);
  await page.getByRole('link', { name: 'Progress' }).click();
  await page.getByRole('link', { name: 'Add the result' }).click();
  await expect(page).toHaveURL('/outside-tests');
  const save = async (score: string) => {
    await page.getByLabel('Test', { exact: true }).selectOption('WAIS-IV');
    await page.getByLabel('Day you took it').fill('2026-03-01');
    await page.getByLabel('Full scale score').fill(score);
    await page.getByRole('button', { name: 'Save result' }).click();
  };
  const results = page.getByRole('listitem').filter({ hasText: 'WAIS-IV, Mar 1, 2026' });
  await save('119');
  await expect(page.getByRole('status').filter({ hasText: 'Saved.' })).toBeVisible();
  await expect(results).toHaveCount(1);
  await save('180');
  await expect(page.getByRole('alert')).toContainText('from 40 to 160');
  await save('121');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(results).toHaveCount(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const { stdout } = await promisify(execFile)(process.execPath, ['build/cli/report.js']);
  expect(stdout).toMatch(/Level at the first check: \d+ of the 100 people needed\./);

  await page.getByRole('button', { name: 'Remove WAIS-IV, Mar 1, 2026' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Removed.' })).toBeVisible();
  await expect(results).toHaveCount(0);
});
