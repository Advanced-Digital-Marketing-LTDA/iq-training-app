import { type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, upTo } from './question.js';
import { type Random, redrawUntil } from './random.js';

const WRONG_OPTIONS = 4;

/** Two words that go together, then four that have to do with both but don't go with either in the same way. */
type WordPair = readonly [from: string, to: string, ...near: [string, string, string, string]];

interface Relation {
  cost: number;
  /** Reads the same both ways round, so turning it round makes it no harder. */
  twoWay: boolean;
  pairs: readonly WordPair[];
}

/** No second word may go with the first word of another pair in the same relation, since it could be offered as a wrong option there. */
export const RELATIONS: Readonly<Record<string, Relation>> = {
  opposite: {
    cost: 1,
    twoWay: true,
    pairs: [
      ['hot', 'cold', 'weather', 'oven', 'summer', 'temperature'],
      ['early', 'late', 'morning', 'clock', 'train', 'hurry'],
      ['full', 'empty', 'bottle', 'glass', 'stomach', 'pour'],
      ['wide', 'narrow', 'road', 'river', 'gap', 'width'],
      ['heavy', 'light', 'weight', 'lift', 'stone', 'feather'],
      ['loud', 'quiet', 'music', 'noise', 'voice', 'shout'],
      ['fast', 'slow', 'speed', 'race', 'car', 'runner'],
      ['old', 'new', 'age', 'years', 'antique', 'history'],
      ['wet', 'dry', 'rain', 'towel', 'water', 'umbrella'],
      ['cheap', 'expensive', 'price', 'sale', 'money', 'shop'],
      ['rough', 'smooth', 'surface', 'sandpaper', 'skin', 'touch'],
      ['deep', 'shallow', 'sea', 'hole', 'dive', 'swim']
    ]
  },
  young: {
    cost: 1,
    twoWay: false,
    pairs: [
      ['dog', 'puppy', 'bark', 'bone', 'lead', 'tail'],
      ['cat', 'kitten', 'whiskers', 'purr', 'mouse', 'fur'],
      ['cow', 'calf', 'milk', 'barn', 'grass', 'horns'],
      ['horse', 'foal', 'saddle', 'hoof', 'gallop', 'mane'],
      ['sheep', 'lamb', 'wool', 'shepherd', 'farm', 'field'],
      ['goose', 'gosling', 'feather', 'honk', 'pond', 'wing'],
      ['kangaroo', 'joey', 'pouch', 'hop', 'outback', 'tail'],
      ['swan', 'cygnet', 'lake', 'neck', 'white', 'feather'],
      ['goat', 'kid', 'beard', 'horns', 'cheese', 'climb'],
      ['frog', 'tadpole', 'pond', 'jump', 'croak', 'green'],
      ['deer', 'fawn', 'antlers', 'forest', 'hunter', 'graze'],
      ['butterfly', 'caterpillar', 'wing', 'leaf', 'garden', 'flutter']
    ]
  },
  home: {
    cost: 2,
    twoWay: false,
    pairs: [
      ['bee', 'hive', 'honey', 'sting', 'pollen', 'buzz'],
      ['spider', 'web', 'legs', 'fly', 'silk', 'bite'],
      ['bird', 'nest', 'egg', 'sing', 'feather', 'worm'],
      ['dog', 'kennel', 'bark', 'bone', 'lead', 'tail'],
      ['horse', 'stable', 'saddle', 'hoof', 'gallop', 'mane'],
      ['lion', 'den', 'roar', 'mane', 'prey', 'paw'],
      ['rabbit', 'burrow', 'carrot', 'ears', 'hop', 'fur'],
      ['prisoner', 'jail', 'crime', 'judge', 'escape', 'guard'],
      ['king', 'palace', 'crown', 'throne', 'queen', 'rule'],
      ['monk', 'monastery', 'prayer', 'robe', 'silence', 'bell'],
      ['soldier', 'barracks', 'rifle', 'uniform', 'march', 'war'],
      ['pig', 'sty', 'mud', 'farm', 'oink', 'bacon']
    ]
  },
  tool: {
    cost: 2,
    twoWay: false,
    pairs: [
      ['painter', 'easel', 'picture', 'colour', 'gallery', 'portrait'],
      ['carpenter', 'saw', 'wood', 'table', 'workshop', 'plank'],
      ['photographer', 'camera', 'picture', 'album', 'smile', 'portrait'],
      ['doctor', 'stethoscope', 'patient', 'hospital', 'illness', 'heartbeat'],
      ['hairdresser', 'scissors', 'hair', 'salon', 'style', 'fringe'],
      ['gardener', 'rake', 'lawn', 'flower', 'leaves', 'hedge'],
      ['fisherman', 'rod', 'boat', 'fish', 'lake', 'river'],
      ['astronomer', 'telescope', 'star', 'planet', 'night', 'sky'],
      ['violinist', 'bow', 'concert', 'music', 'orchestra', 'melody'],
      ['miner', 'pickaxe', 'coal', 'tunnel', 'gold', 'cave'],
      ['judge', 'gavel', 'court', 'crime', 'law', 'verdict'],
      ['baker', 'oven', 'bread', 'flour', 'cake', 'dough']
    ]
  },
  purpose: {
    cost: 2,
    twoWay: false,
    pairs: [
      ['knife', 'cut', 'fork', 'kitchen', 'sharp', 'bread'],
      ['pen', 'write', 'ink', 'paper', 'letter', 'desk'],
      ['shovel', 'dig', 'garden', 'earth', 'handle', 'sand'],
      ['broom', 'sweep', 'floor', 'dust', 'handle', 'witch'],
      ['kettle', 'boil', 'tea', 'steam', 'kitchen', 'water'],
      ['needle', 'sew', 'thread', 'sharp', 'cloth', 'button'],
      ['glue', 'stick', 'paper', 'tube', 'model', 'craft'],
      ['telephone', 'call', 'number', 'voice', 'ring', 'friend'],
      ['bed', 'sleep', 'pillow', 'blanket', 'night', 'dream'],
      ['chair', 'sit', 'table', 'wood', 'cushion', 'legs'],
      ['iron', 'press', 'shirt', 'steam', 'crease', 'laundry'],
      ['scales', 'weigh', 'gram', 'kitchen', 'balance', 'fish'],
      ['spoon', 'stir', 'soup', 'fork', 'bowl', 'sugar'],
      ['soap', 'wash', 'bubble', 'towel', 'bath', 'bar']
    ]
  },
  part: {
    cost: 3,
    twoWay: false,
    pairs: [
      ['petal', 'flower', 'garden', 'bee', 'scent', 'vase'],
      ['page', 'book', 'library', 'author', 'ink', 'story'],
      ['toe', 'foot', 'shoe', 'sock', 'walk', 'step'],
      ['finger', 'hand', 'glove', 'ring', 'wave', 'clap'],
      ['branch', 'tree', 'wood', 'nest', 'shade', 'climb'],
      ['sail', 'boat', 'wind', 'sea', 'captain', 'harbour'],
      ['rung', 'ladder', 'climb', 'roof', 'painter', 'height'],
      ['wing', 'aeroplane', 'pilot', 'sky', 'airport', 'flight'],
      ['brick', 'wall', 'builder', 'fence', 'paint', 'garden'],
      ['pupil', 'eye', 'sight', 'glasses', 'tear', 'blink'],
      ['drawer', 'desk', 'office', 'pencil', 'lamp', 'chair'],
      ['lace', 'shoe', 'polish', 'walk', 'sock', 'leather'],
      ['pedal', 'bicycle', 'road', 'race', 'helmet', 'ride']
    ]
  },
  material: {
    cost: 3,
    twoWay: false,
    pairs: [
      ['grape', 'wine', 'vineyard', 'bottle', 'red', 'cork'],
      ['milk', 'cheese', 'cow', 'mouse', 'cracker', 'holes'],
      ['flour', 'bread', 'baker', 'butter', 'toast', 'slice'],
      ['wood', 'paper', 'forest', 'pencil', 'axe', 'fire'],
      ['clay', 'pot', 'potter', 'kiln', 'shape', 'plant'],
      ['sand', 'glass', 'beach', 'desert', 'drink', 'dune'],
      ['wool', 'jumper', 'sheep', 'winter', 'knit', 'sleeve'],
      ['leather', 'belt', 'cow', 'waist', 'buckle', 'trousers'],
      ['rubber', 'tyre', 'car', 'road', 'puncture', 'air'],
      ['olive', 'oil', 'salad', 'tree', 'fry', 'green'],
      ['potato', 'crisp', 'salt', 'farmer', 'peel', 'packet'],
      ['gold', 'ring', 'jewel', 'finger', 'mine', 'treasure'],
      ['wax', 'candle', 'flame', 'birthday', 'light', 'holder']
    ]
  },
  stronger: {
    cost: 4,
    twoWay: false,
    pairs: [
      ['warm', 'boiling', 'scarf', 'sun', 'blanket', 'bath'],
      ['cool', 'freezing', 'breeze', 'shade', 'autumn', 'drink'],
      ['tired', 'exhausted', 'sleep', 'bed', 'yawn', 'pillow'],
      ['hungry', 'starving', 'food', 'lunch', 'stomach', 'plate'],
      ['happy', 'ecstatic', 'smile', 'laugh', 'party', 'friend'],
      ['scared', 'terrified', 'ghost', 'dark', 'scream', 'monster'],
      ['angry', 'furious', 'shout', 'frown', 'argument', 'fist'],
      ['big', 'enormous', 'size', 'elephant', 'mountain', 'shirt'],
      ['small', 'tiny', 'size', 'ant', 'child', 'crumb'],
      ['bad', 'awful', 'mistake', 'villain', 'luck', 'behaviour'],
      ['good', 'excellent', 'behaviour', 'deed', 'hero', 'news'],
      ['clever', 'ingenious', 'school', 'book', 'exam', 'fox'],
      ['surprised', 'astonished', 'gift', 'party', 'gasp', 'secret'],
      ['pretty', 'gorgeous', 'flower', 'dress', 'mirror', 'face'],
      ['dirty', 'filthy', 'mud', 'soap', 'hands', 'laundry']
    ]
  }
};

