import { createHash, randomBytes } from 'node:crypto';

/** What the database keeps of a token. Tokens are too random to guess from it, so it needs no salt. */
export const hashToken = (token: string): string => createHash('sha256').update(token).digest('base64url');

/** A secret for a link or a cookie. */
export const newToken = (): string => randomBytes(32).toString('base64url');
