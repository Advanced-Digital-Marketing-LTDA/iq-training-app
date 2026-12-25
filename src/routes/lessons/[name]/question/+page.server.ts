import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { LESSON_QUESTIONS, roundOf } from '#lib/server/lessons/progress.js';
import { lessonNamed } from '#lib/server/lessons/request.js';
import { currentQuestion } from '#lib/server/practice/practice.js';
import { takeAnswer } from '#lib/server/practice/request.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  const name = lessonNamed(locals, params.name);
  const { db } = webDatabase();
  const question = await currentQuestion(db, locals.log, user.id, name);
  const { place } = await roundOf(db, locals.log, user.id, name, question.id);
  return { name, question, place, total: LESSON_QUESTIONS };
};

export const actions = {
  default: event => {
    requireUser(event.locals);
    lessonNamed(event.locals, event.params.name);
    return takeAnswer(event);
  }
} satisfies Actions;