interface RelationChoice extends Choice {
  relation: Relation;
}

const REVERSED: Choice = { rules: ['reversed'], cost: 2 };
/** Each relation as it is, and turned round where that makes a difference. */
const PLAIN: readonly RelationChoice[] = Object.entries(RELATIONS).map(([name, relation]) => ({ rules: [name], cost: relation.cost, relation }));
const TURNABLE = PLAIN.filter(({ relation }) => !relation.twoWay);

export function drawAnalogy(random: Random, level: number): Draft<'analogy'> {
  const near = upTo(WRONG_OPTIONS, 'near-word');
  const plan = random.pick([...choicesCosting<Choice>(level, [PLAIN, [NOTHING], near]), ...choicesCosting<Choice>(level, [TURNABLE, [REVERSED], near])]);
  const [{ relation }, turning, { cost: nearWords }] = plan as [RelationChoice, Choice, Choice];
  const pairs = relation.pairs.map(([from, to, ...words]) => ({ from: turning === REVERSED ? to : from, to: turning === REVERSED ? from : to, near: words }));
  // A word that comes up elsewhere in the relation says too much or too little, so it is not offered as a near word.
  const listed = new Set(pairs.flatMap(({ from, to }) => [from, to]));

  return redrawUntil(random, 'words that go together', () => {
    const [shown, asked, ...others] = random.shuffle(pairs) as [(typeof pairs)[number], (typeof pairs)[number], ...typeof pairs];
    const closeWords = random.shuffle(asked.near.filter(word => !listed.has(word))).slice(0, nearWords);
    if (closeWords.length < nearWords) return null;
    const wrong = [...closeWords, ...others.slice(0, WRONG_OPTIONS - nearWords).map(({ to }) => to)];
    return { prompt: { pair: [shown.from, shown.to], word: asked.from }, ...placeAnswer(random, asked.to, wrong), rules: rulesOf(plan) };
  });
}
