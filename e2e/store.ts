import { eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import { connect, type Database } from '../src/lib/server/db/client.js';
import { users } from '../src/lib/server/db/schema.js';
import { captureLogs } from '../src/lib/server/testing/log-capture.js';

/** Stores something for a user of the running app, through the app's own code. */
export async function storeFor(email: string, store: (db: Database, logger: Logger, userId: string) => Promise<void>): Promise<void> {
  const { logger } = captureLogs();
  const { pool, db } = connect(process.env.DATABASE_URL!, logger, { applicationName: 'iqtraining-e2e', max: 2 });
  try {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    await store(db, logger, user!.id);
  } finally {
    await pool.end();
  }
}
