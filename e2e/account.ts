import { expect, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promisify } from 'node:util';

export const PASSWORD = 'a long enough password';
export const newEmail = () => `${randomUUID()}@example.com`;

/** Runs the invite command of the build, as its operator would. Needs ORIGIN and DATABASE_URL of the running app. */
export const runInvite = (...args: string[]) => promisify(execFile)(process.execPath, ['build/cli/invite.js', ...args]);

/** The link that the command prints for this address. */
export async function inviteLink(email: string): Promise<string> {
  const { stdout } = await runInvite(email);
  const link = /^https?:\S+$/m.exec(stdout)?.[0];
  if (!link) throw new Error(`The invite command printed no link: ${stdout}`);
  return link;
}

/** Opens an invite, chooses the password and ends up signed in on the home page. */
export async function join(page: Page, email = newEmail(), password = PASSWORD): Promise<string> {
  await page.goto(await inviteLink(email));
  await page.getByLabel('New password', { exact: true }).fill(password);
  const again = page.getByLabel('New password again');
  await again.fill(password);
  await expect(page.getByRole('button', { name: 'Save and sign in' })).toBeEnabled();
  // A click would leave the pointer resting on whatever link the next page has there, which starts loading it.
  await again.press('Enter');
  await page.waitForURL('/');
  // The pointer would stay where the button was. A link of the home page can lie there, and would load ahead while the test goes elsewhere.
  await page.mouse.move(0, 0);
  return email;
}
