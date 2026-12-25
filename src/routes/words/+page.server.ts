import { requireUser } from '#lib/server/accounts/request.js';
import { takeAnswerWith } from '#lib/server/answer-form.js';
import { webDatabase } from '#lib/server/db/web.js';
import { answerCard, currentCard } from '#lib/server/vocabulary/reviews.js';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals }) => {
  const user = requireUser(locals);
  return currentCard(webDatabase().db, locals.log, user.id);
};

export const actions = {
  default: event => takeAnswerWith(event, '/words', (userId, { id, choice }) => answerCard(webDatabase().db, event.locals.log, userId, id, choice))
} satisfies Actions;
