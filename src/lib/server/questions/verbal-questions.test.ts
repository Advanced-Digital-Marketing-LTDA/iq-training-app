import { describe, expect, it } from 'vitest';
import { cannotBeGuessed, draw, forAnyQuestion, levels, range, SEEDS } from '../testing/questions.js';
import { RELATIONS } from './analogy.js';
import type { Question } from './index.js';
import { NOUN_FIELDS, VERB_FIELDS } from './odd-word-out.js';

// These tests solve each question by going through every possible case, and share no rule code with the app.
type Prompt<T extends Question['type']> = Extract<Question, { type: T }>['prompt'];

const total = (names: string[], costs: Record<string, number>) => names.reduce((sum, name) => sum + costs[name]!, 0);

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

  it('has one option that is true in every case the statements allow', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt, options, answer } = draw('syllogism', level, seed);
      const name = `level ${level} seed ${seed}`;
      const strict = worlds(prompt.statements, false);
      const lifelike = worlds(prompt.statements, true);
      expect(lifelike.canHappen(), `${name}: can happen`).toBe(true);
      expect(options, name).toHaveLength(4);
      expect(options.flatMap((option, i) => (strict.always(option) ? [i] : [])), name).toEqual([answer]);
      expect(options.flatMap((option, i) => (lifelike.always(option) ? [i] : [])), name).toEqual([answer]);
      for (const { subject, object } of options) expect(groupsOf(prompt.statements), name).toEqual(expect.arrayContaining([subject, object]));
    });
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
      'common form': sameForm, 'rare form': (option, options) => -sameForm(option, options), 'common groups': mentions, 'rare groups': (option, options) => -mentions(option, options),
      'common pair': samePair, 'rare pair': (option, options) => -samePair(option, options), 'like the loner': likeTheLoner
    }, 0.32);
    // Two of the four options have each form and two join the ends, so knowing one of them can't do better than half.
    cannotBeGuessed('syllogism', level, { ...Object.fromEntries(forms), 'joins the ends': joinsEnds }, 0.501);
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

  it('has one name that fits the place in every order the clues allow, and needs every clue', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt: { names, clues, place }, options, answer } = draw('ordering', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(new Set(names).size, name).toBe(names.length);
      expect([...options].sort(), name).toEqual([...names].sort());
      expect(whoCanStand(names, clues, place), name).toEqual([options[answer]]);
      for (const left of clues.keys()) expect(whoCanStand(names, clues.toSpliced(left, 1), place).length, `${name}: without clue ${left + 1}`).toBeGreaterThan(1);
    });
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
    const mentions = (name: string, _: string[], { clues }: Ordering) =>
      clues.filter(clue => clue.name === name || ('other' in clue && clue.other === name) || ('others' in clue && clue.others.includes(name))).length;
    const places = range(1, 4).map(place => [`name ${place}`, (name: string, _: string[], { names }: Ordering) => Number(names[place - 1] === name)] as const);
    cannotBeGuessed('ordering', level, Object.fromEntries(places), 0.36);
    // At level 1 the few clues have to be about the person who stands there, often in the middle of the line.
    cannotBeGuessed('ordering', level, { 'most mentioned': mentions, 'least mentioned': (name, options, prompt) => -mentions(name, options, prompt) }, level === 1 ? 0.6 : 0.42);
  }, 60_000);
});

