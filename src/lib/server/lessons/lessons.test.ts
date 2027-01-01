import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { missedRules } from '../practice/missed-rules.js';
import { areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES, type PracticeType } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { captureLogs } from '../testing/log-capture.js';
import { forAnyQuestion, practiceQuestion } from '../testing/questions.js';
import { drawLessonQuestion, fits, LESSON_NAMES, LESSONS, type LessonName, lessonOf } from './lessons.js';

const { logger, lines } = captureLogs('web', { LOG_LEVEL: 'warn' });

const taughtRules = (name: LessonName, type: string): readonly string[] => (LESSONS[name].teaches as Record<string, readonly string[]>)[type] ?? [];
const asked = (name: LessonName) => LESSONS[name].asks as Partial<Record<PracticeType, readonly number[]>>;
const anyLesson = fc.constantFrom(...LESSON_NAMES);
const anyWanted = fc.integer({ min: -5, max: 20 });

describe('the lessons', () => {
  it.each(PRACTICE_TYPES)('cover every rule that a wrong answer to a %s question can miss, in its area', { timeout: 20_000 }, async type => {
    await forAnyQuestion((level, seed) => {
      const question = practiceQuestion(type, level, seed);
      const missed = question.options.flatMap((_, choice) => missedRules(question, choice));
      expect(missed.length).toBeGreaterThan(0);
      for (const { rule } of missed) expect(LESSONS[lessonOf(logger, type, rule)].area).toBe(areaOf(type));
    });
  });

  it('each teach something of their own', () => {
    const taught = LESSON_NAMES.flatMap(name => Object.entries(LESSONS[name].teaches).flatMap(([type, rules]: [string, readonly string[]]) => rules.map(rule => ({ name, type: type as PracticeType, rule }))));
    for (const { name, type, rule } of taught) expect(lessonOf(logger, type, rule)).toBe(name);
    expect(new Set(taught.map(({ name }) => name))).toEqual(new Set(LESSON_NAMES));
  });

  it('fail loudly for a rule that none of them covers', async () => {
    const uncovered = fc.tuple(fc.constantFrom(...PRACTICE_TYPES), fc.string()).filter(([type, rule]) => LESSON_NAMES.every(name => !taughtRules(name, type).includes(rule)));
    await fc.assert(
      fc.property(uncovered, ([type, rule]) => {
        expect(() => lessonOf(logger, type, rule)).toThrow(`No lesson for the ${type} rule "${rule}"`);
        expect(lines().at(-1)).toMatchObject({ level: 50, type, rule, msg: 'Missed rule has no lesson' });
      })
    );
  });

  it.each(LESSON_NAMES)('work through an example that needs their rule: %s', name => {
    const { type, level, seed } = LESSONS[name].example;
    expect(fits(name, practiceQuestion(type, level, seed))).toBe(true);
  });
});

describe('a question of a lesson', () => {
  it.each(LESSON_NAMES)('needs the rule of the lesson and none of a later one, at the level nearest to the wanted one: %s', { timeout: 20_000 }, async name => {
    const later = LESSON_NAMES.slice(LESSON_NAMES.indexOf(name) + 1);
    await fc.assert(
      fc.asyncProperty(fc.dictionary(fc.constantFrom(...PRACTICE_TYPES), anyWanted), anyWanted, fc.string(), async (wanted, otherwise, key) => {
        const wantedFor = (type: PracticeType) => wanted[type] ?? otherwise;
        const drawn = await drawLessonQuestion(createRandom(key), logger, name, wantedFor);
        const distance = (level: number) => Math.abs(level - wantedFor(drawn.type));
        expect(asked(name)[drawn.type]).toContain(drawn.level);
        expect(distance(drawn.level)).toBe(Math.min(...asked(name)[drawn.type]!.map(distance)));
        const rules = practiceQuestion(drawn.type, drawn.level, drawn.seed).rules.map(({ rule }) => rule);
        // The rules of a lesson that asks any question show only in the wrong answers.
        if (!('asksAny' in LESSONS[name])) expect(taughtRules(name, drawn.type).some(rule => rules.includes(rule))).toBe(true);
        for (const rule of rules) for (const other of later) expect(taughtRules(other, drawn.type)).not.toContain(rule);
        expect(await drawLessonQuestion(createRandom(key), logger, name, wantedFor)).toEqual(drawn);
      }),
      { numRuns: 40 }
    );
  });

  it('comes from every type that the lesson asks', async () => {
    await fc.assert(
      fc.asyncProperty(anyLesson, anyWanted, fc.string(), async (name, wanted, key) => {
        const random = createRandom(key);
        const types = new Set<string>();
        for (let i = 0; i < 40; i++) types.add((await drawLessonQuestion(random, logger, name, () => wanted)).type);
        expect(types).toEqual(new Set(Object.keys(asked(name))));
      }),
      { numRuns: 20 }
    );
  });
});
