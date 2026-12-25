import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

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
    /** Where the user stood for this type. Several steps share a level. */
    step: integer().notNull(),
    level: integer().notNull(),
    seed: bigint({ mode: 'number' }).notNull(),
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
    uniqueIndex('practice_questions_one_open').on(table.userId).where(sql`${table.answeredAt} is null`),
    index('practice_questions_by_type').on(table.userId, table.type, table.id),
    check('practice_questions_answer_whole', sql`num_nulls(${table.choice}, ${table.isRight}, ${table.timeTakenMs}, ${table.answeredAt}) in (0, 4)`),
    check('practice_questions_ranges', sql`${table.step} >= 0 and ${table.level} >= 1 and ${table.seed} between 0 and 4294967295 and ${table.timesShown} >= 1 and ${table.choice} >= 0 and ${table.timeTakenMs} >= 0`)
  ]
);
