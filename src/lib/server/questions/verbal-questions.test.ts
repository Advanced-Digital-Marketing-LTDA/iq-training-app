import { describe, expect, it } from 'vitest';
import { cannotBeGuessed, draw, levels } from '../testing/questions.js';
import { RELATIONS } from './analogy.js';
import type { Question } from './index.js';

// These tests solve each question by going through every possible case, and share no rule code with the app.
type Prompt<T extends Question['type']> = Extract<Question, { type: T }>['prompt'];
const SEEDS = 60;

const total = (names: string[], costs: Record<string, number>) => names.reduce((sum, name) => sum + costs[name]!, 0);
const range = (min: number, max: number) => Array.from({ length: max - min + 1 }, (_, i) => min + i);

describe('syllogism', () => {
  type Statement = Prompt<'syllogism'>['statements'][number];
  const groupsOf = (statements: Statement[]) => [...new Set(statements.flatMap(({ subject, object }) => [subject, object]))];

  /**
   * Goes through every world the statements allow. A kind of person is the set of groups they belong to, and a world is the set of kinds that are in it.
   * `lifelike` also reads the statements as people often do: every group has someone in it, and "some are" means that some are not.
   */
  function worlds(statements: Statement[], lifelike: boolean) {
    const groups = groupsOf(statements);
    const isAboutSome = ({ form }: Statement) => form.startsWith('some');
    const inGroup = (person: number, group: string) => ((person >> groups.indexOf(group)) & 1) === 1;
    // A person who breaks an "all" or "no" statement breaks it in any company, so no world has them.
    const people = range(0, 2 ** groups.length - 1).filter(person =>
      statements.every(({ form, subject, object }) => form.startsWith('some') || !inGroup(person, subject) || inGroup(person, object) === (form === 'all'))
    );
    /** The people who fit the test, one bit each, as worlds are. */
    const bits = (test: (person: number) => boolean) => people.reduce((sum, person, i) => (test(person) ? sum + 2 ** i : sum), 0);
    const checker = ({ form, subject, object }: Statement) => {
      const both = bits(person => inGroup(person, subject) && inGroup(person, object));
      const subjectOnly = bits(person => inGroup(person, subject) && !inGroup(person, object));
      const counted = form === 'no' || form === 'some' ? both : subjectOnly;
      return (world: number) => ((world & counted) !== 0) === form.startsWith('some');
    };
    const needed = statements.map(checker);
    if (lifelike) {
      const everyone = 2 ** people.length - 1;
      const others = statements.filter(isAboutSome).map(statement => checker({ ...statement, form: statement.form === 'some' ? 'some-not' : 'some' })).filter(isTrue => isTrue(everyone));
      const members = groups.map(group => bits(person => inGroup(person, group)));
      needed.push(...others, ...members.map(some => (world: number) => (world & some) !== 0));
    }
    /** Whether some world that the statements allow passes the test. */
    const allow = (test: (world: number) => boolean) => {
      for (let world = 0; world < 2 ** people.length; world++) if (test(world) && needed.every(isTrue => isTrue(world))) return true;
      return false;
    };
    return {
      canHappen: () => allow(() => true),
      always: (statement: Statement) => {
        const isTrue = checker(statement);
        return !allow(world => !isTrue(world));
      }
    };
  }

  it.each(levels)('has one option that is true in every case the statements allow, at level %i', level => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { prompt, options, answer } = draw('syllogism', level, seed);
      const name = `level ${level} seed ${seed}`;
      const strict = worlds(prompt.statements, false);
      const lifelike = worlds(prompt.statements, true);
      expect(lifelike.canHappen(), `${name}: can happen`).toBe(true);
      expect(options, name).toHaveLength(4);
      expect(options.flatMap((option, i) => (strict.always(option) ? [i] : [])), name).toEqual([answer]);
      expect(options.flatMap((option, i) => (lifelike.always(option) ? [i] : [])), name).toEqual([answer]);
      for (const { subject, object } of options) expect(groupsOf(prompt.statements), name).toEqual(expect.arrayContaining([subject, object]));
    }
  }, 60_000);

  it('needs every statement, and leaves none out of the level', () => {
    const costs: Record<string, number> = { 'two-statements': 1, 'three-statements': 3, 'four-statements': 5, no: 2, some: 2, 'some-not': 3, shuffled: 1 };
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { statements }, options, answer, rules } = draw('syllogism', level, seed);
        const name = `level ${level} seed ${seed}`;
        const right = options[answer]!;
        for (const left of statements.keys()) {
          const rest = statements.toSpliced(left, 1);
          const known = groupsOf(rest);
          const follows = known.includes(right.subject) && known.includes(right.object) && worlds(rest, true).always(right);
          expect(follows, `${name}: without statement ${left + 1}`).toBe(false);
        }
        // Unshuffled statements lead from the first group of the right option to the second, one link at a time.
        let at: string | undefined = right.subject;
        for (const { subject, object } of statements) at = ({ [subject]: object, [object]: subject } as Record<string, string>)[at ?? ''];
        const names = [`${['two', 'three', 'four'][statements.length - 2]}-statements`, ...statements.map(({ form }) => form).filter(form => form !== 'all').sort(), ...(at === right.object ? [] : ['shuffled'])];
        expect(rules.map(({ rule }) => rule), name).toEqual(names);
        expect(total(names, costs), name).toBe(level);
        for (const rule of names) used.add(rule);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be guessed from the options alone at level %i', level => {
    const mentions = ({ subject, object }: Statement, options: Statement[]) => options.flatMap(option => [option.subject, option.object]).filter(group => group === subject || group === object).length;
    const sameForm = ({ form }: Statement, options: Statement[]) => options.filter(option => option.form === form).length;
    /** Whether both groups come up in one statement only, as the two ends of the chain do. */
    const joinsEnds = ({ subject, object }: Statement, _: Statement[], { statements }: Prompt<'syllogism'>) =>
      Number([subject, object].every(group => statements.filter(statement => statement.subject === group || statement.object === group).length === 1));
    const forms = ['all', 'no', 'some', 'some-not'].map(form => [`"${form}"`, (option: Statement) => Number(option.form === form)] as const);
    const pairOf = ({ subject, object }: Statement) => [subject, object].sort().join();
    const samePair = (option: Statement, options: Statement[]) => options.filter(other => pairOf(other) === pairOf(option)).length;
    /** Same form as the only option about its pair of groups. */
    const likeTheLoner = (option: Statement, options: Statement[]) => Number(samePair(option, options) > 1 && options.some(other => samePair(other, options) === 1 && other.form === option.form));
    cannotBeGuessed('syllogism', level, {
      ...Object.fromEntries(forms), 'common form': sameForm, 'rare form': (option, options) => -sameForm(option, options), 'common groups': mentions, 'rare groups': (option, options) => -mentions(option, options),
      'common pair': samePair, 'rare pair': (option, options) => -samePair(option, options), 'like the loner': likeTheLoner
    }, 0.51);
    cannotBeGuessed('syllogism', level, { 'joins the ends': joinsEnds }, 0.51);
  }, 60_000);
});

