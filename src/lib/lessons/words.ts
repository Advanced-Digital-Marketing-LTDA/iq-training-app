import type { LessonName } from '#lib/server/lessons/lessons.js';
import lessons from './lessons.json';

interface LessonWords {
  title: string;
  /** How to solve such a question. */
  steps: readonly string[];
  /** The steps done on the example of the lesson. */
  worked: readonly string[];
}

export const LESSON_WORDS: Record<LessonName, LessonWords> = lessons;

/** How far the user is with a lesson. */
export function sayLesson({ inRound, timesDone, lastRight }: { inRound: number; timesDone: number; lastRight: number }, total: number): string {
  if (inRound > 0) return `${inRound} of ${total} questions done`;
  return timesDone > 0 ? `Finished, ${lastRight} of ${total} right` : 'Not started';
}
