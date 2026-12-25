import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { LESSON_NAMES, LESSONS } from '#lib/server/lessons/lessons.js';
import { inRound, LESSON_QUESTIONS, lessonStates } from '#lib/server/lessons/progress.js';
import { todayOf } from '#lib/server/planner/session.js';
import { AREA_NAMES } from '#lib/server/questions/areas.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const states = await lessonStates(db, locals.log, user.id);
  const { lesson: next } = await todayOf(db, locals.log, user.id);
  const lessonsOf = (area: (typeof AREA_NAMES)[number]) =>
    LESSON_NAMES.filter(name => LESSONS[name].area === area).map(name => {
      const { answered, finishedAt, lastRight } = states[name];
      return { name, inRound: inRound(answered), timesDone: finishedAt.length, lastRight };
    });
  return { areas: AREA_NAMES.map(area => ({ area, lessons: lessonsOf(area) })), next, total: LESSON_QUESTIONS };
};
