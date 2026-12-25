import { redirect } from '@sveltejs/kit';
import { forget, SESSION_COOKIE } from '#lib/server/accounts/request.js';
import { endSession } from '#lib/server/accounts/sessions.js';
import { webDatabase } from '#lib/server/db/web.js';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = async event => {
  const token = event.cookies.get(SESSION_COOKIE);
  if (token !== undefined) {
    await endSession(webDatabase().db, event.locals.log, token);
    forget(event);
  }
  redirect(303, '/sign-in');
};
