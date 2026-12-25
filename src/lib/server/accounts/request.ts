import { redirect, type RequestEvent } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit/hooks';
import type { Database } from '../db/client.js';
import { withOwnHeaders } from '../request-hooks.js';
import { type Session, sessionUser, type User } from './sessions.js';

export const SESSION_COOKIE = 'session';

/** Finds out who sent each request, for the page and for its log lines. */
export function createSessionHandle(database: () => Database): Handle {
  return async ({ event, resolve }) => {
    const { locals, cookies } = event;
    const token = cookies.get(SESSION_COOKIE);
    locals.user = token === undefined ? null : await sessionUser(database(), token);
    if (token !== undefined && !locals.user) {
      locals.log.debug('Session has ended');
      forget(event);
    }
    if (!locals.user) return resolve(event);
    locals.log = locals.log.child({ userId: locals.user.id });
    const response = withOwnHeaders(await resolve(event));
    response.headers.set('cache-control', 'private, no-store');
    return response;
  };
}

export function keepSignedIn({ cookies, url }: Pick<RequestEvent, 'cookies' | 'url'>, { token, expiresAt }: Session): void {
  cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure: url.protocol === 'https:', expires: expiresAt });
}

export function forget({ cookies }: Pick<RequestEvent, 'cookies'>): void {
  cookies.delete(SESSION_COOKIE, { path: '/' });
}

/** The signed-in user. Anyone else is sent to sign in. */
export function requireUser({ user }: App.Locals): User {
  return user ?? redirect(303, '/sign-in');
}
