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
const fineAt = (ability: number) => Math.round(ability * FINE) - FIRST_FINE;

const OUTSIDE = 0.025;

/** The logarithm of how likely the answers are at each ability. Someone who doesn't know the answer still picks the right option by luck. */
function likelihoods(answers: readonly CheckAnswer[]): Float64Array {
  const table = new Float64Array(FINE_COUNT);
  for (const { level, options, isRight } of answers) {
    for (let i = 0; i < FINE_COUNT; i++) {
      const isUnknown = 1 / (1 + Math.exp((FIRST_FINE + i) / FINE - level));
      const isWrong = isUnknown * (1 - 1 / options);
      table[i]! += Math.log(isRight ? 1 - isWrong : isWrong);
    }
  }
  return table;
}

/** Turns logarithms of likelihoods into chances that add up to 1. */
function chancesOf(logs: Float64Array): Float64Array {
  let most = Number.NEGATIVE_INFINITY;
  for (const log of logs) most = Math.max(most, log);
  const chances = logs.map(log => Math.exp(log - most));
  let total = 0;
  for (const chance of chances) total += chance;
  return chances.map(chance => chance / total);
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
  const tables = checks.map(({ week, answers }) => ({
    week,
    share: lastWeek === 0 ? 0 : week / lastWeek,
    usual: likelihoods(answers.filter(({ isSealed }) => !isSealed)),
    sealed: answers.some(({ isSealed }) => isSealed) ? likelihoods(answers.filter(({ isSealed }) => isSealed)) : null
  }));
  const sealed = tables.flatMap(({ share, sealed: table }) => (table ? [{ share, table }] : []));
  const count = ABILITIES.length;
  const logs = new Float64Array(count * count * OFFSETS.length).fill(Number.NEGATIVE_INFINITY);
  for (let s = 0; s < count; s++) {
    for (let e = 0; e < count; e++) {
      // After one check there is no line, only a place to stand.
      if (lastWeek === 0 && s !== e) continue;
      const at = (share: number) => ABILITIES[s]! + (ABILITIES[e]! - ABILITIES[s]!) * share;
      let known = 0;
      for (const { share, usual } of tables) known += usual[fineAt(at(share))]!;
      for (let o = 0; o < OFFSETS.length; o++) {
        let log = known;
        for (const { share, table } of sealed) log += table[fineAt(at(share) - OFFSETS[o]!)]!;
        logs[(s * count + e) * OFFSETS.length + o] = log;
      }
    }
  }

  const starts = new Float64Array(count);
  const ends = new Float64Array(count);
  const offsets = new Float64Array(OFFSETS.length);
  const gains = new Float64Array(2 * count - 1);
  chancesOf(logs).forEach((chance, i) => {
    if (chance === 0) return;
    const o = i % OFFSETS.length;
    const e = Math.floor(i / OFFSETS.length) % count;
    const s = Math.floor(i / OFFSETS.length / count);
    starts[s]! += chance;
    ends[e]! += chance;
    offsets[o]! += chance;
    gains[e - s + count - 1]! += chance;
  });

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
