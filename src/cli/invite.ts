import { invite } from '#lib/server/accounts/invites.js';
import { runCommand } from '#lib/server/cli.js';
import { closingAfter, connect } from '#lib/server/db/client.js';
import { loadInviteEnv } from '#lib/server/env.js';
import { createLogger, installProcessHandlers } from '#lib/server/log.js';

const logger = createLogger('invite');
installProcessHandlers({ logger });
await runCommand(logger, 'invite', async () => {
  const [address, ...others] = process.argv.slice(2);
  if (address === undefined || others.length > 0) throw new Error('Give one email address, such as: npm run user:invite -- someone@example.com');
  const env = loadInviteEnv();
  const { pool, db } = connect(env.DATABASE_URL, logger, { applicationName: 'iqtraining-invite', max: 1 });
  const link = await closingAfter(env.DATABASE_URL, logger, () => invite(db, logger, env.ORIGIN, address), () => pool.end());
  // Printed and not logged, because whoever has the link can choose the password.
  process.stdout.write(`\nSend this link to ${address}. It works once, for 7 days:\n${link}\n\n`);
});
