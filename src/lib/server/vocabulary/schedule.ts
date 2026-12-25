import { MINUTE, MOST_COUNTED } from '../planner/time.js';

export interface Answered {
  word: string;
  isRight: boolean;
  answeredAt: Date;
}

/** Where a user stands with a word. */
export interface Standing {
  /** The place of the current gap in `GAP_DAYS`. */
  stage: number;
  answers: number;
  dueAt: Date;
}

/** The days to the next review. 0 is the gap after a miss, which is five minutes. */
const GAP_DAYS = [0, 1, 3, 7, 16, 35, 75] as const;
/** A word that is known at first sight begins here. */
const KNOWN_STAGE = 3;
const HOUR = 60 * MINUTE;
/** A review is due this much before the full days are over, so that it is there when the next session starts a little earlier. */
const HEAD_START = 8 * HOUR;

/** The time from an answer that leads to this stage to the next review. */
export const gapMs = (stage: number): number => (stage === 0 ? 5 * MINUTE : GAP_DAYS[stage]! * 24 * HOUR - HEAD_START);

function stageAfter(before: Standing | undefined, isRight: boolean): number {
  if (!isRight) return 0;
  return before ? Math.min(before.stage + 1, GAP_DAYS.length - 1) : KNOWN_STAGE;
}

/** Where a user stands with every word they have answered, from their answers in order. */
export function standings(answers: readonly Answered[]): Map<string, Standing> {
  const all = new Map<string, Standing>();
  for (const { word, isRight, answeredAt } of answers) {
    const before = all.get(word);
    const stage = stageAfter(before, isRight);
    all.set(word, { stage, answers: (before?.answers ?? 0) + 1, dueAt: new Date(answeredAt.getTime() + gapMs(stage)) });
  }
  return all;
}

/** The word that is due and has waited longest, or else the first new one. Null when every word waits for its next review. */
export function nextWord(words: readonly string[], all: ReadonlyMap<string, Standing>, now: Date): string | null {
  const [due] = [...all].filter(([, { dueAt }]) => dueAt <= now).toSorted(([, a], [, b]) => a.dueAt.getTime() - b.dueAt.getTime());
  return due?.[0] ?? words.find(word => !all.has(word)) ?? null;
}

/** Reading the meaning after an answer counts up to this long. */
const MOST_READING = MINUTE / 2;

/** The time spent on the words answered after `since`, with the reading between them. The answers are in order. */
export function spentMs(answers: readonly { answeredAt: Date; timeTakenMs: number }[], since: Date): number {
  const counted = answers.filter(({ answeredAt }) => answeredAt > since);
  return counted.reduce((sum, { answeredAt, timeTakenMs }, i) => {
    const next = counted[i + 1];
    const reading = next ? next.answeredAt.getTime() - next.timeTakenMs - answeredAt.getTime() : 0;
    return sum + Math.min(timeTakenMs, MOST_COUNTED) + Math.max(0, Math.min(reading, MOST_READING));
  }, 0);
}
