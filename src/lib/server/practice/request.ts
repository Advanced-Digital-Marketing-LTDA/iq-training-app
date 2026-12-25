import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from '../accounts/request.js';
import { webDatabase } from '../db/web.js';
import { answerRefusal, readAnswer, Refusal } from '../refusal.js';
import { answerQuestion } from './practice.js';

/** Takes the answer that a form sends, and leads to its explanation. */
export async function takeAnswer({ request, locals }: { request: Request; locals: App.Locals }) {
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
