import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerRefusal, wholeNumber } from '#lib/server/practice/http.js';
import { explainQuestion } from '#lib/server/practice/practice.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  return explainQuestion(webDatabase().db, locals.log, user.id, wholeNumber(params.id)).catch((err: unknown) => answerRefusal(locals, err));
};
