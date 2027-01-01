import pg from 'pg';
import type { Page } from '@playwright/test';
import { randomInt } from 'node:crypto';
import { join } from './account.js';
import { expect, test, UUID_V4 } from './fixtures.js';
import { checkAny } from './inputs.js';

/** Puts the user in a session with this exercise. Which one a session gets depends on how many users came before. */
async function startSessionWith(email: string, exercise: 'n-back' | 'relational') {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const { rowCount } = await client.query('insert into training_sessions (user_id, exercise) select id, $2 from users where email = $1', [email, exercise]);
    expect(rowCount).toBe(1);
  } finally {
    await client.end();
  }
}

const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

/** The place and the letter of the square on the screen. */
async function squareOn(page: Page) {
  const cells = await page.locator('.cell').allTextContents();
  const place = cells.findIndex(text => text !== '');
  return { place, letter: cells[place] };
}

test('a round of n-back that is played well finds all matches and leads to a harder one', async ({ page }) => {
  await startSessionWith(await join(page), 'n-back');
  await page.goto('/exercise/n-back');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Harder n-back: 2 back');
  const start = page.getByRole('button', { name: 'Start the round' });
  await expect(start).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await start.click();
  await expect(page.getByText('Get ready')).toBeFocused();
  // Too early to match anything, so it does not count.
  await page.keyboard.press('a');
  await page.clock.runFor(1600);

  const seen: { place: number; letter: string | undefined }[] = [];
  const [samePlace, sameLetter] = [page.getByRole('button', { name: 'Same place' }), page.getByRole('button', { name: 'Same letter' })];
  const said = page.getByRole('main').getByRole('status');
  const looksAt = randomInt(22);
  for (let trial = 0; trial < 22; trial++) {
    await expect(page.getByText(`${trial + 1} of 22`, { exact: true })).toBeVisible();
    const square = await squareOn(page);
    expect(square.place).toBeGreaterThanOrEqual(0);
    const before = seen.at(-2);
    seen.push(square);
    // Whoever hears the page is told the same as whoever sees it.
    await expect(said).toHaveText(`Row ${Math.floor(square.place / 3) + 1}, column ${(square.place % 3) + 1}: ${square.letter}`);
    if (!before) {
      await expect(samePlace).toBeDisabled();
      await page.keyboard.press('a');
    }
    // A shortcut of the browser is not a press.
    if (before && before.letter !== square.letter) await page.keyboard.press('Alt+l');
    // The keys and the buttons both count, and pressing twice is the same as once.
    if (before?.place === square.place) {
      await page.keyboard.press('a');
      await samePlace.click();
      await expect(samePlace).toHaveAttribute('aria-pressed', 'true');
    }
    await page.clock.runFor(600);
    expect((await squareOn(page)).place).toBe(-1);
    // Emptied in between, so that a square that comes twice in a row is said twice.
    await expect(said).toBeEmpty();
    if (before?.letter === square.letter) await (randomInt(2) ? sameLetter.click() : page.keyboard.press('l'));
    if (trial === looksAt) expect(await fits(page)).toBe(true);
    if (trial === 21) await page.clock.resume();
    await page.clock.runFor(1900);
  }
  await expect(page).toHaveURL(/\/exercise\/n-back\/\d+$/);
  await expect(page.getByRole('listitem').filter({ hasText: 'All 6 matches found, no wrong presses' })).toHaveCount(2);
  await expect(page.getByText('The next round is harder.')).toBeVisible();
  await expect(page.getByText('Its results don’t count toward your score.')).toBeVisible();
  await page.getByRole('link', { name: 'Next round' }).click();
  await expect(start).toBeVisible();
});

/** Starts a round on a clock that the test moves, and lets it run for some of its time. */
async function startRound(page: Page) {
  await startSessionWith(await join(page), 'n-back');
  await page.goto('/exercise/n-back');
  await expect(page.getByRole('button', { name: 'Start the round' })).toBeVisible();
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.getByRole('button', { name: 'Start the round' }).click();
  await expect(page.getByText('Get ready')).toBeFocused();
  // Somewhere between the start and the last squares.
  await page.clock.runFor(randomInt(45_000));
}

test('a round stops when the page is hidden, and a new one can start', async ({ page }) => {
  await startRound(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.getByRole('alert')).toContainText('The round stopped');
  await page.getByRole('button', { name: 'Get a new round' }).click();
  await expect(page.getByRole('button', { name: 'Start the round' })).toBeVisible();
});

test('a round stops when the device went past a square', async ({ page }) => {
  await startRound(page);
  // Two squares' time or more, so that at least one never showed.
  await page.clock.fastForward(5000 + randomInt(3_600_000));
  await expect(page.getByRole('alert')).toContainText('your device paused it');
});

test.describe('without a connection at the end', () => {
  test.use({ causedError: 'ERR_INTERNET_DISCONNECTED' });

  test('a round is kept and can be sent again', async ({ page, browserProblems }) => {
    await startSessionWith(await join(page), 'n-back');
    await page.goto('/exercise/n-back');
    const start = page.getByRole('button', { name: 'Start the round' });
    await expect(start).toBeVisible();
    await page.clock.install();
    await start.click();
    await page.context().setOffline(true);
    await page.clock.runFor(60_000);
    await expect(page.getByRole('alert')).toContainText('The round could not be sent');
    await expect(page.getByRole('alert').locator('code')).toHaveText(UUID_V4);
    // The round and the report about it both fail, and the browser says so for each.
    await expect.poll(() => browserProblems.length).toBe(4);
    expect(browserProblems.splice(0)).toEqual(expect.arrayContaining([expect.stringMatching(/^request failed: POST .*\/exercise\/n-back /), expect.stringMatching(/^request failed: POST .*\/api\/client-errors /)]));
    await page.context().setOffline(false);
    await page.getByRole('button', { name: 'Send the round' }).click();
    await expect(page).toHaveURL(/\/exercise\/n-back\/\d+$/);
    await expect(page.getByRole('listitem').filter({ hasText: '0 of 6 matches found, no wrong presses' })).toHaveCount(2);
  });
});

test('relational questions are explained after each answer', async ({ page }) => {
  await startSessionWith(await join(page), 'relational');
  await page.goto('/exercise/relational');
  const title = page.getByRole('heading', { level: 1 });
  for (let i = 0; i < 3; i++) {
    const question = await title.textContent();
    await expect(page.getByRole('radio')).toHaveCount(3);
    const picked = await checkAny(page.getByRole('radio'));
    const label = (await page.locator('label').nth(picked).textContent())!.trim();
    expect(await fits(page)).toBe(true);
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page).toHaveURL(/\/exercise\/relational\/\d+$/);
    const answers = page.getByRole('list', { name: 'Answers' }).getByRole('listitem');
    await expect(answers.filter({ hasText: 'Your answer' })).toContainText(label);
    const isRight = (await answers.filter({ hasText: 'Right answer' }).textContent())!.includes('Your answer');
    await expect(title).toHaveText(isRight ? 'Right' : 'Wrong');
    await page.getByRole('link', { name: 'Next question' }).click();
    await expect(title).not.toHaveText(question!);
    await expect(page).toHaveURL('/exercise/relational');
  }
  await page.goto('/exercise/n-back');
  await expect(title).toHaveText('Harder n-back is not up now');
  await page.getByRole('link', { name: 'Go to today’s session' }).click();
  await expect(page).toHaveURL('/');
});
