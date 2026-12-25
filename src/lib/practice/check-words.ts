import type { CardRule, Condition, Contents, CubeView, Face, Scale, Trait } from '#lib/server/questions/question.js';
import { STEADY, TURNING } from './symbols.js';

const TRAITS: Record<Trait['trait'], { is: string; not: string }> = {
  vowel: { is: 'is a vowel', not: 'is not a vowel' },
  early: { is: 'comes before N', not: 'does not come before N' },
  even: { is: 'is even', not: 'is not even' },
  high: { is: 'is more than 50', not: 'is not more than 50' }
};

function sayCondition({ side, traits, join }: Condition): string {
  const said = traits.map(({ trait, not }) => TRAITS[trait][not ? 'not' : 'is']);
  return `the ${side} ${said.join(` ${join} `)}${join === 'or' && traits.length > 1 ? ' (or both)' : ''}`;
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** The rule about the cards in a sentence. */
export function sayCardRule({ form, first, second }: CardRule): string {
  const [one, other] = [sayCondition(first), sayCondition(second)];
  switch (form) {
    case 'if-then':
      return `If ${one}, then ${other}.`;
    case 'only-if':
      return `${capital(one)} only if ${other}.`;
    case 'no-has':
      return `There is no card on which ${one} while ${other}.`;
    case 'unless':
      return `${capital(one)} unless ${other}.`;
  }
}

export const sayCards = (places: readonly number[], { cards }: Contents['rule-testing']['prompt']): string => places.map(place => cards[place]).join(', ');

/** The symbols on one side of a scale, such as "2 × ring and 1 × disc". */
export const sayWeights = (symbols: readonly number[]): string =>
  [...Map.groupBy(symbols, symbol => symbol)].map(([symbol, same]) => `${same.length} × ${STEADY[symbol]!.name}`).join(' and ');

export const sayScale = ({ left, right }: Scale): string => `${sayWeights(left)} weigh the same as ${sayWeights(right)}`;

/** A face in words. The symbols of a cube without directions all have the turn 0. */
export const sayFace = ({ symbol, turn }: Face, directed: boolean): string => (directed ? `${TURNING[symbol]!.name} turned ${turn * 90} degrees` : STEADY[symbol]!.name);

export const sayCube = ({ top, front, right }: CubeView, { directed }: Contents['cube-net']['prompt']): string =>
  `Top: ${sayFace(top, directed)}; front: ${sayFace(front, directed)}; right: ${sayFace(right, directed)}`;
