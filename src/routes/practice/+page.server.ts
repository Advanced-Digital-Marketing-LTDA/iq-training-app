import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '#lib/server/accounts/request.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerRefusal, wholeNumber } from '#lib/server/practice/http.js';
import { answerQuestion, currentQuestion, PracticeRefusal } from '#lib/server/practice/practice.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals }) => {
  const user = requireUser(locals);
  return { question: await currentQuestion(webDatabase().db, locals.log, user.id) };
};

export const actions = {
  default: async ({ request, locals }) => {
    const user = requireUser(locals);
    const fields = await request.formData();
    const id = wholeNumber(fields.get('question'));
    const choice = fields.get('choice');
    if (choice === null && !Number.isNaN(id)) {
      locals.log.warn({ questionId: id }, 'Answer sent without a choice');
      return fail(400, { message: 'Choose an answer first.' });
    }
    try {
      await answerQuestion(webDatabase().db, locals.log, user.id, id, wholeNumber(choice));
    } catch (err) {
      if (err instanceof PracticeRefusal && err.reason === 'already-answered') return fail(409, { message: 'You already answered this question.', answered: id });
      answerRefusal(locals, err);
    }
    redirect(303, `/practice/${id}`);
  }
} satisfies Actions;
