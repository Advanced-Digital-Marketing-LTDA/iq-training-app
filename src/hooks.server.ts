import { type ServerInit, sequence } from '@sveltejs/kit/hooks';
import { building } from '$app/env';
import { createSessionHandle } from '#lib/server/accounts/request.js';
import { connectWebDatabase, webDatabase } from '#lib/server/db/web.js';
import { loadWebEnv } from '#lib/server/env.js';
import { installProcessHandlers, log } from '#lib/server/log.js';
import { createHandle, createHandleError } from '#lib/server/request-hooks.js';

export const init: ServerInit = async () => {
  installProcessHandlers({ logger: log });
  if (building) return;
  const env = loadWebEnv();
  log.info({ origin: env.ORIGIN, commit: env.SOURCE_COMMIT, logLevel: env.LOG_LEVEL, addressHeader: env.ADDRESS_HEADER ?? 'none' }, 'Web server starting');
  await connectWebDatabase(env.DATABASE_URL, log);
};

export const handle = sequence(createHandle(log), createSessionHandle(() => webDatabase().db));
export const handleError = createHandleError(log);