describe('deduction', () => {
  type Clue = Prompt<'deduction'>['clues'][number];
  type Attendance = Clue['first'];
  const peopleIn = (clues: Clue[]) => [...new Set(clues.flatMap(clue => ('second' in clue ? [clue.first.name, clue.second.name] : [clue.first.name])))];

  /** Everyone who comes, in each way that the clues allow. */
  function guestLists(people: string[], clues: Clue[]): string[][] {
    const lists = range(0, 2 ** people.length - 1).map(bits => people.filter((_, i) => (bits >> i) & 1));
    return lists.filter(list => clues.every(clue => {
      const one = isTrue(clue.first, list);
      if (clue.form === 'fact') return one;
      const two = isTrue(clue.second, list);
      return { if: !one || two, either: one || two, 'not-both': !(one && two) }[clue.form];
    }));
  }
  const isTrue = ({ name, isComing }: Attendance, list: string[]) => list.includes(name) === isComing;

  it('has one option that is true whoever comes, as far as the clues allow', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt: { clues }, options, answer } = draw('deduction', level, seed);
      const name = `level ${level} seed ${seed}`;
      const lists = guestLists(peopleIn(clues), clues);
      expect(lists.length, name).toBeGreaterThan(0);
      expect(options.flatMap((option, i) => (lists.every(list => isTrue(option, list)) ? [i] : [])), name).toEqual([answer]);
      // Two people, each coming and not coming. The clues leave the other person open.
      expect(options, name).toHaveLength(4);
      const other = options.filter(option => option.name !== options[answer]!.name);
      expect(other.map(({ isComing }) => isComing).toSorted(), name).toEqual([false, true]);
      expect(new Set(other.map(option => option.name)).size, name).toBe(1);
      for (const option of other) expect(lists.some(list => isTrue(option, list)), name).toBe(true);
    });
  }, 60_000);

  it('needs every clue but the one about the other person, which has the form of the last step', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt: { clues }, options, answer } = draw('deduction', level, seed);
      const name = `level ${level} seed ${seed}`;
      const right = options[answer]!;
      const other = options.find(option => option.name !== right.name)!.name;
      const spare = clues.filter((_, left) => guestLists(peopleIn(clues), clues.toSpliced(left, 1)).every(list => isTrue(right, list)));
      expect(spare, name).toHaveLength(1);
      expect(peopleIn(spare), name).toContain(other);
      const last = clues.filter(clue => clue !== spare[0] && peopleIn([clue]).includes(right.name));
      expect(last.map(({ form }) => form), name).toEqual(spare.map(({ form }) => form));
    });
  }, 60_000);

  it('grows harder by more steps and harder kinds, which add up to the level', () => {
    const costs: Record<string, number> = { forward: 1, backward: 2, either: 2, 'not-both': 2 };
    const used = new Set<string>();
    for (const level of levels) {
      for (let seed = 0; seed < SEEDS; seed++) {
        const { prompt: { clues }, rules } = draw('deduction', level, seed);
        const known = clues.filter(({ form }) => form === 'fact').map(({ first }) => first);
        expect(known).toHaveLength(1);
        const steps: string[] = [];
        // Goes on from each person that is known, by hand rules instead of guest lists.
        for (const { name, isComing } of known) {
          for (const clue of clues) {
            if (clue.form === 'fact') continue;
            for (const [here, there] of [[clue.first, clue.second], [clue.second, clue.first]] as const) {
              if (here.name !== name || known.some(person => person.name === there.name)) continue;
              const holds = here.isComing === isComing;
              const step = clue.form === 'if' ? (here === clue.first ? holds && 'forward' : !holds && 'backward') : clue.form === 'either' ? !holds && 'either' : holds && 'not-both';
              if (!step) continue;
              steps.push(step);
              known.push({ name: there.name, isComing: clue.form === 'not-both' || step === 'backward' ? !there.isComing : there.isComing });
            }
          }
        }
        expect(rules.map(({ rule }) => rule), `level ${level} seed ${seed}`).toEqual(steps);
        expect(total(steps, costs)).toBe(level);
        for (const step of steps) used.add(step);
      }
    }
    expect([...used].sort()).toEqual(Object.keys(costs).sort());
  }, 60_000);

  it.each(levels)('cannot be guessed from who the clues mention, or how, at level %i', level => {
    const said = ({ name, isComing }: Attendance, _: Attendance[], { clues }: Prompt<'deduction'>) =>
      clues.filter(clue => 'second' in clue && [clue.first, clue.second].some(person => person.name === name && person.isComing === isComing)).length;
    const mentions = ({ name }: Attendance, _: Attendance[], { clues }: Prompt<'deduction'>) => clues.filter(clue => peopleIn([clue]).includes(name)).length;
    const early = ({ name }: Attendance, _: Attendance[], { clues }: Prompt<'deduction'>) => -clues.findIndex(clue => peopleIn([clue]).includes(name));
    cannotBeGuessed('deduction', level, { coming: ({ isComing }) => Number(isComing), 'not coming': ({ isComing }) => Number(!isComing), 'most mentioned': mentions, 'mentioned first': early, 'mentioned last': (option, options, prompt) => -early(option, options, prompt) }, 0.36);
    // Takes what a clue says about someone without checking whether it applies: a "then" part first, and otherwise whatever the clue could give.
    const isSame = (one: Attendance, two: Attendance) => one.name === two.name && one.isComing === two.isComing;
    const opposite = ({ name, isComing }: Attendance) => ({ name, isComing: !isComing });
    const couldGive = (option: Attendance, clue: Prompt<'deduction'>['clues'][number]) => {
      if (clue.form === 'fact') return 0;
      if (clue.form === 'if') return isSame(clue.second, option) ? 2 : Number(isSame(clue.first, opposite(option)));
      return Number([clue.first, clue.second].some(said => isSame(clue.form === 'either' ? said : opposite(said), option)));
    };
    const likely = (option: Attendance, _: Attendance[], { clues }: Prompt<'deduction'>) => Math.max(...clues.map(clue => couldGive(option, clue)));
    cannotBeGuessed('deduction', level, { 'given by a clue that may not apply': likely, 'not given by any clue': (...asked) => -likely(...asked) }, 0.501);
    const inThen = ({ name }: Attendance, _: Attendance[], { clues }: Prompt<'deduction'>) => clues.filter(clue => clue.form === 'if' && clue.second.name === name).length;
    cannotBeGuessed('deduction', level, { 'in a “then” part': inThen, 'in an “if” part': (...asked) => -inThen(...asked) }, 0.55);
    // The words of an option come up in a clue for the right one and for the open one, so this can't do better than half.
    cannotBeGuessed('deduction', level, { 'said in a clue': said, 'not said in a clue': (option, options, prompt) => -said(option, options, prompt) }, 0.501);
  }, 60_000);
});

