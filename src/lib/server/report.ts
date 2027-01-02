import type { Comparison, Look } from './experimental/comparison.js';
import type { Exercise } from './experimental/rotation.js';
import { type GainMatch, type LevelMatch, type Match, PEOPLE_NEEDED, type Shown } from './outside-tests/match.js';

const NAMES: Record<Exercise, string> = { 'n-back': 'N-back', relational: 'Relational reasoning' };

/** The number with this many decimals. It is rounded first, so one that rounds to zero is never written as -0. */
const inDecimals = (value: number, places: number) => (Math.round(value * 10 ** places) / 10 ** places).toFixed(places);
const oneDecimal = (value: number) => inDecimals(value, 1);

function sayLook({ users, lead, better }: Look): string {
  const verdict = better ? `${NAMES[better]} adds more to the score.` : 'No clear difference.';
  return `First ${users} users: ${verdict} N-back minus relational reasoning, six weeks of each: ${oneDecimal(lead.points)} points, range ${oneDecimal(lead.low)} to ${oneDecimal(lead.high)}.`;
}

function sayFinding<Finding>(what: string, { people, finding }: Shown<Finding>, say: (finding: Finding) => string): string {
  const said = finding ? `${say(finding)} (${people} people)` : `${people} of the ${PEOPLE_NEEDED} people needed.`;
  return `${what}: ${said}`;
}

const sayLevel = ({ base, perPoint, correlation, within }: LevelMatch) =>
  `outside score = ${oneDecimal(base)} + ${inDecimals(perPoint, 2)} x level in points. Correlation ${inDecimals(correlation, 2)}. 95 of 100 people are within ${oneDecimal(within)} IQ points of it.`;

const sayGain = ({ appPoints, outside }: GainMatch) => `${oneDecimal(appPoints)} points in the app went with ${oneDecimal(outside.points)} IQ points outside, range ${oneDecimal(outside.low)} to ${oneDecimal(outside.high)}. Taking an IQ test twice raises its score too.`;

/** What all users together show, for whoever runs the app. */
export function sayReport({ finishers, looks, nextLook }: Comparison, { level, gain }: Match): string {
  const next = nextLook === null ? '' : ` The next comparison comes at ${nextLook}.`;
  return [
    'Experimental exercises',
    `${finishers} users who trained have come to the end of 12 weeks.${next}`,
    ...looks.map(sayLook),
    '',
    'Outside IQ tests',
    sayFinding('Level at the first check', level, sayLevel),
    sayFinding('Average gain after 12 weeks or more', gain, sayGain)
  ].join('\n');
}
