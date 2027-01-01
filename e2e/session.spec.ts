import { join } from './account.js';
import { expect, test } from './fixtures.js';
import { checkAny } from './inputs.js';

test('a session comes after the first check, leads to practice and back, and goes on after a reload', async ({ page }) => {
  test.setTimeout(180_000);
  await join(page);
  await expect(page.getByRole('button', { name: 'Start today’s session' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Go to your first check' }).click();
  await page.getByRole('button', { name: 'Start the check' }).click();
  for (let place = 1; place <= 100; place++) {
    await expect(page.getByText(`Question ${place} of 100`, { exact: true })).toBeVisible();
    await checkAny(page.getByRole('radio'));
    await page.getByRole('button', { name: place === 100 ? 'Finish the check' : 'Next question' }).click();
  }
  await expect(page).toHaveURL('/checks');

  await page.getByRole('link', { name: 'IQ Training App' }).click();
  const start = page.getByRole('button', { name: 'Start today’s session' });
  await start.click();
  const lesson = (await page.getByRole('link', { name: 'Start your lesson' }).getAttribute('href'))!;
  const mixed = page.getByRole('listitem').filter({ hasText: 'Mixed problems' });
  await expect(mixed).toContainText('0 of 15 minutes done');
  await expect(start).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  const asked: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/practice')) asked.push(request.url());
  });
  const practice = mixed.getByRole('link', { name: 'Practice mixed problems' });
  await practice.hover();
  // Loading ahead would start the clock of a question. It begins once the pointer has rested on a link for 20 ms.
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await practice.click();
  await checkAny(page.getByRole('radio'));
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await page.getByRole('link', { name: 'Back to today’s session' }).click();
  await expect(page).toHaveURL('/');
  await page.reload();
  await expect(start).toHaveCount(0);

  const words: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/words')) words.push(request.url());
  });
  const vocabulary = page.getByRole('listitem').filter({ hasText: 'Vocabulary' });
  await expect(vocabulary).toContainText('0 of 5 minutes done');
  const review = vocabulary.getByRole('link', { name: 'Review words' });
  await review.hover();
  await page.waitForTimeout(500);
  expect(words).toEqual([]);
  await review.click();
  await expect(page).toHaveURL('/words');
  await checkAny(page.getByRole('radio'));
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page.getByText('Vocabulary: 0 of 5 minutes done')).toBeVisible();
  words.length = 0;
  await page.getByRole('link', { name: 'Next word' }).hover();
  await page.waitForTimeout(500);
  expect(words).toEqual([]);
  await page.getByRole('link', { name: 'Back to today’s session' }).click();
  await expect(page).toHaveURL('/');

  const experimental = page.getByRole('listitem').filter({ hasText: 'Experimental slot' });
  await expect(experimental).toContainText('0 of 10 minutes done');
  const drawn: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/exercise')) drawn.push(request.url());
  });
  const exercise = experimental.getByRole('link', { name: 'Go to the exercise' });
  await exercise.hover();
  await page.waitForTimeout(500);
  expect(drawn).toEqual([]);
  const isNBack = (await experimental.textContent())!.includes('Harder n-back');
  await exercise.click();
  await expect(page).toHaveURL(isNBack ? '/exercise/n-back' : '/exercise/relational');
  await expect(page.getByRole('button', { name: isNBack ? 'Start the round' : 'Submit answer' })).toBeVisible();

  // The lesson of the session is the one that the lessons page names as the next.
  await page.goto('/lessons');
  await expect(page.getByRole('link', { name: /^Next: / })).toHaveAttribute('href', lesson);
});