describe('odd word out', () => {
  const kinds = [NOUN_FIELDS, VERB_FIELDS];
  const homes = kinds.flatMap((fields, kind) => Object.entries(fields).flatMap(([field, groups]) => Object.entries(groups).flatMap(([group, { common, rare }]) => [...common.map(word => ({ word, kind, field, group, isRare: false })), ...rare.map(word => ({ word, kind, field, group, isRare: true }))])));
  const homeOf = (word: string) => homes.find(home => home.word === word)!;

  it('has groups that share no word with each other, or with the word pairs kept for the checks', () => {
    const words = homes.map(({ word }) => word);
    expect(words.filter((word, i) => words.indexOf(word) !== i)).toEqual([]);
    const kept = new Set(Object.values(RELATIONS).flatMap(({ pairs }) => pairs.flat(2)));
    expect(words.filter(word => kept.has(word))).toEqual([]);
  });

  it('has four words that belong together and one that does not, by the rules that add up to the level', async () => {
    const costs: Record<string, number> = { 'other-field': 1, 'wide-group': 3, 'same-field': 5, 'rare-word': 1 };
    await forAnyQuestion((level, seed) => {
      const { prompt: { words }, options, answer, rules } = draw('odd-word-out', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(options, name).toEqual(words);
      expect(new Set(words).size, name).toBe(5);
      const all = words.map(homeOf);
      const odd = all[answer]!;
      const others = all.filter(home => home !== odd);
      const [first] = others;
      const isWide = new Set(others.map(({ group }) => group)).size > 1;
      expect(new Set(others.map(({ field }) => field)).size, name).toBe(1);
      expect(others.map(({ group }) => group), name).not.toContain(odd.group);
      // All five are the same part of speech.
      expect(new Set(all.map(({ kind }) => kind)).size, name).toBe(1);
      if (isWide) expect(odd.field, name).not.toBe(first!.field);
      const closeness = isWide ? 'wide-group' : odd.field === first!.field ? 'same-field' : 'other-field';
      const seen = [closeness, ...all.filter(({ isRare }) => isRare).map(() => 'rare-word')];
      expect(rules.map(({ rule }) => rule), name).toEqual([isWide ? first!.field : first!.group, ...seen]);
      expect(total(seen, costs), name).toBe(level);
    });
  });

  /** Things that words have in common across the groups, judged by reading. Such a thing must never point to another odd word than the group does. */
  const ALSO_SHARED: Record<string, string[]> = {
    'can fly': ['eagle', 'sparrow', 'pigeon', 'parrot', 'heron', 'finch', 'kestrel', 'starling', 'moth', 'wasp', 'beetle', 'mosquito', 'hornet', 'mayfly', 'locust', 'weevil'],
    'is green': ['cabbage', 'broccoli', 'parsley', 'basil', 'thyme', 'rosemary', 'tarragon', 'chervil', 'marjoram', 'coriander'],
    'plays a tune': ['guitar', 'violin', 'cello', 'banjo', 'lute', 'zither', 'mandolin', 'balalaika', 'flute', 'trumpet', 'clarinet', 'trombone', 'bassoon', 'oboe', 'piccolo', 'bugle'],
    'has an engine': ['ferry', 'taxi', 'limousine', 'jeep', 'ambulance', 'hatchback', 'roadster', 'coupe', 'jalopy', 'helicopter', 'airliner', 'airship', 'seaplane', 'biplane', 'monoplane', 'zeppelin', 'autogyro'],
    'is about food': ['bakery', 'patisserie', ...homes.filter(({ field }) => field === 'food').map(({ word }) => word)]
  };

  /** Every choice of `count` of the items. */
  const choose = <T>(items: readonly T[], count: number): T[][] =>
    count === 0 ? [[]] : items.flatMap((item, i) => choose(items.slice(i + 1), count - 1).map(rest => [item, ...rest]));
  /** Every four words that can belong together: of one group, or spread evenly over the groups of a field. */
  const foursOf = (groups: string[][]): string[][] => {
    const each = Math.floor(4 / groups.length);
    const spread = (left: string[][], extra: number): string[][] => {
      const [group, ...others] = left;
      if (!group) return extra === 0 ? [[]] : [];
      return [0, 1].filter(more => more <= extra).flatMap(more => choose(group, each + more).flatMap(some => spread(others, extra - more).map(rest => [...some, ...rest])));
    };
    return spread(groups, 4 % groups.length);
  };

  it('can never have a second word that could be the odd one, by how it begins or ends or by something else that four words share', () => {
    const alike = [3, 4, 5].flatMap(length => [(word: string) => `begins with ${word.slice(0, length)}`, (word: string) => `ends in ${word.slice(-length)}`]);
    const traitsOf = (word: string) => [...new Set(alike.map(say => say(word))), ...Object.keys(ALSO_SHARED).filter(trait => ALSO_SHARED[trait]!.includes(word))];
    const traits = new Map(homes.map(({ word }) => [word, traitsOf(word)]));
    const doubtful = new Set<string>();
    kinds.forEach((fields, kind) => {
      for (const [field, groups] of Object.entries(fields)) {
        const wordsOf = Object.entries(groups).map(([group, { common, rare }]) => ({ group, words: [...common, ...rare] }));
        const sets = [
          ...wordsOf.map(({ group, words }) => ({ fours: choose(words, 4), isOdd: (home: (typeof homes)[number]) => home.group !== group })),
          { fours: foursOf(wordsOf.map(({ words }) => words)), isOdd: (home: (typeof homes)[number]) => home.field !== field }
        ];
        for (const { fours, isOdd } of sets) {
          const odd = homes.filter(home => home.kind === kind && isOdd(home));
          for (const four of fours) {
            const shared = four.flatMap(word => traits.get(word)!);
            for (const trait of new Set(shared)) {
              if (shared.filter(other => other === trait).length !== 3) continue;
              for (const { word } of odd) if (traits.get(word)!.includes(trait)) doubtful.add(`${word} with ${four.join(', ')}: ${trait}`);
            }
          }
        }
      }
    });
    expect([...doubtful].slice(0, 20)).toEqual([]);
  }, 30_000);

  it('spreads the four words of a wide group over all the groups it has', () => {
    for (let seed = 0; seed < 300; seed++) {
      const { options, answer, rules } = draw('odd-word-out', 3, seed);
      if (!rules.some(({ rule }) => rule === 'wide-group')) continue;
      const others = options.filter((_, i) => i !== answer).map(homeOf);
      const { kind, field } = others[0]!;
      expect(new Set(others.map(({ group }) => group)).size).toBe(Math.min(4, Object.keys(kinds[kind]![field]!).length));
    }
  });

  it('uses every group and every field', () => {
    const used = new Set(levels.flatMap(level => range(0, 199).map(seed => draw('odd-word-out', level, seed).rules[0]!.rule)));
    expect([...used].sort()).toEqual([...new Set(homes.flatMap(({ field, group }) => [field, group]))].sort());
  });

  it.each(levels)('cannot be guessed from the length or the letters of the words at level %i', level => {
    cannotBeGuessed('odd-word-out', level, {
      longest: word => word.length, shortest: word => -word.length, 'first in the alphabet': word => -word.charCodeAt(0),
      'only rare or common word': (word, words) => -words.filter(other => homeOf(other).isRare === homeOf(word).isRare).length
    }, 0.34);
  });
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

  it('has one option with exactly the cards that could break the rule', async () => {
    await forAnyQuestion((level, seed) => {
      const { prompt: { rule, cards }, options, answer } = draw('rule-testing', level, seed);
      const name = `level ${level} seed ${seed}`;
      expect(options, name).toHaveLength(4);
      const right = JSON.stringify(worthTurning(rule, cards));
      expect(options.flatMap((option, i) => (JSON.stringify(option) === right ? [i] : [])), name).toEqual([answer]);
      expect(new Set(cards).size, name).toBe(cards.length);
      // Y is a vowel to some people, and O and I look like numbers. 50 is easily read as high.
      for (const card of cards) expect(['Y', 'O', 'I', 50], name).not.toContain(card);
      expect([rule.first.side, rule.second.side].sort(), name).toEqual(['letter', 'number']);
    });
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

  it('has one option that goes with the word as the pair goes together', async () => {
    const costs: Record<string, number> = { ...Object.fromEntries(relations.map(([relation, { cost }]) => [relation, cost])), reversed: 2, 'near-word': 2 };
    await forAnyQuestion((level, seed) => {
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
    });
  }, 60_000);

  it('uses every relation, both ways round where that makes a difference', () => {
    const used = new Set(levels.flatMap(level => range(0, SEEDS).flatMap(seed => {
      const names = draw('analogy', level, seed).rules.map(({ rule }) => rule);
      return names.includes('reversed') ? [`${names[0]} reversed`] : [names[0]!];
    })));
    expect([...used].sort()).toEqual(relations.flatMap(([relation, { twoWay }]) => (twoWay ? [relation] : [relation, `${relation} reversed`])).sort());
  });
});
