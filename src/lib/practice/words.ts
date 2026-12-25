import type { Attribute, Figure } from '#lib/server/questions/figure.js';
import type { PracticeType } from '#lib/server/practice/next-type.js';
import type { Attendance, AttendanceClue, Cell, Clue, Contents, Fold, PointsClue, PointsPlace, QuestionType, RuleUse, Statement } from '#lib/server/questions/question.js';
import type { Shown } from '#lib/server/questions/shown.js';
import { capital, sayCards, sayCube } from './check-words.js';
import { TURNING } from './symbols.js';

/** What the user is asked to do. */
export const TASKS: Record<QuestionType, string> = {
  'grid-puzzle': 'Which figure belongs in the empty place?',
  'number-series': 'What comes next?',
  'number-grid': 'Which number belongs in the empty place?',
  'mental-rotation': 'Which of these is the same shape, only turned?',
  'paper-folding': 'The paper is folded and then punched. Where are the holes when it is opened again?',
  syllogism: 'Which of these must be true?',
  ordering: 'Who stands there?',
  comparison: 'Who is it?',
  deduction: 'Which of these has to be true?',
  'odd-word-out': 'Which word does not belong with the others?',
  'figure-sequence': 'Which figure comes next?',
  'odd-one-out': 'Which figure does not belong with the others?',
  'missing-operator': 'Which signs make this true?',
  'balance-puzzle': 'How many weigh the same?',
  'shape-assembly': 'Which shape can be made from all the pieces?',
  'cube-net': 'Which cube can be folded from this?',
  'rule-testing': 'Which cards do you have to turn over to find out if the rule is broken?',
  analogy: 'Which word fits?'
};

export function sayStatement({ form, subject, object }: Statement): string {
  if (form === 'some-not') return `Some ${subject} are not ${object}`;
  return `${capital(form)} ${subject} are ${object}`;
}

export function sayClue(clue: Clue): string {
  switch (clue.kind) {
    case 'before':
      return `${clue.name} is somewhere to the left of ${clue.other}.`;
    case 'beside':
      return `${clue.name} is right next to ${clue.other}.`;
    case 'between':
      return `${clue.name} is somewhere between ${clue.others[0]} and ${clue.others[1]}.`;
    case 'not-at':
      return `${clue.name} is not at place ${clue.place}.`;
  }
}

const sayAttendance = ({ name, isComing }: Attendance): string => `${name} is ${isComing ? '' : 'not '}coming`;

export function sayAttendanceClue(clue: AttendanceClue): string {
  const first = sayAttendance(clue.first);
  if (clue.form === 'fact') return `${first}.`;
  const second = sayAttendance(clue.second);
  switch (clue.form) {
    case 'if':
      return `If ${first}, then ${second}.`;
    case 'either':
      return `${first}, or ${second}, or both.`;
    case 'not-both':
      return `It can’t be that ${first} and ${second}.`;
  }
}

const sayTimes = (times: number): string => (times === 2 ? 'twice' : `${times} times`);

const pointWord = (points: number): string => (points === 1 ? 'point' : 'points');

export const sayPlace = (place: PointsPlace): string => `Who has the ${place.replace('-', ' ')} points?`;

export function sayPointsClue(clue: PointsClue): string {
  switch (clue.kind) {
    case 'more':
    case 'fewer':
      return `${clue.name} has ${clue.by} ${clue.kind} ${pointWord(clue.by)} than ${clue.other}.`;
    case 'times':
      return `${clue.name} has ${sayTimes(clue.times)} as many points as ${clue.other}.`;
    case 'total':
      return `${clue.names[0]} and ${clue.names[1]} have ${clue.total} ${pointWord(clue.total)} together.`;
    case 'known':
      return `${clue.name} has ${clue.points} ${pointWord(clue.points)}.`;
  }
}

const SIDES: Record<Fold['line'], Record<Fold['over'], string>> = {
  x: { more: 'right side', less: 'left side' },
  y: { more: 'bottom', less: 'top' },
  'x+y': { more: 'bottom right corner', less: 'top left corner' },
  'x-y': { more: 'top right corner', less: 'bottom left corner' }
};

