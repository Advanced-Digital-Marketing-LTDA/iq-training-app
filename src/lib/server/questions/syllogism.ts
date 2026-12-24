import { type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, type Statement } from './question.js';
import { type Random, redrawUntil } from './random.js';

/** Jobs and pastimes that say nothing about each other, so only the statements can give the answer. */
const GROUPS = ['actors', 'bakers', 'climbers', 'cyclists', 'dancers', 'drivers', 'farmers', 'gardeners', 'golfers', 'nurses', 'painters', 'pilots', 'plumbers', 'poets', 'runners', 'sailors', 'singers', 'skiers', 'swimmers', 'teachers'];

type Form = Statement['form'];

interface StatementsChoice extends Choice {
  /** How many statements link the groups in a chain. */
  links: number;
}

const LINKS: readonly StatementsChoice[] = [
  { rules: ['two-statements'], cost: 1, links: 2 },
  { rules: ['three-statements'], cost: 3, links: 3 },
  { rules: ['four-statements'], cost: 5, links: 4 }
];

interface FormsChoice extends Choice {
  rules: readonly Form[];
}

/**
 * The statements that are not "all". A chain with two that deny something, or two about "some", leads nowhere.
 * One "some" on its own leads to "some", which leaves no wrong option of the same form about other groups, so it is not used.
 */
const FORMS: readonly FormsChoice[] = [
  { rules: [], cost: 0 },
  { rules: ['no'], cost: 2 },
  { rules: ['some-not'], cost: 3 },
  { rules: ['no', 'some'], cost: 4 }
];
/** The other form that the wrong options can have, by the form of the right one. The first that works is used. */
const OTHER_FORMS: Record<Form, readonly Form[]> = { all: ['no', 'some-not'], no: ['all'], 'some-not': ['all', 'no'], some: [] };
/** The statements don't lead from the first group to the last in order. */
const SHUFFLED: Choice = { rules: ['shuffled'], cost: 1 };

/** A statement about two groups by their numbers. */
interface Claim {
  form: Form;
  subject: number;
  object: number;
}
/** One kind of person: bit g is 1 when they belong to group g. */
type Person = number;

const isIn = (person: Person, group: number) => ((person >> group) & 1) === 1;
const isAboutSome = ({ form }: Claim) => form === 'some' || form === 'some-not';
/** Whether the person is one that a "some" statement tells of, or that an "all" or "no" statement rules out. */
const isMarked = ({ form, subject, object }: Claim, person: Person) => isIn(person, subject) && isIn(person, object) === (form === 'no' || form === 'some');

/** What the statements say: the kinds of person there may be, and for each "some", the kinds of which there is at least one. */
interface Known {
  allowed: Person[];
  present: Person[][];
}

function whatIsKnown(claims: readonly Claim[], groups: number): Known {
  const ruledOut = claims.filter(claim => !isAboutSome(claim));
  const allowed = Array.from({ length: 2 ** groups }, (_, person) => person).filter(person => !ruledOut.some(claim => isMarked(claim, person)));
  return { allowed, present: claims.filter(isAboutSome).map(claim => allowed.filter(person => isMarked(claim, person))) };
}

/**
 * What people often also take the statements to say: every group has someone in it, and "some are" means that some are not.
 * A wrong option must be wrong this way too.
 */
function asOftenRead(claims: readonly Claim[], groups: number): Known {
  const { allowed, present } = whatIsKnown(claims, groups);
  const others = claims.filter(isAboutSome).map((claim): Claim => ({ ...claim, form: claim.form === 'some' ? 'some-not' : 'some' }));
  const members = Array.from({ length: groups }, (_, group) => allowed.filter(person => isIn(person, group)));
  return { allowed, present: [...present, ...members, ...others.map(claim => allowed.filter(person => isMarked(claim, person))).filter(people => people.length > 0)] };
}

const canHappen = ({ present }: Known) => present.every(people => people.length > 0);

/** Whether the claim is true in every case that fits what is known. */
function follows(claim: Claim, { allowed, present }: Known): boolean {
  if (isAboutSome(claim)) return present.some(people => people.every(person => isMarked(claim, person)));
  return !allowed.some(person => isMarked(claim, person));
}

/** Everything that can be said about two of the groups. "No" and "some" say the same both ways round, so they come once. */
function everyClaim(random: Random, groups: number): Claim[] {
  const numbers = Array.from({ length: groups }, (_, group) => group);
  return numbers.flatMap(a =>
    numbers.slice(a + 1).flatMap(b => {
      const [subject, object] = random.shuffle([a, b]) as [number, number];
      const ways = [{ subject, object }, { subject: object, object: subject }];
      return [...(['no', 'some'] as const).map(form => ({ form, subject, object })), ...ways.flatMap(way => (['all', 'some-not'] as const).map(form => ({ form, ...way })))];
    })
  );
}

const isSamePair = (one: Claim, two: Claim) => Math.min(one.subject, one.object) === Math.min(two.subject, two.object) && Math.max(one.subject, one.object) === Math.max(two.subject, two.object);

/**
 * Three wrong claims that make four options with the right one: two forms, each about the same two pairs of groups.
 * Then neither a form nor a pair stands out. Gives null when the claims have no such three.
 */
function pickWrong(right: Claim, wrong: readonly Claim[]): Claim[] | null {
  const elsewhere = wrong.filter(claim => claim.form === right.form && !isSamePair(claim, right));
  for (const form of OTHER_FORMS[right.form]) {
    const others = wrong.filter(claim => claim.form === form);
    const samePair = others.find(claim => isSamePair(claim, right));
    if (!samePair) continue;
    for (const sameForm of elsewhere) {
      const neither = others.find(claim => isSamePair(claim, sameForm));
      if (neither) return [samePair, sameForm, neither];
    }
  }
  return null;
}

export function drawSyllogism(random: Random, level: number): Draft<'syllogism'> {
  const plan = random.pick(choicesCosting<Choice>(level, [LINKS, FORMS, [NOTHING, SHUFFLED]]));
  const [{ links }, { rules: special }, order] = plan as [StatementsChoice, FormsChoice, Choice];
  const groups = links + 1;
  const { claims, right, wrong } = redrawUntil(random, 'statements that lead somewhere', () => {
    const forms = random.shuffle([...special, ...new Array<Form>(links - special.length).fill('all')]);
    const chain = forms.map((form, link): Claim => {
      const [subject, object] = random.shuffle([link, link + 1]) as [number, number];
      return { form, subject, object };
    });
    const known = whatIsKnown(chain, groups);
    const read = asOftenRead(chain, groups);
    if (!canHappen(read)) return null;
    const every = everyClaim(random, groups);
    const joinsEnds = ({ subject, object }: Claim) => Math.abs(subject - object) === links;
    // The chain is broken without any one statement, so what follows about its ends needs them all.
    const right = every.find(claim => joinsEnds(claim) && follows(claim, known));
    if (!right) return null;
    const chosen = pickWrong(right, random.shuffle(every.filter(claim => !follows(claim, read))));
    if (!chosen) return null;
    const inOrder = right.subject === 0 ? chain : chain.toReversed();
    if (order === NOTHING) return { claims: inOrder, right, wrong: chosen };
    const claims = random.shuffle(chain);
    return claims.every((claim, i) => claim === inOrder[i]) ? null : { claims, right, wrong: chosen };
  });
  const names = random.shuffle(GROUPS);
  const say = ({ form, subject, object }: Claim): Statement => ({ form, subject: names[subject]!, object: names[object]! });
  return { prompt: { statements: claims.map(say) }, ...placeAnswer(random, say(right), wrong.map(say)), rules: rulesOf(plan) };
}
