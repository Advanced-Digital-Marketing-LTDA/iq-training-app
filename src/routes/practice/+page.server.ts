import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { currentQuestion } from '#lib/server/practice/practice.js';
import { takeAnswer } from '#lib/server/practice/request.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return { question: await currentQuestion(webDatabase().db, locals.log, user.id) };
};

export const actions = { default: event => takeAnswer(event) } satisfies Actions;
