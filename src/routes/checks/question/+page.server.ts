import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { answerCheck, currentCheckQuestion } from '#lib/server/checks/checks.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerRefusal, readAnswer, Refusal } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return (await currentCheckQuestion(webDatabase().db, locals.log, user.id)) ?? redirect(303, '/checks');
};

export const actions = {
  default: async ({ request, locals }) => {
    const user = requireUser(locals);
    const answer = await readAnswer(request, locals.log);
    if (!answer) return fail(400, { message: 'Choose an answer first.' });
    const { isFinished } = await answerCheck(webDatabase().db, locals.log, user.id, answer.id, answer.choice).catch((err: unknown) => {
      if (err instanceof Refusal && err.reason === 'already-answered') return { isFinished: null };
      return answerRefusal(locals, err);
    });
    if (isFinished === null) return fail(409, { message: 'You already answered this question.', isAnswered: true });
    redirect(303, isFinished ? '/checks' : '/checks/question');
  }
} satisfies Actions;
