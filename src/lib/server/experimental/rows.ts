import { and, desc, eq, isNotNull } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { Database, Transaction } from '../db/client.js';
import type { nBackRounds, relationalQuestions } from '../db/schema.js';
import { refuse, type RefusalReason } from '../refusal.js';

type ExerciseTable = typeof nBackRounds | typeof relationalQuestions;

export interface ExerciseRows<Row> {
  /** Logs that a request for this row is refused, and throws. */
  refuse(logger: Logger, userId: string, id: number, reason: RefusalReason): never;
  /** The row of this user, and never that of another one. */
  own(db: Database | Transaction, logger: Logger, userId: string, id: number): Promise<Row>;
  /** The last one that the user finished. */
  lastAnswered(db: Transaction, userId: string): Promise<Row | undefined>;
}

/** Reads the rounds or questions of an exercise. The logs call their id `idName`, and `missing` is the answer when there is none. */
export function exerciseRows<Table extends ExerciseTable>(table: Table, idName: 'roundId' | 'questionId', missing: RefusalReason): ExerciseRows<Table['$inferSelect']> {
  const refuseRow = (logger: Logger, userId: string, id: number, reason: RefusalReason): never => refuse(logger, 'Exercise', reason, { userId, [idName]: id });
  return {
    refuse: refuseRow,
    async own(db, logger, userId, id) {
      if (!Number.isSafeInteger(id)) refuseRow(logger, userId, id, missing);
      const [row] = await db.select().from(table as ExerciseTable).where(and(eq(table.id, id), eq(table.userId, userId)));
      return row ?? refuseRow(logger, userId, id, missing);
    },
    async lastAnswered(db, userId) {
      const [last] = await db.select().from(table as ExerciseTable).where(and(eq(table.userId, userId), isNotNull(table.answeredAt))).orderBy(desc(table.id)).limit(1);
      return last;
    }
  };
}
