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

export const POINTS_PER_LEVEL = 10;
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
  // Practice has thousands of answers but only a few kinds, so each kind is added once, times how many there are.
  const kinds = Map.groupBy(answers, ({ level, options, isRight }) => `${level} ${options} ${isRight}`);
  return [...kinds].reduce((table, [key, same]) => {
    const one = KNOWN.get(key) ?? likelihoodOf(same[0]!);
    KNOWN.set(key, one);
    return table.map((sum, i) => sum + same.length * one[i]!);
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
  // The loops run tens of thousands of times for each score, so they add to one array instead of making a new one each time.
  /** How likely the answers to the usual types are along the line from each start to each end. */
  const usualAlong = new Float64Array(count * count);
  for (const { fromStart, fromEnd, usual } of tables) {
    let line = 0;
    for (const begin of fromStart) for (const end of fromEnd) usualAlong[line++]! += usual[Math.round(begin + end)]!;
  }
  /** How likely all the answers are along each of these lines, for each offset in turn. */
  const allAlong = (lines: readonly { s: number; e: number }[]) => {
    const logs = new Float64Array(lines.length * OFFSETS.length);
    lines.forEach(({ s, e }, i) => logs.fill(usualAlong[s * count + e]!, i * OFFSETS.length, (i + 1) * OFFSETS.length));
    for (const { fromStart, fromEnd, table } of sealed) {
      let place = 0;
      for (const { s, e } of lines) {
        const usualPlace = Math.round(fromStart[s]! + fromEnd[e]!);
        for (const offset of FINE_OFFSETS) logs[place++]! += table[usualPlace - offset]!;
      }
    }
    return logs;
  };
  // Most lines can't be right whatever the offset is. Leaving those out first saves most of the work.
  const lineAt = (i: number) => ({ s: Math.floor(i / count), e: i % count });
  const least = mostOf(allAlong([lineAt(usualAlong.indexOf(mostOf(usualAlong)))])) + NEGLIGIBLE;
  const mostSealed = sealed.reduce((sum, { table }) => sum + mostOf(table), 0);
  const lines: { s: number; e: number }[] = [];
  usualAlong.forEach((usual, i) => {
    if (usual + mostSealed < least) return;
    const line = lineAt(i);
    // After one check there is no line, only a place to stand.
    if (lastWeek > 0 || line.s === line.e) lines.push(line);
  });
  const chances = chancesOf(allAlong(lines));

  const starts = new Float64Array(count);
  const ends = new Float64Array(count);
  const gains = new Float64Array(2 * count - 1);
  const offsets = new Float64Array(OFFSETS.length);
  let place = 0;
  for (const { s, e } of lines) {
    let along = 0;
    for (let o = 0; o < OFFSETS.length; o++) {
      const chance = chances[place++]!;
      along += chance;
      offsets[o]! += chance;
    }
    starts[s]! += along;
    ends[e]! += along;
    gains[e - s + count - 1]! += along;
  }

  const offset = meanOf(offsets, i => OFFSETS[i]!);
  const alone = tables.map(({ week, usual, sealed: table }) => ({
    week,
    chances: chancesOf(Float64Array.from(ABILITIES, ability => usual[fineAt(ability)]! + (table ? table[fineAt(ability - offset)]! : 0)))
  }));
  // A single check is its own start.
  const start = meanOf(lastWeek === 0 ? alone[0]!.chances : starts, i => ABILITIES[i]!);
  const each = alone.map(({ week, chances }) => ({ week, ...pointsOf(chances, i => (abilityAt(i) - start) * POINTS_PER_LEVEL) }));
  return { ability: meanOf(ends, i => ABILITIES[i]!), gain: lastWeek === 0 ? null : pointsOf(gains, i => ((i - (count - 1)) / STEPS_PER_LEVEL) * POINTS_PER_LEVEL), checks: each };
}
