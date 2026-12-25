import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { relationalResult } from '#lib/server/experimental/questions.js';
import { experimentalProgress } from '#lib/server/planner/session.js';
import { answerRefusal, wholeNumber } from '#lib/server/refusal.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const result = await relationalResult(db, locals.log, user.id, wholeNumber(params.id)).catch((err: unknown) => answerRefusal(locals, err));
  return { ...result, progress: await experimentalProgress(db, locals.log, user.id) };
};
