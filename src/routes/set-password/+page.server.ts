import { fail, redirect } from '@sveltejs/kit';
import { z } from 'zod';
import { choosePassword, linkOwner } from '#lib/server/accounts/invites.js';
import { passwordProblem } from '#lib/server/accounts/password.js';
import { keepSignedIn } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { httpError } from '#lib/server/http-error.js';
import type { Actions, PageServerLoad } from './$types';

const newPassword = z.object({ password: z.string(), repeated: z.string() });

const gone = (locals: App.Locals): never => httpError(locals, 410, 'This link has expired or was already used. Ask for a new one.');

const tokenIn = (url: URL) => url.searchParams.get('token') ?? '';

export const load: PageServerLoad = async ({ url, locals, setHeaders }) => {
  const owner = (await linkOwner(webDatabase().db, tokenIn(url))) ?? gone(locals);
  // The address of this page is a secret, so no other site gets it. With no-referrer, browsers would leave the origin out of
  // forms sent from here, and those are refused as coming from another site.
  setHeaders({ 'referrer-policy': 'same-origin', 'cache-control': 'private, no-store' });
  return { email: owner.email };
};

export const actions = {
  default: async event => {
    const { request, url, locals } = event;
    const { db } = webDatabase();
    const { email } = (await linkOwner(db, tokenIn(url))) ?? gone(locals);
    const refuse = (reason: string) => {
      locals.log.warn({ reason }, 'New password refused');
      return fail(400, { message: reason });
    };
    const parsed = newPassword.safeParse(Object.fromEntries(await request.formData()));
    if (!parsed.success) return refuse('Enter your new password twice');
    const { password, repeated } = parsed.data;
    const problem = passwordProblem(password, email);
    if (problem) return refuse(problem);
    if (password !== repeated) return refuse('The two passwords are not the same');
    const session = (await choosePassword(db, locals.log, tokenIn(url), password)) ?? gone(locals);
    keepSignedIn(event, session);
    redirect(303, '/');
  }
} satisfies Actions;
