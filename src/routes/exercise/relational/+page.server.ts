import { requireUser } from '#lib/server/accounts/request.js';
import { takeAnswerWith } from '#lib/server/answer-form.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerRelational, openRelational } from '#lib/server/experimental/questions.js';
import { currentExercise } from '#lib/server/planner/session.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const isUp = (await currentExercise(db, locals.log, user.id)) === 'relational';
  return { question: isUp ? await openRelational(db, locals.log, user.id) : null };
};

export const actions = {
  default: event => takeAnswerWith(event, '/exercise/relational', (userId, { id, choice }) => answerRelational(webDatabase().db, event.locals.log, userId, id, choice))
} satisfies Actions;
