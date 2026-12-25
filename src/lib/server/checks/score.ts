export interface CheckAnswer {
  level: number;
  /** Of a type that only the long checks have. */
  isSealed: boolean;
  /** How many options there were to choose from, which sets the chance of a lucky guess. */
  options: number;
  isRight: boolean;
}

export interface ScoredCheck {
  week: number;
  answers: readonly CheckAnswer[];
}

/** An estimate in whole points, with the range that holds the true value 95 times out of 100. */
export interface Points {
  points: number;
  low: number;
  high: number;
}

export interface Trend {
  /** Where the user stands now, on the scale of the levels: they know half the answers at this level. */
  ability: number;
  /** Points gained from the first check to the last, along the straight line that fits all the answers best. Null after one check. */
  gain: Points | null;
  /** Each check on its own, in points above the start of the line. */
  checks: (Points & { week: number })[];
}

const POINTS_PER_LEVEL = 10;
/** The abilities that are weighed lie two points apart, which is far less than a check can tell. */
const STEPS_PER_LEVEL = 5;
const LOWEST = -3;
const HIGHEST = 14;
const abilityAt = (place: number) => LOWEST + place / STEPS_PER_LEVEL;
const ABILITIES = Array.from({ length: (HIGHEST - LOWEST) * STEPS_PER_LEVEL + 1 }, (_, i) => abilityAt(i));

/** How much harder the sealed types can be than their level says, compared with the other types. It is found from the long checks, so it can't pass for a gain. */
const MOST_OFFSET = 2;
const OFFSETS = Array.from({ length: 11 }, (_, i) => (i - 5) * (MOST_OFFSET / 5));

/** The likelihoods are worked out ahead for every twentieth of a level. */
const FINE = 20;
const FIRST_FINE = (LOWEST - MOST_OFFSET) * FINE;
const FINE_COUNT = (HIGHEST + MOST_OFFSET) * FINE - FIRST_FINE + 1;
const FINE_OFFSETS = OFFSETS.map(offset => Math.round(offset * FINE));
const fineAt = (ability: number) => Math.round(ability * FINE) - FIRST_FINE;

const OUTSIDE = 0.025;

/** The logarithm of how likely one answer is at each ability. Someone who doesn't know the answer still picks the right option by luck. */
function likelihoodOf({ level, options, isRight }: CheckAnswer): Float64Array {
  return Float64Array.from({ length: FINE_COUNT }, (_, i) => {
    const isUnknown = 1 / (1 + Math.exp((FIRST_FINE + i) / FINE - level));
    const isWrong = isUnknown * (1 - 1 / options);
    return Math.log(isRight ? 1 - isWrong : isWrong);
  });
}

/** The likelihoods worked out so far. There are only as many as levels and numbers of options, and every score needs the same ones again. */
const KNOWN = new Map<string, Float64Array>();

/** The logarithm of how likely the answers are together at each ability. */
function likelihoods(answers: readonly CheckAnswer[]): Float64Array {
  return answers.reduce((table, answer) => {
    const key = `${answer.level} ${answer.options} ${answer.isRight}`;
    const one = KNOWN.get(key) ?? likelihoodOf(answer);
    KNOWN.set(key, one);
    return table.map((sum, i) => sum + one[i]!);
  }, new Float64Array(FINE_COUNT));
}

/** What is less likely than the likeliest by more than this, as a logarithm, is left out: even all of it together is less than a thousandth. */
const NEGLIGIBLE = -20;

const mostOf = (values: Float64Array): number => values.reduce((most, value) => Math.max(most, value));

const sumOf = (values: Float64Array): number => values.reduce((sum, value) => sum + value);
/** The values as shares of their total. */
const sharesOf = (values: Float64Array): Float64Array => {
  const total = sumOf(values);
  return values.map(value => value / total);
};

/** Turns logarithms of likelihoods into chances that add up to 1. */
function chancesOf(logs: Float64Array): Float64Array {
  const most = mostOf(logs);
  return sharesOf(logs.map(log => Math.exp(log - most)));
}

const meanOf = (chances: Float64Array, valueAt: (i: number) => number) => chances.reduce((sum, chance, i) => sum + chance * valueAt(i), 0);

/** The place, with its fraction, that has this share of the chances below it. Each chance is spread evenly over the step around its place. */
function placeBelow(chances: Float64Array, share: number): number {
  let below = 0;
  const i = chances.findIndex(chance => (below += chance) >= share);
  if (i < 0) throw new RangeError('No ability explains the answers');
  return i + 0.5 - (below - share) / chances[i]!;
}

/** The mean and range of a value that grows evenly with its place. */
function pointsOf(chances: Float64Array, valueAt: (i: number) => number): Points {
  // Adding 0 turns -0 into 0.
  const whole = (value: number) => Math.round(value) + 0;
  return { points: whole(meanOf(chances, valueAt)), low: whole(valueAt(placeBelow(chances, OUTSIDE))), high: whole(valueAt(placeBelow(chances, 1 - OUTSIDE))) };
}