describe('ordering', () => {
  type Ordering = Prompt<'ordering'>;
  const orders = (names: string[]): string[][] => (names.length === 0 ? [[]] : names.flatMap((name, i) => orders(names.toSpliced(i, 1)).map(rest => [name, ...rest])));
  function fits(order: string[], clue: Ordering['clues'][number]) {
    const at = (name: string) => order.indexOf(name) + 1;
    if (clue.kind === 'before') return at(clue.name) < at(clue.other);
    if (clue.kind === 'beside') return Math.abs(at(clue.name) - at(clue.other)) === 1;
    if (clue.kind === 'not-at') return at(clue.name) !== clue.place;
    const [from, to] = clue.others.map(at).sort((a, b) => a - b) as [number, number];
    return from < at(clue.name) && at(clue.name) < to;
  }
  const whoCanStand = (names: string[], clues: Ordering['clues'], place: number) => [...new Set(orders(names).filter(order => clues.every(clue => fits(order, clue))).map(order => order[place - 1]!))];

  it.each(levels)('has one name that fits the place in every order the clues allow, and needs every clue, at level %i', level => {
    for (let seed = 0; seed < SEEDS / 2; seed++) {
      const { prompt: { names, clues, place }, options, answer } = draw('ordering', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(new Set(names).size, name).toBe(names.length);
      expect([...options].sort(), name).toEqual([...names].sort());
      expect(whoCanStand(names, clues, place), name).toEqual([options[answer]]);
      for (const left of clues.keys()) expect(whoCanStand(names, clues.toSpliced(left, 1), place).length, `${name}: without clue ${left + 1}`).toBeGreaterThan(1);
    }
  }, 60_000);

  it('grows harder by more names and more kinds of clue, which add up to the level', () => {
    const costs: Record<string, number> = { 'extra-name': 2, before: 1, 'not-at': 1, beside: 2, between: 2 };
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { names, clues }, rules } = draw('ordering', level, seed);
        const seen = [...names.slice(4).map(() => 'extra-name'), ...['before', 'not-at', 'beside', 'between'].filter(kind => clues.some(clue => clue.kind === kind))];
        expect(rules.map(({ rule }) => rule), `level ${level} seed ${seed}`).toEqual(seen);
        expect(total(seen, costs)).toBe(level);
        for (const rule of seen) used.add(rule);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be answered from the list of names or by counting who the clues mention, at level %i', level => {
    const SAMPLE = 200;
    const hits: Record<string, number> = {};
    for (let seed = 0; seed < SAMPLE; seed++) {
      const { prompt: { names, clues }, options, answer } = draw('ordering', level, seed);
      const right = options[answer]!;
      hits[`name ${names.indexOf(right) + 1}`] = (hits[`name ${names.indexOf(right) + 1}`] ?? 0) + 1;
      const counts = names.map(name => clues.filter(clue => clue.name === name || ('other' in clue && clue.other === name) || ('others' in clue && clue.others.includes(name))).length);
      for (const [guess, count] of [['most mentioned', Math.max(...counts)], ['least mentioned', Math.min(...counts)]] as const) {
        if (counts[names.indexOf(right)] === count) hits[guess] = (hits[guess] ?? 0) + 1 / counts.filter(other => other === count).length;
      }
    }
    for (const [guess, right] of Object.entries(hits)) expect(right / SAMPLE, guess).toBeLessThan(guess.startsWith('name') ? 0.36 : level === 1 ? 0.65 : 0.5);
  }, 60_000);
});

