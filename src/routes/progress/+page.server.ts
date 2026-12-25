import { fail } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { readLog, saveLog } from '#lib/server/habits/log.js';
import { dayOf } from '#lib/server/habits/weeks.js';
import { progressOf } from '#lib/server/progress.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return { ...(await progressOf(webDatabase().db, locals.log, user.id)), today: dayOf(new Date()) };
};

export const actions = {
  default: async ({ request, locals }) => {
    const user = requireUser(locals);
    const read = readLog(await request.formData(), locals.log, new Date());
    if ('message' in read) return fail(400, { message: read.message });
    await saveLog(webDatabase().db, locals.log, user.id, read.log);
    return { saved: read.log.day };
  }
} satisfies Actions;
