import { expect, type Locator } from '@playwright/test';
import { randomInt } from 'node:crypto';
import * as fc from 'fast-check';

/** One generated value, another in every run. */
export const anyOf = async <T>(arbitrary: fc.Arbitrary<T>): Promise<T> => (await fc.sample(arbitrary, { numRuns: 1 }))[0]!;

/** One of the values, another in every run. */
export const oneOf = <T>(values: readonly T[]): T => values[randomInt(values.length)]!;

/** Checks one of the radio buttons, another in every run, and says which. */
export async function checkAny(radios: Locator): Promise<number> {
  await expect(radios.first()).toBeVisible();
  const picked = randomInt(await radios.count());
  await radios.nth(picked).check();
  return picked;
}

/** Checks a radio button other than this one. */
export async function checkOther(radios: Locator, not: number): Promise<void> {
  await expect(radios.first()).toBeVisible();
  const count = await radios.count();
  await radios.nth((not + 1 + randomInt(count - 1)) % count).check();
}
