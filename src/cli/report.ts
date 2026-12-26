import { runCommand } from '#lib/server/cli.js';
import { closingAfter, connect } from '#lib/server/db/client.js';
import { loadReportEnv } from '#lib/server/env.js';
import { compareExercises } from '#lib/server/experimental/comparison.js';
import { createLogger, installProcessHandlers } from '#lib/server/log.js';
import { matchOutsideTests } from '#lib/server/outside-tests/match.js';
import { finishers, testedUsers } from '#lib/server/pooled.js';
import { sayReport } from '#lib/server/report.js';

const logger = createLogger('report');
installProcessHandlers({ logger });
await runCommand(logger, 'report', async () => {
  const { DATABASE_URL } = loadReportEnv();
  const { pool, db } = connect(DATABASE_URL, logger, { applicationName: 'iqtraining-report', max: 1 });
  const report = await closingAfter(
    DATABASE_URL,
    logger,
    async () => sayReport(compareExercises(logger, await finishers(db, logger)), matchOutsideTests(logger, await testedUsers(db, logger))),
    () => pool.end()
  );
  process.stdout.write(`\n${report}\n\n`);
});
