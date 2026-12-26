import { fail } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { readResult, removeResult, resultsOf, saveResult } from '#lib/server/outside-tests/results.js';
import { answerRefusal } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return { results: await resultsOf(webDatabase().db, locals.log, user.id) };
};

export const actions = {
  save: async ({ request, locals }) => {
    const user = requireUser(locals);
    const read = readResult(await request.formData(), locals.log, new Date());
    if ('message' in read) return fail(400, { message: read.message });
    await saveResult(webDatabase().db, locals.log, user.id, read.result);
    return { done: 'Saved.' };
  },
  remove: async ({ request, locals }) => {
    const user = requireUser(locals);
    await removeResult(webDatabase().db, locals.log, user.id, await request.formData()).catch((err: unknown) => answerRefusal(locals, err));
    return { done: 'Removed.' };
  }
} satisfies Actions;