describe('rule-testing', () => {
  type Rule = Prompt<'rule-testing'>['rule'];
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  const numbers = range(1, 99);
  const truths: Record<string, (face: string | number) => boolean> = {
    vowel: face => 'AEIOU'.includes(String(face)),
    early: face => letters.indexOf(String(face)) < 13,
    even: face => Number(face) % 2 === 0,
    high: face => Number(face) > 50
  };
  const meets = (face: string | number, { traits, join }: Rule['first']) => {
    const met = traits.map(({ trait, not }) => truths[trait]!(face) !== not);
    return join === 'and' ? met.every(Boolean) : met.some(Boolean);
  };
  function breaks(letter: string, number: number, { form, first, second }: Rule) {
    const [one, two] = [first, second].map(condition => meets(condition.side === 'letter' ? letter : number, condition)) as [boolean, boolean];
    return { 'if-then': one && !two, 'only-if': one && !two, 'no-has': one && two, unless: !one && !two }[form];
  }
  /** The cards with a hidden side that would break the rule. */
  const worthTurning = (rule: Rule, cards: (string | number)[]) =>
    cards.flatMap((face, i) => ((typeof face === 'string' ? numbers.some(number => breaks(face, number, rule)) : letters.some(letter => breaks(letter, face, rule))) ? [i] : []));

  it.each(levels)('has one option with exactly the cards that could break the rule, at level %i', level => {
    for (let seed = 0; seed < SEEDS; seed++) {
      const { prompt: { rule, cards }, options, answer } = draw('rule-testing', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(options, name).toHaveLength(4);
      const right = JSON.stringify(worthTurning(rule, cards));
      expect(options.flatMap((option, i) => (JSON.stringify(option) === right ? [i] : [])), name).toEqual([answer]);
      expect(new Set(cards).size, name).toBe(cards.length);
      // Y is a vowel to some people, and O and I look like numbers. 50 is easily read as high.
      for (const card of cards) expect(['Y', 'O', 'I', 50], name).not.toContain(card);
      expect([rule.first.side, rule.second.side].sort(), name).toEqual(['letter', 'number']);
    }
  }, 60_000);

  it('grows harder by the form of the rule, "not", double conditions and more cards, which add up to the level', () => {
    const costs: Record<string, number> = { 'if-then': 1, 'only-if': 2, 'no-has': 2, unless: 3, not: 1, double: 3, 'extra-card': 1 };
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { rule, cards }, rules } = draw('rule-testing', level, seed);
        const name = `level ${level} seed ${seed}`;
        const conditions = [rule.first, rule.second];
        const double = conditions.filter(({ traits }) => traits.length === 2);
        const nots = conditions.flatMap(({ traits }) => traits.filter(({ not }) => not));
        const seen = [rule.form, ...nots.map(() => 'not'), ...double.map(() => 'double'), ...cards.slice(4 + double.length).map(() => 'extra-card')];
        expect(rules.map(({ rule: used }) => used), name).toEqual(seen);
        expect(total(seen, costs), name).toBe(level);
        for (const used_ of seen) used.add(used_);
        for (const condition of double) {
          expect(new Set(condition.traits.map(({ trait }) => trait)).size, name).toBe(2);
          // Looking at only one half of a double condition gets a card wrong.
          for (const trait of condition.traits) {
            const half = { ...condition, traits: [trait] };
            const fooled = cards.filter(face => (typeof face === 'string') === (condition.side === 'letter') && meets(face, half) !== meets(face, condition));
            expect(fooled.length, name).toBeGreaterThan(0);
          }
        }
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be guessed from the options alone at level %i', level => {
    cannotBeGuessed('rule-testing', level, { 'most cards': option => option.length, 'fewest cards': option => -option.length, 'first cards': option => -option.reduce((sum, i) => sum + i, 0) / option.length }, 0.4);
  }, 60_000);
});

