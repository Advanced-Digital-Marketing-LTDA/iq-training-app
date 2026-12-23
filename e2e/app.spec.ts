import { expect, test } from './fixtures.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

test('home page loads and fits the viewport', async ({ page }) => {
  const response = await page.goto('/', { waitUntil: 'networkidle' });
  expect(response?.status()).toBe(200);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('every response carries its own v4 request id', async ({ request }) => {
  const first = (await request.get('/')).headers()['x-request-id'];
  const second = (await request.get('/')).headers()['x-request-id'];
  expect(first).toMatch(UUID_V4);
  expect(second).toMatch(UUID_V4);
  expect(second).not.toBe(first);
});

test.describe('missing page', () => {
  test.use({ allowedStatuses: [404] });

  test('returns 404, shows the request id it was logged under, and its link goes home without reloading the page', async ({ page }) => {
    const response = await page.goto('/not-a-page', { waitUntil: 'networkidle' });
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

test('health endpoint answers ok without caching', async ({ request }) => {
  const response = await request.get('/healthz');
  expect(response.status()).toBe(200);
  expect(response.headers()['cache-control']).toBe('no-store');
  expect((await response.text()).trim()).toBe('ok');
});

test('build marker reports the deployed commit', async ({ request }) => {
  const expected = process.env.EXPECTED_COMMIT;
  if (!expected) throw new Error('Set EXPECTED_COMMIT to the commit the image was built from');
  const response = await request.get('/build.json');
  expect(response.status()).toBe(200);
  expect(await response.json()).toEqual({ commit: expected });
});

test('robots.txt blocks every crawler from the whole site until public pages are ready', async ({ request }) => {
  const response = await request.get('/robots.txt');
  expect(response.status()).toBe(200);
  const rules = (await response.text())
    .split('\n')
    .map(line => line.replace(/#.*/, '').trim())
    .filter(Boolean)
    .map(line => line.split(':').map(part => part.trim()));
  expect(rules).toEqual([
    ['User-agent', '*'],
    ['Disallow', '/']
  ]);
});

test.describe('uncaught browser errors', () => {
  test.use({ causedError: 'caused by the test' });

  test('a thrown error and a rejected promise each reach the server once, in full', async ({ page }) => {
    const reports: { message: string; status: number }[] = [];
    page.on('response', response => {
      if (response.url().endsWith('/api/client-errors')) reports.push({ message: response.request().postDataJSON().message, status: response.status() });
    });
    await page.goto('/', { waitUntil: 'networkidle' });
    await page.evaluate(() => {
      setTimeout(() => { throw new Error('thrown, caused by the test 日本語'); });
      setTimeout(() => void Promise.reject(new Error('rejected, caused by the test')));
    });
    await expect.poll(() => reports.length).toBe(2);
    await page.waitForLoadState('networkidle');
    expect(reports.sort((a, b) => a.message.localeCompare(b.message))).toEqual([
      { message: 'rejected, caused by the test', status: 204 },
      { message: 'thrown, caused by the test 日本語', status: 204 }
    ]);
  });
});
