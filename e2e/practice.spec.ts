import type { Page } from '@playwright/test';
import { randomInt } from 'node:crypto';
import * as fc from 'fast-check';
import { anyPassword } from '../src/lib/server/testing/arbitraries.js';
import { inviteLink, join, newEmail, runInvite } from './account.js';
import { expect, test } from './fixtures.js';
import { anyOf, checkAny, oneOf } from './inputs.js';
import { brokenProxy } from './proxy.js';

const signIn = async (page: Page, email: string, password: string) => {
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
};

const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
/** The same address as someone else might type it. */
const typed = (email: string) => [...email].map(letter => (randomInt(2) ? letter.toUpperCase() : letter)).join('');

test('an invited person chooses a password, signs out and signs in again', async ({ page }) => {
  const password = await anyOf(anyPassword);
  const email = await join(page, newEmail(), password);
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/sign-in');
  expect(await page.context().cookies()).toEqual([]);
  await page.goto('/practice');
  await expect(page).toHaveURL('/sign-in');
  await signIn(page, typed(email), password);
  await expect(page).toHaveURL('/');
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await expect(page).toHaveURL('/practice');
});

test.describe('a wrong password', () => {
  test.use({ allowedStatuses: [400] });

  test('keeps the visitor on the page, says so and keeps the address', async ({ page }) => {
    const email = newEmail();
    await page.goto('/sign-in');
    await signIn(page, email, await anyOf(anyPassword));
    await expect(page.getByRole('alert')).toHaveText('The email address or password is wrong');
    await expect(page.getByLabel('Email address')).toHaveValue(email);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});

test.describe('a broken proxy in front of the app', () => {
  test.use({ causedError: 'Invalid URL' });

  test('leaves the sign-in form ready to be sent again', async ({ page }) => {
    const proxy = await brokenProxy('/sign-in');
    await page.goto(new URL('/sign-in', proxy.origin).href);
    await signIn(page, newEmail(), await anyOf(anyPassword));
    await expect.poll(proxy.broken).toBe(1);
    await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled();
    await page.close();
    await proxy.close();
  });
});

test('the invite command makes no link without exactly one email address', async () => {
  const notAnAddress = fc.stringMatching(/^[a-z0-9 ._]{0,20}$/);
  const anAddress = fc.uuid().map(id => `${id}@example.com`);
  const wrong = fc.oneof(fc.constant([]), fc.tuple(notAnAddress), fc.array(anAddress, { minLength: 2, maxLength: 4 }), fc.tuple(anAddress, notAnAddress));
  for (const args of await fc.sample(wrong, { numRuns: 6 })) {
    await expect(runInvite(...args), JSON.stringify(args)).rejects.toMatchObject({ code: 1, stdout: expect.not.stringContaining('/set-password') });
  }
});

test.describe('a link that was replaced', () => {
  test.use({ allowedStatuses: [410] });

  test('is refused with a reason, and only the newest one works', async ({ page }) => {
    const email = newEmail();
    const links = [await inviteLink(email)];
    expect((await page.goto(links[0]!))?.status()).toBe(200);
    for (let i = randomInt(3); i >= 0; i--) links.push(await inviteLink(email));
    for (const link of links.slice(0, -1)) {
      expect((await page.goto(link))?.status()).toBe(410);
      await expect(page.getByText('This link has expired or was already used. Ask for a new one.')).toBeVisible();
    }
    expect((await page.goto(links.at(-1)!))?.status()).toBe(200);
  });
});

test('practice shows every type of question on this screen, explains each answer and moves on', async ({ page }) => {
  await join(page);
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  // Four rounds of the four areas bring all ten types. The next area depends on how long the answers took, so some take a few questions more.
  const tasks = new Set<string>();
  for (let i = 0; i < 32 && tasks.size < 10; i++) {
    await expect(page.getByRole('radio').first()).toBeVisible();
    expect(await fitsTheScreen(page)).toBe(true);
    const task = await page.getByRole('heading', { level: 1 }).innerText();
    tasks.add(task);
    const picked = await checkAny(page.getByRole('radio'));
    await page.getByRole('button', { name: 'Submit answer' }).click();

    await expect(page).toHaveURL(/\/practice\/\d+$/);
    expect(await fitsTheScreen(page)).toBe(true);
    const verdict = await page.getByRole('heading', { level: 1 }).innerText();
    const own = page.getByRole('list', { name: 'Answers' }).getByRole('listitem').nth(picked);
    await expect(page.getByRole('list', { name: 'Answers' }).getByText('Right answer')).toHaveCount(1);
    if (verdict === 'Right') await expect(own).toContainText('Right answer, Your answer');
    else {
      expect(verdict).toBe('Wrong');
      await expect(own).toContainText('Your answer');
      await expect(own).not.toContainText('Right answer');
      const rules = page.getByRole('heading', { name: /rule/ });
      const isOne = (await rules.innerText()) === 'The rule you missed';
      expect((await rules.locator('+ ul > li').count()) === 1).toBe(isOne);
    }
    await expect(page.getByRole('heading', { name: task })).toBeVisible();
    await page.getByRole('link', { name: 'Next question' }).click();
    await expect(page).toHaveURL('/practice');
  }
  expect(tasks.size).toBe(10);
});

test('practice comes back to the same question after leaving it', async ({ page }) => {
  await join(page);
  await page.goto('/practice');
  const question = () => page.locator('input[name=question]').inputValue();
  const open = await question();
  // Each page is left only when it has loaded all it asks for.
  for (let i = randomInt(4); i >= 0; i--) await page.goto(oneOf(['/', '/lessons', '/checks', '/progress', '/outside-tests']), { waitUntil: 'networkidle' });
  await page.goto('/', { waitUntil: 'networkidle' });
  await page.getByRole('link', { name: 'Practice', exact: true }).click();
  await expect(page).toHaveURL('/practice');
  expect(await question()).toBe(open);
  await page.reload();
  expect(await question()).toBe(open);
});

test('pointing at a link to practice does not start a question', async ({ page }) => {
  await join(page);
  await page.goto('/practice');
  await checkAny(page.getByRole('radio'));
  await page.getByRole('button', { name: 'Submit answer' }).click();
  await expect(page).toHaveURL(/\/practice\/\d+$/);
  const asked: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/practice')) asked.push(request.url());
  });
  const hover = async (name: string) => {
    await page.getByRole('link', { name, exact: true }).hover();
    // SvelteKit loads ahead once the pointer has rested on a link for 20 ms, and moving on cancels it, so the pointer has to stay.
    await page.waitForTimeout(500);
  };
  await hover('Next question');
  await page.getByRole('link', { name: 'IQ Training App' }).click();
  await hover('Practice');
  expect(asked).toEqual([]);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a question can be answered', async ({ page }) => {
    await join(page);
    await page.getByRole('link', { name: 'Practice', exact: true }).click();
    await checkAny(page.getByRole('radio'));
    await page.getByRole('button', { name: 'Submit answer' }).click();
    await expect(page).toHaveURL(/\/practice\/\d+$/);
    await expect(page.getByText('Your answer')).toBeVisible();
  });
});

test.describe('another user’s question', () => {
  test.use({ allowedStatuses: [404, 409] });

  test('is not found, and one’s own gives no help before it is answered', async ({ page, browser }) => {
    await join(page);
    await page.goto('/practice');
    const id = await page.locator('input[name=question]').inputValue();
    expect((await page.goto(`/practice/${id}`))?.status()).toBe(409);
    await expect(page.getByText('Answer this question first')).toBeVisible();
    const elsewhere = await browser.newPage();
    await join(elsewhere);
    for (const other of [id, ...(await fc.sample(fc.integer({ min: 2 ** 30, max: 2 ** 31 - 1 }), { numRuns: 3 }))]) {
      expect((await elsewhere.goto(`/practice/${other}`))?.status()).toBe(404);
    }
    await elsewhere.close();
  });
});
