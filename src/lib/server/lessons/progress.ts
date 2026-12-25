import { and, asc, eq, isNotNull, lte } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Database, Transaction } from '../db/client.js';
import { practiceQuestions } from '../db/schema.js';
import type { AreaMinutes } from '../planner/time.js';
import { AREA_NAMES, type AreaName } from '../questions/areas.js';
import { LESSON_NAMES, LESSONS, type LessonName } from './lessons.js';

/** A lesson is finished with this many answers. After that, it can be done again. */
export const LESSON_QUESTIONS = 8;

export interface LessonState {
  /** All answers so far, from every time it was done. */
  answered: number;
  /** When it was finished, each time. */
  finishedAt: Date[];
  /** The right answers when it was last finished. */
  lastRight: number;
  /** The latest answered question. */
  lastId: number;
}

export type LessonStates = Record<LessonName, LessonState>;

/** The lesson of a stored question. The column takes any text, so it is checked here. */
export function storedLesson(logger: Logger, { userId, id, lesson }: { userId: string; id: number; lesson: string }): LessonName {
  const known = LESSON_NAMES.find(name => name === lesson);
  if (known) return known;
  const err = new Error(`Practice question ${id} belongs to the unknown lesson "${lesson}"`);
  logger.error({ userId, questionId: id, lesson, err }, 'Practice question belongs to an unknown lesson');
  throw err;
}

/** What a user has done of every lesson. */
export async function lessonStates(db: Database | Transaction, logger: Logger, userId: string): Promise<LessonStates> {
  const { id, lesson, isRight, answeredAt } = practiceQuestions;
  const rows = await db
    .select({ id, lesson, isRight, answeredAt })
    .from(practiceQuestions)
    .where(and(eq(practiceQuestions.userId, userId), isNotNull(lesson), isNotNull(answeredAt)))
    .orderBy(asc(id));
  const byLesson = Map.groupBy(rows, row => storedLesson(logger, { userId, id: row.id, lesson: row.lesson! }));
  const stateOf = (name: LessonName): LessonState => {
    const answers = byLesson.get(name) ?? [];
    const finished = Math.floor(answers.length / LESSON_QUESTIONS) * LESSON_QUESTIONS;
    return {
      answered: answers.length,
      finishedAt: answers.filter((_, i) => inRound(i + 1) === 0).map(row => row.answeredAt!),
      lastRight: answers.slice(Math.max(0, finished - LESSON_QUESTIONS), finished).filter(row => row.isRight).length,
      lastId: answers.at(-1)?.id ?? 0
    };
  };
  logger.debug({ userId, answers: rows.length, lessons: byLesson.size }, 'Lessons looked up');
  return Object.fromEntries(LESSON_NAMES.map(name => [name, stateOf(name)])) as LessonStates;
}

/** How many of these answers belong to the lesson that is under way. */
export const inRound = (answered: number): number => answered % LESSON_QUESTIONS;

const timesDone = (states: LessonStates, name: LessonName) => states[name].finishedAt.length;

const first = (names: readonly LessonName[], valueOf: (name: LessonName) => number): LessonName => names.reduce((best, name) => (valueOf(name) < valueOf(best) ? name : best));

/**
 * The lesson to do next: the one under way, or a new one from the area that is furthest behind its share of the minutes.
 * Once all are done, they start over, the ones with the fewest right answers first.
 */
export function nextLesson(states: LessonStates, minutes: AreaMinutes): LessonName {
  const underWay = LESSON_NAMES.filter(name => inRound(states[name].answered) > 0);
  if (underWay.length > 0) return first(underWay, name => -states[name].lastId);
  const fewest = Math.min(...LESSON_NAMES.map(name => timesDone(states, name)));
  const left = LESSON_NAMES.filter(name => timesDone(states, name) === fewest);
  if (fewest > 0) return first(left, name => states[name].lastRight);
  const doneIn = Object.fromEntries(AREA_NAMES.map(area => [area, LESSON_NAMES.filter(name => LESSONS[name].area === area && timesDone(states, name) > 0).length])) as Record<AreaName, number>;
  return first(left, name => doneIn[LESSONS[name].area] / minutes[LESSONS[name].area]);
}

/** The place of a question among the ones of its lesson, and the right answers there up to it. */
export async function roundOf(db: Database | Transaction, logger: Logger, userId: string, lesson: LessonName, questionId: number): Promise<{ place: number; right: number }> {
  const rows = await db
    .select({ id: practiceQuestions.id, isRight: practiceQuestions.isRight })
    .from(practiceQuestions)
    .where(and(eq(practiceQuestions.userId, userId), eq(practiceQuestions.lesson, lesson), lte(practiceQuestions.id, questionId)))
    .orderBy(asc(practiceQuestions.id));
  if (rows.at(-1)?.id !== questionId) {
    const err = new Error(`Question ${questionId} does not belong to the lesson "${lesson}"`);
    logger.error({ userId, lesson, questionId, err }, 'Lesson question could not be placed');
    throw err;
  }
  const place = inRound(rows.length - 1) + 1;
  const right = rows.slice(-place).filter(({ isRight }) => isRight).length;
  logger.debug({ userId, lesson, questionId, place, right }, 'Lesson question placed');
  return { place, right };
}
