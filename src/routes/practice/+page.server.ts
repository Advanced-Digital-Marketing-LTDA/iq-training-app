import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerQuestion, currentQuestion } from '#lib/server/practice/practice.js';
import { answerRefusal, readAnswer, Refusal } from '#lib/server/refusal.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return { question: await currentQuestion(webDatabase().db, locals.log, user.id) };
};

export const actions = {
  default: async ({ request, locals }) => {
    const user = requireUser(locals);
    const answer = await readAnswer(request, locals.log);
    if (!answer) return fail(400, { message: 'Choose an answer first.' });
    const { id, choice } = answer;
    try {
      await answerQuestion(webDatabase().db, locals.log, user.id, id, choice);
    } catch (err) {
      if (err instanceof Refusal && err.reason === 'already-answered') return fail(409, { message: 'You already answered this question.', answered: id });
      answerRefusal(locals, err);
    }
    redirect(303, `/practice/${id}`);
  }
} satisfies Actions;
