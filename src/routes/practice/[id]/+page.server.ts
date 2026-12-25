import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { lessonOf } from '#lib/server/lessons/lessons.js';
import { LESSON_QUESTIONS, roundOf } from '#lib/server/lessons/progress.js';
import { mixedProgress } from '#lib/server/planner/session.js';
import { explainQuestion } from '#lib/server/practice/practice.js';
import { answerRefusal, wholeNumber } from '#lib/server/refusal.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const { lesson: name, missed, ...explained } = await explainQuestion(db, locals.log, user.id, wholeNumber(params.id)).catch((err: unknown) => answerRefusal(locals, err));
  const { question } = explained;
  return {
    ...explained,
    missed: missed.map(use => ({ ...use, lesson: lessonOf(locals.log, question.type, use.rule) })),
    lesson: name && { name, total: LESSON_QUESTIONS, ...(await roundOf(db, locals.log, user.id, name, question.id)) },
    progress: await mixedProgress(db, locals.log, user.id)
  };
};
