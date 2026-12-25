import { fail, redirect } from '@sveltejs/kit';
import { requireUser } from './accounts/request.js';
import { answerRefusal, readAnswer, Refusal } from './refusal.js';

type Store = (userId: string, answer: { id: number; choice: number }) => Promise<unknown>;

/** Takes the answer that a form sends, stores it, and leads to its explanation under this path. */
export async function takeAnswerWith({ request, locals }: { request: Request; locals: App.Locals }, path: string, store: Store) {
  const user = requireUser(locals);
  const answer = await readAnswer(request, locals.log);
  if (!answer) return fail(400, { message: 'Choose an answer first.' });
  try {
    await store(user.id, answer);
  } catch (err) {
    if (err instanceof Refusal && err.reason === 'already-answered') return fail(409, { message: 'You already answered this question.', answered: answer.id });
    answerRefusal(locals, err);
  }
  redirect(303, `${path}/${answer.id}`);
}
