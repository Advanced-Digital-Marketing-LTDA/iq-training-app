import { sql } from 'drizzle-orm';
import { bigint, boolean, check, date, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import type { OutsideTest } from '../../outside-tests/tests.js';
import type { Exercise } from '../experimental/rotation.js';

export const users = pgTable(
  'users',
  {
    id: uuid().primaryKey().defaultRandom(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    /** In lower case, so that nobody has two accounts. */
    email: text(),
    /** Argon2id with its settings and salt. Null until the user has chosen a password. */
    passwordHash: text('password_hash')
  },
  table => [uniqueIndex('users_email').on(table.email), check('users_email_lower_case', sql`${table.email} = lower(${table.email})`)]
);

/** Links for choosing a password, which work once. A user has at most one, so a new link ends the one before it. */
export const passwordLinks = pgTable('password_links', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  /** SHA-256 of the token in the link. The token itself is not kept. */
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
});

/** The browsers that are signed in. */
export const sessions = pgTable(
  'sessions',
  {
    /** SHA-256 of the token in the cookie. The token itself is not kept. */
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
  },
  table => [index('sessions_by_user').on(table.userId)]
);

/** Every practice question a user was given, with the answer once there is one. The type, level and seed always give the same question again. */
export const practiceQuestions = pgTable(
  'practice_questions',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    type: text().notNull(),
    /** The lesson it was asked in. None for the mixed problems. Those move the step, and lesson questions leave it as it is. */
    lesson: text(),
    /** Where the user stood for this type. Several steps share a level. */
    step: integer().notNull(),
    level: integer().notNull(),
    seed: bigint({ mode: 'number' }).notNull(),
    /** How many options it has, which sets the chance of a lucky guess. Null for questions asked before this was stored. */
    optionCount: integer('option_count'),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    /** When it was last shown. The time taken counts from here, so a break between two visits is left out. */
    shownAt: timestamp('shown_at', { withTimezone: true }).notNull().defaultNow(),
    /** More than 1 means that the time taken leaves out the earlier looks at the question. */
    timesShown: integer('times_shown').notNull().default(1),
    choice: integer(),
    isRight: boolean('is_right'),
    timeTakenMs: bigint('time_taken_ms', { mode: 'number' }),
    answeredAt: timestamp('answered_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('practice_questions_one_open_each').on(table.userId, sql`coalesce(${table.lesson}, '')`).where(sql`${table.answeredAt} is null`),
    index('practice_questions_by_type').on(table.userId, table.type, table.id),
    check('practice_questions_answer_whole', sql`num_nulls(${table.choice}, ${table.isRight}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 4)`),
    check('practice_questions_ranges', sql`${table.step} >= 0 and ${table.level} >= 1 and ${table.seed} between 0 and 4294967295 and ${table.timesShown} >= 1 and ${table.choice} >= 0 and ${table.timeTakenMs} >= 0`)
  ]
);

/** The daily sessions a user has started. What was done in one is worked out from the times of the answers. */
export const trainingSessions = pgTable(
  'training_sessions',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    /** The experimental exercise whose turn it was, done or not. None for sessions from before there was one. */
    exercise: text().$type<Exercise>()
  },
  table => [
    index('training_sessions_by_user').on(table.userId, table.startedAt),
    check('training_sessions_exercise', sql`${table.exercise} in ('n-back', 'relational')`)
  ]
);

/** The checks a user has started. The questions are set when it starts, and `finished_at` when the last one is answered. */
export const checks = pgTable(
  'checks',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** Whole weeks since the user started their first check. */
    week: integer().notNull(),
    /** Has the sealed question types, which appear nowhere else. */
    isLong: boolean('is_long').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp('finished_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('checks_one_a_week').on(table.userId, table.week),
    uniqueIndex('checks_one_open').on(table.userId).where(sql`${table.finishedAt} is null`),
    check('checks_week', sql`${table.week} >= 0`)
  ]
);

