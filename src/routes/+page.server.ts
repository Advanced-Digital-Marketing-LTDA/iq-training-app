import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { checkToTake } from '#lib/server/checks/checks.js';
import { webDatabase } from '#lib/server/db/web.js';
import { startSession, todayOf } from '#lib/server/planner/session.js';
import { answerRefusal } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const { user, log } = locals;
  if (!user) return { today: null, check: null };
  const { db } = webDatabase();
  const [today, check] = await Promise.all([todayOf(db, log, user.id), checkToTake(db, log, user.id)]);
  return { today, check };
};

export const actions = {
  default: async ({ locals }) => {
    const user = requireUser(locals);
    await startSession(webDatabase().db, locals.log, user.id).catch((err: unknown) => answerRefusal(locals, err));
    redirect(303, '/');
  }
} satisfies Actions;
