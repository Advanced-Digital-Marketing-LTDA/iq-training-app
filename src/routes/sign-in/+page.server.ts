import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { emailAddress } from '#lib/server/accounts/invites.js';
import { signInRate } from '#lib/server/accounts/limits.js';
import { keepSignedIn } from '#lib/server/accounts/request.js';
import { signIn } from '#lib/server/accounts/sessions.js';
import { webDatabase } from '#lib/server/db/web.js';
import { rateLimiter } from '#lib/server/rate-limit.js';
import type { Actions, PageServerLoad } from './$types';

const mayTry = rateLimiter(signInRate);
const credentials = z.object({ email: emailAddress, password: z.string().min(1) });

export const load: PageServerLoad = ({ locals }) => {
  if (locals.user) redirect(303, '/');
};

export const actions = {
  default: async event => {
    const { request, locals, getClientAddress } = event;
    const client = getClientAddress();
    const log = locals.log.child({ client });
    const fields = Object.fromEntries(await request.formData());
    const email = typeof fields.email === 'string' ? fields.email : '';
    const parsed = credentials.safeParse(fields);
    if (!parsed.success) {
      log.warn({ fields: parsed.error.issues.map(({ path }) => path.join('.')) }, 'Sign-in form is incomplete');
      return fail(400, { email, message: 'Enter your email address and password' });
    }
    if (!mayTry(client)) {
      log.warn('Sign-in stopped by the rate limit');
      return fail(429, { email, message: 'Too many tries. Wait 15 minutes and try again' });
    }
    const session = await signIn(webDatabase().db, log, parsed.data.email, parsed.data.password);
    if (!session) return fail(400, { email, message: 'The email address or password is wrong' });
    keepSignedIn(event, session);
    redirect(303, '/');
  }
} satisfies Actions;