export const sayFold = ({ line, over }: Fold): string => `Fold the ${SIDES[line][over]} over`;

const SHADES = ['white', 'light', 'medium', 'dark', 'black'];
/** The places around a figure, clockwise from the top. */
const MARKS = ['top', 'top right', 'bottom right', 'bottom', 'bottom left', 'top left'];

/** A figure in words, for people who don't see it. */
export function sayFigure({ shape, count, shade, angle, marks }: Figure): string {
  const places = MARKS.filter((_, place) => (marks >> place) & 1);
  return [`${count} × ${TURNING[shape]!.name}`, SHADES[shade], `turned ${angle * 45} degrees`, ...(places.length > 0 ? [`marks at ${places.join(' and ')}`] : [])].join(', ');
}

const sayCells = (cells: readonly Cell[]) => cells.map(({ x, y }) => `row ${y + 1} column ${x + 1}`).join('; ');

export const sayShape = (cells: readonly Cell[]): string => `Squares at ${sayCells(cells)}`;
export const sayHoles = (cells: readonly Cell[]): string => `Holes at ${sayCells(cells)}`;

/** An option in words. The label of an option that is drawn, and the whole option otherwise. */
const SAY_OPTION: { [T in QuestionType]: (option: Contents[T]['option'], prompt: Contents[T]['prompt']) => string } = {
  'grid-puzzle': sayFigure,
  'number-series': option => option.join(', '),
  'number-grid': String,
  'mental-rotation': ({ cells, turn }) => `${sayShape(cells)}, turned ${turn * 45} degrees`,
  'paper-folding': sayHoles,
  syllogism: sayStatement,
  ordering: option => option,
  comparison: option => option,
  deduction: sayAttendance,
  'odd-word-out': option => option,
  'figure-sequence': sayFigure,
  'odd-one-out': sayFigure,
  'missing-operator': option => option.join('  '),
  'balance-puzzle': String,
  'shape-assembly': sayShape,
  'cube-net': sayCube,
  'rule-testing': sayCards,
  analogy: option => option
};

export function sayOption({ type, prompt, options }: Pick<Shown, 'type' | 'prompt' | 'options'>, index: number): string {
  // The type of a question decides what its prompt and options are, which TypeScript can't follow through the table.
  return (SAY_OPTION[type] as (option: unknown, prompt: unknown) => string)(options[index], prompt);
}

const DRAWN: ReadonlySet<QuestionType> = new Set(['grid-puzzle', 'mental-rotation', 'paper-folding', 'figure-sequence', 'odd-one-out', 'shape-assembly', 'cube-net']);
/** Whether the options are pictures. */
export const isDrawn = (type: QuestionType): boolean => DRAWN.has(type);

const FEATURES: Record<Attribute, string> = { shape: 'shape', count: 'number of shapes', shade: 'shade', angle: 'angle', marks: 'marks' };

const GRID_RULES: Record<string, (feature: string) => string> = {
  unchanged: feature => `The ${feature} is the same in every figure.`,
  shared: feature => `The ${feature} is the same along each row, or down each column.`,
  step: feature => `The ${feature} changes by the same step along each row, or down each column.`,
  'each-once': feature => `The ${feature} takes three values, and each comes once in every row and every column.`,
  add: () => 'The third figure has every mark of the first two.',
  overlap: () => 'The third figure has only the marks that the first two share.',
  cancel: () => 'The third figure has the marks that only one of the first two has.'
};

