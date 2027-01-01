import { randomInt } from 'node:crypto';
import { join } from './account.js';
import { expect, test } from './fixtures.js';
import { checkAny } from './inputs.js';

test('a lesson leads from its steps through eight questions, and can be left and taken up again', async ({ page }) => {
  await join(page);
  await page.getByRole('link', { name: 'Lessons', exact: true }).click();
  const lessons = page.getByRole('main').getByRole('listitem').getByRole('link');
  await expect(lessons.first()).toBeVisible();
  const lesson = lessons.nth(randomInt(await lessons.count()));
  const [name, path] = [await lesson.innerText(), (await lesson.getAttribute('href'))!];
  await lesson.click();
  await expect(page).toHaveURL(path);

  const asked: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.includes('/question')) asked.push(request.url());
  });
  const start = page.getByRole('link', { name: 'Start the questions' });
  await start.hover();
  // Loading ahead would start the clock of the question. It begins once the pointer has rested on a link for 20 ms.
  await page.waitForTimeout(500);
  expect(asked).toEqual([]);
  await start.click();

  const steps = page.getByRole('region', { name: 'Go step by step' });
  const leavesAfter = 1 + randomInt(7);
  for (let place = 1; place <= 8; place++) {
    await expect(page).toHaveTitle(`${name}: question ${place} of 8`);
    await expect(steps).toHaveCount(place === 1 ? 1 : 0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await checkAny(page.getByRole('radio'));
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page).toHaveURL(/\/practice\/\d+$/);
    if (place === leavesAfter && place < 8) {
      await page.goto(path);
      await page.getByRole('link', { name: `Go on with question ${place + 1} of 8` }).click();
    } else if (place < 8) {
      await page.getByRole('link', { name: 'Next question' }).click();
    }
  }
  await expect(page.getByRole('link', { name: 'Next question' })).toHaveCount(0);
  await page.getByRole('link', { name: 'See all lessons' }).click();
  await expect(page.getByRole('listitem').filter({ has: page.getByRole('link', { name, exact: true }) })).toContainText(/Finished, \d of 8 right/);
});

test('a missed rule links to its lesson', async ({ page }) => {
  await join(page);
  await page.goto('/practice');
  for (let i = 0; i < 40; i++) {
    await checkAny(page.getByRole('radio'));
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page).toHaveURL(/\/practice\/\d+$/);
    if (await page.getByRole('heading', { name: 'Wrong', exact: true }).count()) break;
    await page.getByRole('link', { name: 'Next question' }).click();
  }
  const link = page.getByRole('link', { name: /^Lesson: / }).first();
  const title = (await link.textContent())!.replace('Lesson: ', '');
  await link.click();
  await expect(page).toHaveURL(/\/lessons\/[a-z-]+$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
});
