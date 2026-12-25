import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { missedRules } from '../practice/missed-rules.js';
import { AREA_NAMES, areaOf } from '../questions/areas.js';
import { PRACTICE_TYPES } from '../questions/index.js';
import { createRandom } from '../questions/random.js';
import { captureLogs } from '../testing/log-capture.js';
import { forAnyQuestion, practiceQuestion } from '../testing/questions.js';
import { drawLessonQuestion, fits, LESSON_NAMES, LESSONS, type LessonName, lessonOf } from './lessons.js';

const taughtRules = (name: LessonName, type: string): readonly string[] => (LESSONS[name].teaches as Record<string, readonly string[]>)[type] ?? [];

const { logger, lines } = captureLogs('web', { LOG_LEVEL: 'warn' });

describe('the lessons', () => {
  it('are twenty-five, one for each training day of five weeks, with some in every area', () => {
    expect(LESSON_NAMES).toHaveLength(25);
    for (const area of AREA_NAMES) expect(LESSON_NAMES.filter(name => LESSONS[name].area === area).length).toBeGreaterThanOrEqual(4);
  });

  it.each(PRACTICE_TYPES)('cover every rule that a wrong answer to a %s question can miss, in its area', { timeout: 20_000 }, async type => {
    await forAnyQuestion((level, seed) => {
      const question = practiceQuestion(type, level, seed);
      const missed = question.options.flatMap((_, choice) => missedRules(question, choice));
      expect(missed.length).toBeGreaterThan(0);
      for (const { rule } of missed) expect(LESSONS[lessonOf(logger, type, rule)].area).toBe(areaOf(type));
    });
  });

  it('each teach something of their own', () => {
    const taught = LESSON_NAMES.flatMap(name => Object.entries(LESSONS[name].teaches).flatMap(([type, rules]: [string, readonly string[]]) => rules.map(rule => ({ name, type, rule }))));
    for (const { name, type, rule } of taught) expect(lessonOf(logger, type as Parameters<typeof lessonOf>[1], rule)).toBe(name);
    expect(new Set(taught.map(({ name }) => name))).toEqual(new Set(LESSON_NAMES));
  });

  it('fail loudly for a rule that none of them covers', () => {
    expect(() => lessonOf(logger, 'ordering', 'extra-name')).toThrow('No lesson for the ordering rule "extra-name"');
    expect(lines().at(-1)).toMatchObject({ level: 50, type: 'ordering', rule: 'extra-name', msg: 'Missed rule has no lesson' });
  });

  it.each(LESSON_NAMES)('work through an example that needs their rule: %s', name => {
    const { type, level, seed } = LESSONS[name].example;
    expect(fits(name, practiceQuestion(type, level, seed))).toBe(true);
  });
});

describe('a question of a lesson', () => {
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

  it.each(LESSON_NAMES)('is found at every level of the lesson, and needs no rule of a later one: %s', { timeout: 20_000 }, async name => {
    for (let wanted = 1; wanted <= 10; wanted++) {
      const { type, level, seed } = await drawLessonQuestion(createRandom(`${name} ${wanted}`), logger, name, () => wanted);
      const later = LESSON_NAMES.slice(LESSON_NAMES.indexOf(name) + 1);
      const rules = practiceQuestion(type, level, seed).rules.map(({ rule }) => rule);
      // The rules of a lesson that asks any question show only in the wrong answers.
      if (!('asksAny' in LESSONS[name])) expect(taughtRules(name, type).some(rule => rules.includes(rule))).toBe(true);
      for (const rule of rules) for (const other of later) expect(taughtRules(other, type)).not.toContain(rule);
    }
  });

  it.each([
    ['mirror-image', 7, 7],
    ['two-series', 1, 3],
    ['chain', 9, 6],
    ['in-between', 4, 3],
    ['growing-step', 10, 3]
  ] as const)('is of the wanted level when the lesson has it, and otherwise of the nearest one: %s at %i', async (name, wanted, level) => {
    expect(new Set((await drawMany(name, () => wanted)).map(drawn => drawn.level))).toEqual(new Set([level]));
  });

  it('comes from every type that has the rule, at the level wanted for that type', async () => {
    const drawn = await drawMany('same-step', type => (type === 'number-grid' ? 1 : 2));
    expect(new Set(drawn.map(({ type, level }) => `${type} ${level}`))).toEqual(new Set(['number-grid 1', 'number-series 2']));
  });
});
