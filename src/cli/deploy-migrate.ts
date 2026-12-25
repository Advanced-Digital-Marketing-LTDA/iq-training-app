import { runCommand } from '#lib/server/cli.js';
import { migrateOnDeploy } from '#lib/server/db/migrate.js';
import { createLogger, installProcessHandlers } from '#lib/server/log.js';

const logger = createLogger('migrate');
installProcessHandlers({ logger });
await runCommand(logger, 'deploy-migrate', () => migrateOnDeploy(process.env, logger, 'drizzle'));
