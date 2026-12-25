import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { LESSONS } from '#lib/server/lessons/lessons.js';
import { inRound, LESSON_QUESTIONS, lessonStates } from '#lib/server/lessons/progress.js';
import { lessonNamed } from '#lib/server/lessons/request.js';
import { practiceQuestion } from '#lib/server/questions/index.js';
import { shownAs } from '#lib/server/questions/shown.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ params, locals }) => {
  const user = requireUser(locals);
  const name = lessonNamed(locals, params.name);
  const { type, level, seed } = LESSONS[name].example;
  const example = practiceQuestion(locals.log, type, level, seed);
  const state = (await lessonStates(webDatabase().db, locals.log, user.id))[name];
  // The example is the same for everyone and is not stored, so it has no id of its own.
  return { name, example: shownAs(0, example), answer: example.answer, inRound: inRound(state.answered), total: LESSON_QUESTIONS };
};