describe('analogy', () => {
  const WRONG_OPTIONS = 4;
  const relations = Object.entries(RELATIONS);
  /** What goes with a word in a relation, read forwards or backwards. */
  const partners = (word: string, relation: string, reversed: boolean) =>
    RELATIONS[relation]!.pairs.filter(([from, to]) => (reversed ? to : from) === word).map(([from, to]) => (reversed ? from : to));

  /** Words that would be right as well, judged by reading, apart from the app's own list: the word asked about, then the words that also fit. */
  const ALSO_FITS: Record<string, string[]> = {
    'home palace': ['queen', 'prince'], 'home bee': ['nest'], 'home nest': ['bee', 'rabbit', 'spider'], 'home rabbit': ['nest', 'den', 'burrow'], 'home pig': ['farm', 'pen', 'barn'], 'home jail': ['fly', 'judge'], 'home monk': ['cell'], 'home soldier': ['tent'],
    'material wood': ['pencil', 'ring', 'table'], 'material sand': ['dune', 'beach', 'desert'], 'material leather': ['belt', 'trousers', 'shoe'], 'material rubber': ['belt'], 'material belt': ['rubber'], 'material flour': ['toast', 'cake'], 'material gold': ['ring', 'jewel', 'treasure', 'crown'], 'material milk': ['chocolate', 'butter'],
    'purpose telephone': ['ring'], 'purpose scales': ['balance', 'measure'], 'purpose weigh': ['balance'], 'purpose stir': ['fork'], 'purpose dig': ['spoon'], 'purpose broom': ['dust'], 'purpose kettle': ['steam', 'heat'], 'purpose iron': ['steam', 'heat'], 'purpose needle': ['thread', 'prick'], 'purpose sew': ['thread'], 'purpose sit': ['cushion', 'bed'], 'purpose bed': ['sit', 'lie'], 'purpose sleep': ['pillow', 'night'], 'purpose wash': ['bath', 'towel'], 'purpose cut': ['razor', 'saw'],
    'tool gardener': ['saw', 'pickaxe', 'scissors'], 'tool saw': ['gardener'], 'tool doctor': ['scissors', 'needle'], 'tool fisherman': ['boat', 'net'], 'tool baker': ['flour'], 'tool painter': ['brush', 'canvas'], 'tool hairdresser': ['brush', 'comb'], 'tool whistle': ['conductor'],
    'purpose climb': ['mountain', 'summit'], 'purpose row': ['river', 'lake'], 'purpose call': ['voice'], 'purpose write': ['diary'], 'purpose sweep': ['floor'], 'material cheese': ['dairy', 'cow'],
    'part toe': ['shoe', 'sock'], 'part shoe': ['toe'], 'part finger': ['glove'], 'part book': ['story', 'chapter'], 'part tree': ['wood', 'leaf', 'trunk'], 'part wall': ['cement'], 'part bicycle': ['wheel', 'spoke'], 'part pedal': ['piano'],
    'young deer': ['calf'], 'young lion': ['cub'],
    'stronger good': ['gorgeous', 'brilliant'], 'stronger ingenious': ['bright'], 'stronger clever': ['brilliant'],
    'opposite loud': ['soft'], 'opposite old': ['young'], 'opposite light': ['dark']
  };

  it('has a list of pairs where no word comes twice in a relation', () => {
    const owners = new Map<string, string>();
    for (const [relation, { pairs }] of relations) {
      const words = pairs.flatMap(([from, to]) => [from, to]);
      expect(words.filter((word, i) => words.indexOf(word) !== i), relation).toEqual([]);
      for (const [from, to] of pairs) {
        expect(owners.get(`${from} ${to}`) ?? owners.get(`${to} ${from}`), `${from} ${to}`).toBeUndefined();
        owners.set(`${from} ${to}`, relation);
      }
    }
  });

  it.each(levels)('has one option that goes with the word as the pair goes together, at level %i', level => {
    const costs: Record<string, number> = { ...Object.fromEntries(relations.map(([relation, { cost }]) => [relation, cost])), reversed: 2, 'near-word': 2 };
    for (let seed = 0; seed < 5 * SEEDS; seed++) {
      const { prompt: { pair, word }, options, answer, rules } = draw('analogy', level, seed);
      const name = `level ${level} seed ${seed}`;
      const readings = relations.flatMap(([relation]) => [false, true].filter(reversed => partners(pair[0], relation, reversed).includes(pair[1])).map(reversed => ({ relation, reversed })));
      expect(readings, name).toHaveLength(1);
      const [{ relation, reversed }] = readings as [{ relation: string; reversed: boolean }];
      const right = partners(word, relation, reversed);
      expect(options, name).toHaveLength(1 + WRONG_OPTIONS);
      expect(options.flatMap((option, i) => (right.includes(option) ? [i] : [])), name).toEqual([answer]);
      expect([...pair, word].filter(shown => options.includes(shown)), name).toEqual([]);
      expect(pair, name).not.toContain(word);
      for (const option of options) expect(option === options[answer] ? [] : ALSO_FITS[`${relation} ${word}`] ?? [], `${name}: also fits`).not.toContain(option);
      // The other wrong options are the same sort of word as the right one.
      const sort = RELATIONS[relation]!.pairs.map(([from, to]) => (reversed ? from : to));
      const near = options.filter(option => !sort.includes(option));
      // With most options of one sort, the right one doesn't stand out.
      expect(near.length, name).toBeLessThanOrEqual(2);
      const names = [relation, ...(reversed ? ['reversed'] : []), ...near.map(() => 'near-word')];
      expect(rules.map(({ rule }) => rule), name).toEqual(names);
      expect(total(names, costs), name).toBe(level);
    }
  }, 60_000);

  it('uses every relation, both ways round where that makes a difference', () => {
    const used = new Set(levels.flatMap(level => range(0, SEEDS).flatMap(seed => {
      const names = draw('analogy', level, seed).rules.map(({ rule }) => rule);
      return names.includes('reversed') ? [`${names[0]} reversed`] : [names[0]!];
    })));
    expect([...used].sort()).toEqual(relations.flatMap(([relation, { twoWay }]) => (twoWay ? [relation] : [relation, `${relation} reversed`])).sort());
  });
});
