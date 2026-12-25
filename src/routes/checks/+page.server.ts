import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { checkOverview, startCheck } from '#lib/server/checks/checks.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerRefusal } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  const user = requireUser(locals);
  return checkOverview(webDatabase().db, locals.log, user.id);
};

export const actions = {
  default: async ({ locals }) => {
    const user = requireUser(locals);
    await startCheck(webDatabase().db, locals.log, user.id).catch((err: unknown) => answerRefusal(locals, err));
    redirect(303, '/checks/question');
  }
} satisfies Actions;
