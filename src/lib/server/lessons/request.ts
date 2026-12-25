import { answerRefusal, refuse } from '../refusal.js';
import { LESSON_NAMES, type LessonName } from './lessons.js';

/** The lesson that an address names. Answers with a page that says so when there is none. */
export function lessonNamed(locals: App.Locals, name: string): LessonName {
  const known = LESSON_NAMES.find(lesson => lesson === name);
  if (known) return known;
  try {
    refuse(locals.log, 'Lesson', 'no-lesson', { userId: locals.user?.id, lesson: name });
  } catch (err) {
    answerRefusal(locals, err);
  }
}