/** The questions of a check in order. With the answers they are all that a score needs, so it can be worked out again at any time. */
export const checkQuestions = pgTable(
  'check_questions',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    checkId: bigint('check_id', { mode: 'number' }).notNull().references(() => checks.id, { onDelete: 'cascade' }),
    /** Counted from 1. */
    place: integer().notNull(),
    type: text().notNull(),
    level: integer().notNull(),
    seed: bigint({ mode: 'number' }).notNull(),
    /** How many options it has, which sets the chance of a lucky guess. */
    optionCount: integer('option_count').notNull(),
    /** When it was last shown. The time taken counts from here. Null until the user gets to it. */
    shownAt: timestamp('shown_at', { withTimezone: true }),
    timesShown: integer('times_shown').notNull().default(0),
    choice: integer(),
    isRight: boolean('is_right'),
    timeTakenMs: bigint('time_taken_ms', { mode: 'number' }),
    answeredAt: timestamp('answered_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('check_questions_by_place').on(table.checkId, table.place),
    check('check_questions_answer_whole', sql`num_nulls(${table.choice}, ${table.isRight}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 4)`),
    check('check_questions_shown', sql`(${table.timesShown} = 0) = (${table.shownAt} is null) and (${table.answeredAt} is null or ${table.shownAt} is not null)`),
    check('check_questions_ranges', sql`${table.place} >= 1 and ${table.level} >= 1 and ${table.seed} between 0 and 4294967295 and ${table.optionCount} >= 2 and ${table.timesShown} >= 0 and ${table.choice} between 0 and ${table.optionCount} - 1 and ${table.timeTakenMs} >= 0`)
  ]
);

/** Every vocabulary card a user was given, with the answer once there is one. When each word is due again follows from these. */
export const vocabularyCards = pgTable(
  'vocabulary_cards',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    word: text().notNull(),
    /** What it asks for: the `meaning` of the word, or the `word` for the meaning. */
    direction: text().notNull(),
    /** The words that it offers, or whose meanings it offers, in the order shown. */
    options: text().array().notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    /** When it was last shown. The time taken counts from here. */
    shownAt: timestamp('shown_at', { withTimezone: true }).notNull().defaultNow(),
    timesShown: integer('times_shown').notNull().default(1),
    /** The place in `options`, counted from 0. One past the last means "I don't know". */
    choice: integer(),
    isRight: boolean('is_right'),
    timeTakenMs: bigint('time_taken_ms', { mode: 'number' }),
    answeredAt: timestamp('answered_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('vocabulary_cards_one_open_each').on(table.userId, table.word).where(sql`${table.answeredAt} is null`),
    index('vocabulary_cards_by_user').on(table.userId, table.answeredAt),
    check('vocabulary_cards_answer_whole', sql`num_nulls(${table.choice}, ${table.isRight}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 4)`),
    check('vocabulary_cards_options', sql`cardinality(${table.options}) = 4 and ${table.word} = any(${table.options}) and ${table.direction} in ('meaning', 'word')`),
    check('vocabulary_cards_ranges', sql`${table.timesShown} >= 1 and ${table.choice} between 0 and 4 and ${table.timeTakenMs} >= 0`)
  ]
);

/** The order in which users started their first session. Every second one begins with the other experimental exercise. */
export const experimentalOrders = pgTable('experimental_orders', {
  place: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
  userId: uuid('user_id').notNull().unique().references(() => users.id, { onDelete: 'cascade' })
});

