import { redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { finishRound, openRound } from '#lib/server/experimental/rounds.js';
import { currentExercise } from '#lib/server/planner/session.js';
import { answerRefusal, wholeNumber } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  const { db } = webDatabase();
  const isUp = (await currentExercise(db, locals.log, user.id)) === 'n-back';
  return { round: isUp ? await openRound(db, locals.log, user.id) : null };
};

/** The trials that a field lists, with NaN for whatever is not one. */
function trialsIn(field: FormDataEntryValue | null): number[] {
  if (field === '') return [];
  return typeof field === 'string' ? field.split(',').map(wholeNumber) : [Number.NaN];
}

export const actions = {
  default: async ({ request, locals }) => {
    const user = requireUser(locals);
    const fields = await request.formData();
    const roundId = wholeNumber(fields.get('round'));
    const pressed = { place: trialsIn(fields.get('place')), letter: trialsIn(fields.get('letter')) };
    await finishRound(webDatabase().db, locals.log, user.id, roundId, wholeNumber(fields.get('seed')), pressed).catch((err: unknown) => answerRefusal(locals, err));
    redirect(303, `/exercise/n-back/${roundId}`);
  }
} satisfies Actions;
