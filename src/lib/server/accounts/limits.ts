import type { RateLimits } from '../rate-limit.js';

/** Tries to sign in, right or wrong. All visitors together stay far below what guessing a password takes, and it takes many addresses to use up everyone's tries. */
export const signInRate: RateLimits = { perClient: 20, total: 1000, windowMs: 15 * 60_000 };
