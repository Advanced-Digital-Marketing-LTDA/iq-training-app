import type { Question } from './index.js';

/** What the user sees before answering. The answer, the rules and the seed they follow from stay on the server. */
export type Shown<Q extends Question = Question> = Q extends Question ? { id: number } & Pick<Q, 'type' | 'prompt' | 'options'> : never;

/** Names what the user gets, so that nothing a generator may add later reaches the browser. */
export function shownAs<Q extends Question>(id: number, { type, prompt, options }: Q): Shown<Q> {
  // Taken apart, TypeScript no longer knows that the prompt and options belong to the type.
  return { id, type, prompt, options } as unknown as Shown<Q>;
}
