import { expect, type Page, test as base } from '@playwright/test';

/** An id that a request is logged under. */
export const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

type Options = {
  /** Response statuses a test expects, such as 404 on a missing page; any other status of 500 or more fails it. */
  allowedStatuses: number[];
  /** Text of an error a test causes on purpose; any other page or console error fails it. */
  causedError: string | undefined;
};

/** Fails any test whose page throws, logs a console error, loses a request or gets an unexpected error response. */
export const test = base.extend<Options & { browserProblems: string[] }>({
  allowedStatuses: [[], { option: true }],
  causedError: [undefined, { option: true }],
  browserProblems: [
    async ({ page, allowedStatuses, causedError, javaScriptEnabled }, use) => {
      const problems: string[] = [];
      const isCaused = (text: string) => causedError !== undefined && text.includes(causedError);
      page.on('pageerror', error => {
        if (!isCaused(error.message)) problems.push(`page error: ${error.stack ?? error.message}`);
      });
      page.on('console', message => {
        if (message.type() !== 'error' || isCaused(message.text())) return;
        const status = /status of (\d{3})/.exec(message.text())?.[1];
        if (status && allowedStatuses.includes(Number(status))) return;
        problems.push(`console error: ${message.text()} at ${message.location().url}`);
      });
      page.on('requestfailed', request => {
        // A browser without JavaScript drops every script by design.
        if (!javaScriptEnabled && request.resourceType() === 'script') return;
        problems.push(`request failed: ${request.method()} ${request.url()} ${request.failure()?.errorText}`);
      });
      page.on('response', response => {
        if (response.status() >= 400 && !allowedStatuses.includes(response.status())) {
          problems.push(`response ${response.status()}: ${response.request().method()} ${response.url()}`);
        }
      });
      await use(problems);
      expect(problems).toEqual([]);
    },
    { auto: true }
  ]
});

export { expect };