/** What four words can have in common, by the name of their group or field. */
const WORD_GROUPS: Record<string, string> = {
  animals: 'animals',
  bird: 'birds',
  insect: 'insects',
  reptile: 'reptiles',
  dog: 'kinds of dog',
  food: 'things to eat',
  vegetable: 'vegetables',
  fruit: 'fruits',
  herb: 'herbs',
  pasta: 'kinds of pasta',
  clothing: 'things to wear',
  hat: 'worn on the head',
  footwear: 'worn on the feet',
  coat: 'coats and jackets',
  jewelry: 'jewelry',
  instruments: 'musical instruments',
  strings: 'instruments with strings',
  wind: 'instruments you blow into',
  percussion: 'instruments you strike or shake',
  vehicles: 'vehicles',
  boat: 'boats',
  car: 'cars',
  aircraft: 'aircraft',
  jobs: 'jobs',
  doctor: 'doctors',
  athlete: 'athletes',
  musician: 'musicians',
  feelings: 'feelings',
  happiness: 'kinds of happiness',
  sadness: 'kinds of sadness',
  fear: 'kinds of fear',
  anger: 'kinds of anger',
  buildings: 'buildings',
  house: 'houses',
  worship: 'places of worship',
  shop: 'shops',
  movement: 'ways to move',
  walk: 'ways to walk',
  run: 'ways to run',
  jump: 'ways to jump',
  voice: 'sounds people make',
  laugh: 'ways to laugh',
  shout: 'ways to shout'
};

const RULES: Record<Exclude<PracticeType, 'grid-puzzle'>, Record<string, string>> = {
  'number-series': {
    interleave: 'Two series take turns: read every other number.',
    add: 'The same number is added or taken away each time.',
    multiply: 'Each number is multiplied or divided by the same number.',
    'growing-step': 'The step between the numbers grows or shrinks by the same amount each time.',
    'sum-of-two': 'Each number is the sum of the two before it.',
    'multiply-add': 'Each number is multiplied, and then the same number is added or taken away.'
  },
  'number-grid': {
    step: 'The numbers go up or down by the same step along each row, or down each column.',
    sum: 'The third number starts from the first two added together.',
    difference: 'The third number starts from the difference between the first two.',
    product: 'The third number starts from the first two multiplied.',
    'then-add': 'After that, the same number is added or taken away in every line.',
    'then-multiply': 'After that, the result is multiplied by the same number in every line.',
    weighted: 'One of the first two numbers counts two or three times before they are added.'
  },
  'mental-rotation': {
    'mirror-image': 'You picked the mirror image. Turning a shape never flips it.',
    'other-shape': 'You picked another shape. Compare how many squares each arm has.'
  },
  'paper-folding': {
    straight: 'A hole through folded paper comes back on the other side of the fold, as far from it.',
    corner: 'A diagonal fold is a mirror too: steps to the side become steps up or down.'
  },
  syllogism: {
    'two-statements': 'Two statements share a group. Join them through it.',
    'three-statements': 'Three statements make a chain. Join them one link at a time.',
    'four-statements': 'Four statements make a chain. Join them one link at a time.',
    no: '“No A are B” also means that no B are A.',
    some: '“Some” tells you about at least one person, not about all of them.',
    'some-not': '“Some A are not B” does not tell you that some B are not A.'
  },
  ordering: {
    before: '“Somewhere to the left” leaves room for others in between.',
    'not-at': 'A clue about where someone is not rules out one place.',
    beside: '“Right next to” can be on either side.',
    between: '“Somewhere between” works in either order, and leaves room for others.'
  },
  comparison: {
    more: '“3 more than” and “3 fewer than” give the distance between two people. Put them on one line.',
    times: '“Twice as many” multiplies. The distance between the two depends on how many they have.',
    total: 'With a total, take away the distance between the two and halve what is left. That gives the smaller one.'
  },
  deduction: {
    forward: '“If A, then B” gives you B once you know A. Without A, it tells you nothing about B.',
    backward: '“If A, then B” also works backward: without B, there is no A. Knowing B tells you nothing about A.',
    either: '“A or B, or both” gives you one of them only when the other is ruled out.',
    'not-both': '“It can’t be that A and B” rules one out only when you know the other is true.'
  },
  'odd-word-out': Object.fromEntries(Object.entries(WORD_GROUPS).map(([group, words]) => [group, `Four of the words are ${words}.`]))
};

/** A missed rule in a sentence. */
export function sayRule(type: PracticeType, { rule, attribute }: RuleUse): string {
  const said = type === 'grid-puzzle' ? attribute && GRID_RULES[rule]?.(FEATURES[attribute]) : RULES[type][rule];
  if (!said) throw new Error(`No words for the ${type} rule "${rule}"`);
  return said;
}
