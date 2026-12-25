import { takeAnswerWith } from '../answer-form.js';
import { webDatabase } from '../db/web.js';
import type { LessonName } from '../lessons/lessons.js';
import { answerQuestion } from './practice.js';

/** Takes the answer that a form of a lesson or, without one, of the mixed problems sends, and leads to its explanation. */
export const takeAnswer = (event: { request: Request; locals: App.Locals }, lesson: LessonName | null = null) =>
  takeAnswerWith(event, '/practice', (userId, { id, choice }) => answerQuestion(webDatabase().db, event.locals.log, userId, id, choice, lesson));
