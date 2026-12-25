import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { vocabularyProgress } from '#lib/server/planner/session.js';
import { answerRefusal, wholeNumber } from '#lib/server/refusal.js';
import { cardResult } from '#lib/server/vocabulary/reviews.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const result = await cardResult(db, locals.log, user.id, wholeNumber(params.id)).catch((err: unknown) => answerRefusal(locals, err));
  return { ...result, progress: await vocabularyProgress(db, locals.log, user.id) };
};
