import { randomInt } from 'node:crypto';
import { join } from './account.js';
import { expect, test } from './fixtures.js';
import { checkAny, checkOther } from './inputs.js';

test('words are asked one after the other, and explained after each answer', async ({ page }) => {
  await join(page);
  const asked: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/words')) asked.push(request.url());
  });
  const link = page.getByRole('link', { name: 'Vocabulary' });
  await link.hover();
  // Loading ahead would start the clock of the word. It begins once the pointer has rested on a link for 20 ms.
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await link.click();
  await expect(page).toHaveURL('/words');

  const seen = new Set<string>();
  // One of them is “I don’t know”, the last answer.
  for (const choice of [randomInt(4), 4, randomInt(4)]) {
    const title = page.getByRole('heading', { level: 1 });
    const word = (await title.textContent())!.split(' (')[0]!;
    seen.add(word);
    await expect(page.getByRole('radio')).toHaveCount(5);
    await page.getByRole('radio').nth(choice).check();
    const label = (await page.locator('label').nth(choice).textContent())!.trim();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page).toHaveURL(/\/words\/\d+$/);
    const answers = page.getByRole('list', { name: 'Answers' }).getByRole('listitem');
    await expect(answers.filter({ hasText: 'Right answer' })).toContainText(`${word}: `);
    if (choice === 4) {
      await expect(answers.filter({ hasText: 'Your answer' })).toHaveCount(0);
      await expect(title).toHaveText('A word to learn');
      await expect(page.getByText('This word is due again 5 minutes after your answer.')).toBeVisible();
    } else {
      const own = answers.filter({ hasText: 'Your answer' });
      await expect(own).toContainText(label);
      const isRight = (await own.textContent())!.trim().startsWith(`${word}: `);
      await expect(title).toHaveText(isRight ? 'Right' : 'Wrong');
      await expect(answers.filter({ hasText: 'Right answer, Your answer' })).toHaveCount(isRight ? 1 : 0);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('link', { name: 'Next word' }).click();
    await expect(page).toHaveURL('/words');
  }
  expect(seen.size).toBe(3);
  const notice = page.waitForResponse(/open-english-wordnet/);
  await page.getByRole('link', { name: 'License notice' }).click();
  expect((await notice).status()).toBe(200);
});

test('an answer that was changed in another tab leads to the first one', async ({ page, context }) => {
  await join(page);
  await page.goto('/words');
  const other = await context.newPage();
  await other.goto('/words');
  const first = await checkAny(page.getByRole('radio'));
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page).toHaveURL(/\/words\/\d+$/);
  await checkOther(other.getByRole('radio'), first);
  await other.getByRole('button', { name: 'Submit answer' }).click();
  await expect(other.getByRole('alert')).toContainText('You already answered this question.');
  await other.getByRole('link', { name: 'See your answer' }).click();
  await expect(other).toHaveURL(page.url());
});
