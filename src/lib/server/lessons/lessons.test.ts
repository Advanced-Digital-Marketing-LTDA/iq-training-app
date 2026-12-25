import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { missedRules } from '../practice/missed-rules.js';
import { AREA_NAMES, areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { captureLogs } from '../testing/log-capture.js';
import { forAnyQuestion, practiceQuestion } from '../testing/questions.js';
import { drawLessonQuestion, fits, LESSON_NAMES, LESSONS, type LessonName, lessonOf } from './lessons.js';

describe('the lessons', () => {
  it('are twenty, one for each training day of four weeks, with some in every area', () => {
    expect(LESSON_NAMES).toHaveLength(20);
    for (const area of AREA_NAMES) expect(LESSON_NAMES.filter(name => LESSONS[name].area === area).length).toBeGreaterThanOrEqual(4);
  });

  it.each(PRACTICE_TYPES)('cover every rule that a wrong answer to a %s question can miss, in its area', { timeout: 20_000 }, async type => {
    await forAnyQuestion((level, seed) => {
      const question = practiceQuestion(type, level, seed);
      const missed = question.options.flatMap((_, choice) => missedRules(question, choice));
      expect(missed.length).toBeGreaterThan(0);
      for (const { rule } of missed) expect(LESSONS[lessonOf(type, rule)].area).toBe(areaOf(type));
    });
  });

  it('each teach something of their own', () => {
    const taught = LESSON_NAMES.flatMap(name => Object.entries(LESSONS[name].teaches).flatMap(([type, rules]: [string, readonly string[]]) => rules.map(rule => ({ name, type, rule }))));
    for (const { name, type, rule } of taught) expect(lessonOf(type as Parameters<typeof lessonOf>[0], rule)).toBe(name);
    expect(new Set(taught.map(({ name }) => name))).toEqual(new Set(LESSON_NAMES));
  });

  it('don’t cover a rule that no question misses', () => {
    expect(() => lessonOf('ordering', 'extra-name')).toThrow('No lesson for the ordering rule "extra-name"');
  });

  it.each(LESSON_NAMES)('work through an example that needs their rule: %s', name => {
    const { type, level, seed } = LESSONS[name].example;
    expect(fits(name, practiceQuestion(type, level, seed))).toBe(true);
  });
});

describe('a question of a lesson', () => {
  const { logger } = captureLogs('web', { LOG_LEVEL: 'warn' });
  const anyLesson = fc.constantFrom(...LESSON_NAMES);

  it('needs the rule of the lesson, and is the same one for the same draws', { timeout: 20_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(anyLesson, fc.integer({ min: 1, max: 10 }), fc.string(), async (name, wanted, key) => {
        const drawn = await drawLessonQuestion(createRandom(key), logger, name, () => wanted);
        expect(fits(name, practiceQuestion(drawn.type, drawn.level, drawn.seed))).toBe(true);
        expect(await drawLessonQuestion(createRandom(key), logger, name, () => wanted)).toEqual(drawn);
      }),
      { numRuns: 200 }
    );
  });

  const drawMany = (name: LessonName, wantedFor: (type: string) => number) => Promise.all(Array.from({ length: 30 }, (_, i) => drawLessonQuestion(createRandom(`${i}`), logger, name, wantedFor)));

  it.each([
    ['mirror-image', 7, 7],
    ['two-series', 1, 3],
    ['corner-fold', 1, 3],
    ['growing-step', 10, 9]
  ] as const)('is of the wanted level when the rule comes up there, and otherwise of the nearest one: %s at %i', async (name, wanted, level) => {
    expect(new Set((await drawMany(name, () => wanted)).map(drawn => drawn.level))).toEqual(new Set([level]));
  });

  it('comes from every type that has the rule, at the level wanted for that type', async () => {
    const drawn = await drawMany('same-step', type => (type === 'number-grid' ? 1 : 4));
    expect(new Set(drawn.map(({ type, level }) => `${type} ${level}`))).toEqual(new Set(['number-grid 1', 'number-series 4']));
  });
});