function refuseUnscorable(checks: readonly ScoredCheck[]): void {
  if (checks.length === 0) throw new RangeError('No checks to score');
  if (checks[0]!.week !== 0 || checks.some(({ week }, i) => i > 0 && week <= checks[i - 1]!.week)) throw new RangeError('The checks must start in week 0 and go up');
  const empty = checks.find(({ answers }) => answers.length === 0);
  if (empty) throw new RangeError(`The check of week ${empty.week} has no answers`);
}

/**
 * Finds the straight line of ability over the weeks that explains all the answers, by weighing every start, end and offset of the sealed types.
 * Before the first answer each of them is as likely as any other.
 */
export function trendOf(checks: readonly ScoredCheck[]): Trend {
  refuseUnscorable(checks);
  const lastWeek = checks.at(-1)!.week;
  const count = ABILITIES.length;
  const tables = checks.map(({ week, answers }) => {
    const share = lastWeek === 0 ? 0 : week / lastWeek;
    const ofSealed = answers.filter(({ isSealed }) => isSealed);
    return {
      week,
      // A line passes this check at the sum of what its start and its end add, as a place in the likelihoods.
      fromStart: ABILITIES.map(start => start * FINE * (1 - share) - FIRST_FINE),
      fromEnd: ABILITIES.map(end => end * FINE * share),
      usual: likelihoods(answers.filter(({ isSealed }) => !isSealed)),
      sealed: ofSealed.length > 0 ? likelihoods(ofSealed) : null
    };
  });
  const sealed = tables.flatMap(({ fromStart, fromEnd, sealed: table }) => (table ? [{ fromStart, fromEnd, table }] : []));
  /** How likely the answers to the usual types are along the lines from each start to each end. */
  const usualAlong = ABILITIES.map((_, s) => tables.reduce((row, { fromStart, fromEnd, usual }) => row.map((sum, e) => sum + usual[Math.round(fromStart[s]! + fromEnd[e]!)]!), new Float64Array(count)));
  /** How likely the answers to the sealed types are along a line, for each offset. */
  const sealedAlong = (s: number, e: number) =>
    sealed.reduce((row, { fromStart, fromEnd, table }) => {
      const place = Math.round(fromStart[s]! + fromEnd[e]!);
      return row.map((sum, o) => sum + table[place - FINE_OFFSETS[o]!]!);
    }, new Float64Array(OFFSETS.length));
  // Most lines can't be right whatever the offset is. Leaving those out first saves most of the work.
  const best = usualAlong.map(mostOf);
  const s0 = best.indexOf(Math.max(...best));
  const least = best[s0]! + Math.max(...sealedAlong(s0, usualAlong[s0]!.indexOf(best[s0]!))) + NEGLIGIBLE;
  const mostSealed = sealed.reduce((sum, { table }) => sum + mostOf(table), 0);
  // After one check there is no line, only a place to stand.
  const lines = usualAlong.flatMap((row, s) => Array.from(row, (usual, e) => ({ s, e, usual })).filter(({ e, usual }) => (lastWeek > 0 || s === e) && usual + mostSealed >= least)).map(({ s, e, usual }) => ({ s, e, logs: sealedAlong(s, e).map(log => usual + log) }));
  const highest = lines.reduce((most, { logs }) => Math.max(most, mostOf(logs)), Number.NEGATIVE_INFINITY);

  const starts = new Float64Array(count);
  const ends = new Float64Array(count);
  const gains = new Float64Array(2 * count - 1);
  let offsets = new Float64Array(OFFSETS.length);
  for (const { s, e, logs } of lines) {
    const byOffset = logs.map(log => Math.exp(log - highest));
    const chance = sumOf(byOffset);
    starts[s]! += chance;
    ends[e]! += chance;
    gains[e - s + count - 1]! += chance;
    offsets = offsets.map((sum, o) => sum + byOffset[o]!);
  }

  const offset = meanOf(sharesOf(offsets), i => OFFSETS[i]!);
  const alone = tables.map(({ week, usual, sealed: table }) => ({
    week,
    chances: chancesOf(Float64Array.from(ABILITIES, ability => usual[fineAt(ability)]! + (table ? table[fineAt(ability - offset)]! : 0)))
  }));
  // A single check is its own start.
  const start = meanOf(lastWeek === 0 ? alone[0]!.chances : sharesOf(starts), i => ABILITIES[i]!);
  const each = alone.map(({ week, chances }) => ({ week, ...pointsOf(chances, i => (abilityAt(i) - start) * POINTS_PER_LEVEL) }));
  return { ability: meanOf(sharesOf(ends), i => ABILITIES[i]!), gain: lastWeek === 0 ? null : pointsOf(sharesOf(gains), i => ((i - (count - 1)) / STEPS_PER_LEVEL) * POINTS_PER_LEVEL), checks: each };
}
