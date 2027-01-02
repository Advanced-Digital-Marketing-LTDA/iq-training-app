import * as fc from 'fast-check';
import { expect, test, UUID_V4 } from './fixtures.js';
import { anyOf } from './inputs.js';

const aMissingPath = fc.array(fc.stringMatching(/^[a-z0-9]{8,16}$/), { minLength: 1, maxLength: 3 }).map(parts => `/${parts.join('/')}`);

test('the home page fits the viewport, however wide it is', async ({ page }) => {
  const response = await page.goto('/', { waitUntil: 'networkidle' });
  expect(response?.status()).toBe(200);
  for (const width of await fc.sample(fc.integer({ min: 320, max: 1920 }), { numRuns: 5 })) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `at a width of ${width}`).toBe(true);
  }
});

test('every response of the app carries its own v4 request id', async ({ request }) => {
  const paths = await fc.sample(fc.oneof(fc.constantFrom('/', '/healthz', '/sign-in'), aMissingPath), { numRuns: 8 });
  const ids: (string | undefined)[] = [];
  for (const path of paths) ids.push((await request.get(path)).headers()['x-request-id']);
  for (const id of ids) expect(id).toMatch(UUID_V4);
  expect(new Set(ids).size).toBe(ids.length);
});

test.describe('missing page', () => {
  test.use({ allowedStatuses: [404] });

  test('returns 404, shows the request id it was logged under, and its link goes home without reloading the page', async ({ page }) => {
    const response = await page.goto(await anyOf(aMissingPath), { waitUntil: 'networkidle' });
    expect(response?.status()).toBe(404);
    await expect(page.getByText('Reference:').locator('code')).toHaveText(response?.headers()['x-request-id'] ?? 'missing x-request-id');
    const documentLoads: string[] = [];
    page.on('request', request => {
      if (request.resourceType() === 'document') documentLoads.push(request.url());
    });
    await page.getByRole('link', { name: 'Return home' }).click();
    await expect(page).toHaveURL('/');
    expect(documentLoads).toEqual([]);
  });
});

const aQuery = fc.dictionary(fc.stringMatching(/^[a-z]{1,8}$/), fc.string({ unit: 'grapheme', maxLength: 10 })).map(query => new URLSearchParams(query).toString());

test('the health endpoint answers ok without caching, whatever is asked with it', async ({ request }) => {
  for (const query of await fc.sample(aQuery, { numRuns: 5 })) {
    const response = await request.get(`/healthz?${query}`);
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('no-store');
    expect((await response.text()).trim()).toBe('ok');
  }
});

test('build marker reports the deployed commit', async ({ request }) => {
  const expected = process.env.EXPECTED_COMMIT;
  if (!expected) throw new Error('Set EXPECTED_COMMIT to the commit the image was built from');
  for (const query of await fc.sample(aQuery, { numRuns: 3 })) {
    const response = await request.get(`/build.json?${query}`);
    expect(response.status()).toBe(200);
    expect(await response.json()).toEqual({ commit: expected });
  }
});

test('robots.txt blocks every crawler from the whole site until public pages are ready', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(response.status()).toBe(200);
  const rules = (await response.text())
    .split('\n')
    .map(line => line.replace(/#.*/, '').trim())
    .filter(Boolean)
    .map(line => line.split(':').map(part => part.trim()))
    // The names of fields are read without regard to case.
    .map(([name, value]) => [name!.toLowerCase(), value]);
  const valuesOf = (field: string) => rules.filter(([name]) => name === field).map(([, value]) => value!);
  // One group for all crawlers, with no exception.
  expect(rules.filter(([name]) => name !== 'user-agent' && name !== 'disallow')).toEqual([]);
  expect(valuesOf('user-agent')).toEqual(['*']);
  for (const path of await fc.sample(fc.webPath().map(path => path || '/'), { numRuns: 30 })) {
    expect(valuesOf('disallow').some(start => start !== '' && path.startsWith(start)), path).toBe(true);
  }
});

test.describe('uncaught browser errors', () => {
  test.use({ causedError: 'caused by the test' });

  test('every thrown error and rejected promise reaches the server once, in full', async ({ page }) => {
    const reports: { message: string; status: number }[] = [];
    page.on('response', response => {
      if (response.url().endsWith('/api/client-errors')) reports.push({ message: response.request().postDataJSON().message, status: response.status() });
    });
    await page.goto('/', { waitUntil: 'networkidle' });
    const raised = await anyOf(fc.array(fc.record({ isThrown: fc.boolean(), text: fc.string({ unit: 'grapheme', maxLength: 30 }) }), { minLength: 1, maxLength: 4 }));
    const errors = raised.map(({ isThrown, text }, i) => ({ isThrown, message: `caused by the test ${i} ${text}` }));
    await page.evaluate(all => {
      for (const { isThrown, message } of all) {
        setTimeout(() => {
          if (isThrown) throw new Error(message);
          void Promise.reject(new Error(message));
        });
      }
    }, errors);
    await expect.poll(() => reports.length).toBe(errors.length);
    await page.waitForLoadState('networkidle');
    const byMessage = (a: { message: string }, b: { message: string }) => a.message.localeCompare(b.message);
    expect(reports.sort(byMessage)).toEqual(errors.map(({ message }) => ({ message, status: 204 })).sort(byMessage));
  });
});
