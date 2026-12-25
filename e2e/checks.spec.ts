import type { Page } from '@playwright/test';
import { join } from './account.js';
import { expect, test } from './fixtures.js';

const placeOf = (page: Page) => page.getByText(/^Question \d+ of 100$/);
const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

async function startCheck(page: Page) {
  await join(page);
  await page.getByRole('link', { name: 'Go to your first check' }).click();
  await page.getByRole('button', { name: 'Start the check' }).click();
  await expect(page).toHaveURL('/checks/question');
}

test('the first check shows all eight question types, leads straight from one to the next and ends with a starting point', async ({ page }) => {
  test.setTimeout(180_000);
  await startCheck(page);
  const tasks = new Set<string>();
  for (let place = 1; place <= 100; place++) {
    await expect(placeOf(page)).toHaveText(`Question ${place} of 100`);
    tasks.add(await page.getByRole('heading', { level: 1 }).innerText());
    expect(await fitsTheScreen(page)).toBe(true);
    await page.getByRole('radio').nth(place % 4).check();
    await page.getByRole('button', { name: place === 100 ? 'Finish the check' : 'Next question' }).click();
  }
  expect(tasks.size).toBe(8);
  await expect(page).toHaveURL('/checks');
  await expect(page.getByText('Your next check opens in 7 days.')).toBeVisible();
  await expect(page.getByRole('row')).toHaveCount(2);
  expect(await fitsTheScreen(page)).toBe(true);
  await page.goto('/checks/question');
  await expect(page).toHaveURL('/checks');
});

test('a check goes on where it was left', async ({ page }) => {
  await startCheck(page);
  await page.getByRole('radio').first().check();
  await page.getByRole('button', { name: 'Next question' }).click();
  await expect(placeOf(page)).toHaveText('Question 2 of 100');
  await page.getByRole('link', { name: 'Checks', exact: true }).click();
  await expect(page.getByText('You have answered 1 of 100 questions in this check.')).toBeVisible();
  await page.getByRole('link', { name: 'Go on with the check' }).click();
  await expect(placeOf(page)).toHaveText('Question 2 of 100');
});

test.describe('a question answered in another tab', () => {
  test.use({ allowedStatuses: [409] });

  test('keeps its first answer, says so and leads on', async ({ page, context }) => {
    await startCheck(page);
    const other = await context.newPage();
    await other.goto('/checks/question');
    await other.getByRole('radio').first().check();
    await other.getByRole('button', { name: 'Next question' }).click();
    await expect(placeOf(other)).toHaveText('Question 2 of 100');
    await other.close();
    await page.getByRole('radio').nth(1).check();
    await page.getByRole('button', { name: 'Next question' }).click();
    await expect(page.getByRole('alert')).toContainText('You already answered this question.');
    await page.getByRole('link', { name: 'Go on with the check' }).click();
    await expect(placeOf(page)).toHaveText('Question 2 of 100');
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a check can be started and answered', async ({ page }) => {
    await startCheck(page);
    await page.getByRole('radio').first().check();
    await page.getByRole('button', { name: 'Next question' }).click();
    await expect(placeOf(page)).toHaveText('Question 2 of 100');
  });
});