/** Every n-back round a user was given, with what they pressed once it is over. The level and seed always give the same round again. */
export const nBackRounds = pgTable(
  'n_back_rounds',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    level: integer().notNull(),
    /** A new one each time the open round is shown, so nobody sees the start of a round twice. */
    seed: bigint({ mode: 'number' }).notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    shownAt: timestamp('shown_at', { withTimezone: true }).notNull().defaultNow(),
    timesShown: integer('times_shown').notNull().default(1),
    /** The trials, counted from 0, where the user pressed for the same place and for the same letter. */
    placePresses: integer('place_presses').array(),
    letterPresses: integer('letter_presses').array(),
    placeMistakes: integer('place_mistakes'),
    letterMistakes: integer('letter_mistakes'),
    timeTakenMs: bigint('time_taken_ms', { mode: 'number' }),
    answeredAt: timestamp('answered_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('n_back_rounds_one_open').on(table.userId).where(sql`${table.answeredAt} is null`),
    index('n_back_rounds_by_user').on(table.userId, table.answeredAt),
    check('n_back_rounds_answer_whole', sql`num_nulls(${table.placePresses}, ${table.letterPresses}, ${table.placeMistakes}, ${table.letterMistakes}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 6)`),
    check('n_back_rounds_ranges', sql`${table.level} between 1 and 17 and ${table.seed} between 0 and 4294967295 and ${table.timesShown} >= 1 and ${table.placeMistakes} >= 0 and ${table.letterMistakes} >= 0 and ${table.timeTakenMs} >= 0`)
  ]
);

/** Every relational question a user was given, with the answer once there is one. The level and seed always give the same question again. */
export const relationalQuestions = pgTable(
  'relational_questions',
  {
    id: bigint({ mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    /** Where the user stood. Several steps share a level. */
    step: integer().notNull(),
    level: integer().notNull(),
    seed: bigint({ mode: 'number' }).notNull(),
    askedAt: timestamp('asked_at', { withTimezone: true }).notNull().defaultNow(),
    shownAt: timestamp('shown_at', { withTimezone: true }).notNull().defaultNow(),
    timesShown: integer('times_shown').notNull().default(1),
    choice: integer(),
    isRight: boolean('is_right'),
    timeTakenMs: bigint('time_taken_ms', { mode: 'number' }),
    answeredAt: timestamp('answered_at', { withTimezone: true })
  },
  table => [
    uniqueIndex('relational_questions_one_open').on(table.userId).where(sql`${table.answeredAt} is null`),
    index('relational_questions_by_user').on(table.userId, table.answeredAt),
    check('relational_questions_answer_whole', sql`num_nulls(${table.choice}, ${table.isRight}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 4)`),
    check('relational_questions_ranges', sql`${table.step} between 0 and 39 and ${table.level} between 1 and 10 and ${table.seed} between 0 and 4294967295 and ${table.timesShown} >= 1 and ${table.choice} between 0 and 2 and ${table.timeTakenMs} >= 0`)
  ]
);

/** How long a user slept in the night before a day, and exercised on it. The day is the one where the user is. */
export const dailyLogs = pgTable(
  'daily_logs',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    day: date({ mode: 'string' }).notNull(),
    sleepMinutes: integer('sleep_minutes').notNull(),
    exerciseMinutes: integer('exercise_minutes').notNull(),
    /** How far the clock of the user was ahead of UTC. */
    utcOffsetMinutes: integer('utc_offset_minutes').notNull(),
    loggedAt: timestamp('logged_at', { withTimezone: true }).notNull().defaultNow()
  },
  table => [
    primaryKey({ columns: [table.userId, table.day] }),
    check('daily_logs_ranges', sql`${table.sleepMinutes} between 0 and 1440 and ${table.exerciseMinutes} between 0 and 1440 and ${table.utcOffsetMinutes} between -720 and 840`)
  ]
);

/** The results of IQ tests that users took outside the app, as they entered them. */
export const outsideTests = pgTable(
  'outside_tests',
  {
    userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    test: text().$type<OutsideTest>().notNull(),
    takenOn: date('taken_on', { mode: 'string' }).notNull(),
    /** The full scale score. */
    score: integer().notNull(),
    savedAt: timestamp('saved_at', { withTimezone: true }).notNull().defaultNow()
  },
  table => [
    primaryKey({ columns: [table.userId, table.test, table.takenOn] }),
    check('outside_tests_test', sql`${table.test} in ('wais-5', 'wais-iv', 'sb5', 'other')`),
    check('outside_tests_score', sql`${table.score} between 40 and case when ${table.test} = 'other' then 200 else 160 end`)
  ]
);
