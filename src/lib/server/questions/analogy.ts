import { type Choice, choicesCosting, type Draft, NOTHING, placeAnswer, rulesOf, upTo } from './question.js';
import type { Random } from './random.js';

const WRONG_OPTIONS = 4;
/** Fewer than the wrong options of the same sort as the right one, so the right one never stands out. */
const MOST_NEAR_WORDS = 2;

type NearWords = readonly [string, string];
/**
 * Two words that go together, then two that have to do with the first and are offered in place of the second.
 * They go together in another way, and are nouns, verbs or adjectives like the word they stand in for.
 * The last two stand in for the first word when the relation is turned round. Without them, the others do.
 */
type WordPair = readonly [from: string, to: string, near: NearWords, nearReversed?: NearWords];

interface Relation {
  cost: number;
  /** Reads the same both ways round, so turning it round makes it no harder. */
  twoWay: boolean;
  pairs: readonly WordPair[];
}

/** No word may go with a word of another pair in the same relation, since it could be offered as a wrong option there. */
export const RELATIONS: Readonly<Record<string, Relation>> = {
  opposite: {
    cost: 1,
    twoWay: true,
    pairs: [
      ['hot', 'cold', ['boiling', 'warm']],
      ['early', 'late', ['prompt', 'ahead']],
      ['full', 'empty', ['packed', 'whole']],
      ['wide', 'narrow', ['broad', 'roomy']],
      ['heavy', 'light', ['bulky', 'solid']],
      ['loud', 'quiet', ['noisy', 'deafening']],
      ['fast', 'slow', ['quick', 'rapid']],
      ['old', 'new', ['ancient', 'aged']],
      ['wet', 'dry', ['damp', 'soaked']],
      ['cheap', 'expensive', ['affordable', 'reduced']],
      ['rough', 'smooth', ['bumpy', 'coarse']],
      ['deep', 'shallow', ['bottomless', 'sunken']]
    ]
  },
  young: {
    cost: 1,
    twoWay: false,
    pairs: [
      ['dog', 'puppy', ['bone', 'lead']],
      ['cat', 'kitten', ['whiskers', 'mouse']],
      ['cow', 'calf', ['barn', 'milk']],
      ['horse', 'foal', ['saddle', 'hoof']],
      ['sheep', 'lamb', ['shepherd', 'wool']],
      ['goose', 'gosling', ['feather', 'pond']],
      ['kangaroo', 'joey', ['pouch', 'tail']],
      ['swan', 'cygnet', ['lake', 'neck']],
      ['goat', 'kid', ['beard', 'horn']],
      ['frog', 'tadpole', ['pond', 'lily']],
      ['bear', 'cub', ['honey', 'paw']],
      ['butterfly', 'caterpillar', ['wing', 'net']]
    ]
  },
  home: {
    cost: 2,
    twoWay: false,
    pairs: [
      ['bee', 'hive', ['honey', 'sting']],
      ['spider', 'web', ['fly', 'leg']],
      ['dog', 'kennel', ['bone', 'lead']],
      ['horse', 'stable', ['saddle', 'hoof']],
      ['rabbit', 'warren', ['carrot', 'ear']],
      ['prisoner', 'jail', ['crime', 'judge']],
      ['king', 'palace', ['crown', 'sceptre']],
      ['monk', 'monastery', ['prayer', 'robe']],
      ['soldier', 'barracks', ['rifle', 'medal']],
      ['pig', 'sty', ['mud', 'bacon']],
      ['snail', 'shell', ['trail', 'slime']],
      ['chicken', 'coop', ['egg', 'feather']],
      ['patient', 'hospital', ['illness', 'bandage']]
    ]
  },
  tool: {
    cost: 2,
    twoWay: false,
    pairs: [
      ['painter', 'easel', ['gallery', 'portrait']],
      ['carpenter', 'saw', ['table', 'plank']],
      ['photographer', 'camera', ['album', 'portrait']],
      ['doctor', 'stethoscope', ['illness', 'hospital']],
      ['fisherman', 'rod', ['river', 'trout']],
      ['astronomer', 'telescope', ['planet', 'star']],
      ['violinist', 'bow', ['concert', 'melody']],
      ['miner', 'pickaxe', ['coal', 'tunnel']],
      ['judge', 'gavel', ['verdict', 'court']],
      ['baker', 'oven', ['bread', 'cake']],
      ['soldier', 'rifle', ['battle', 'medal']],
      ['blacksmith', 'anvil', ['horseshoe', 'metal']],
      ['referee', 'whistle', ['match', 'goal']]
    ]
  },
  purpose: {
    cost: 3,
    twoWay: false,
    pairs: [
      ['knife', 'cut', ['sharpen', 'polish'], ['bandage', 'wound']],
      ['pen', 'write', ['refill', 'leak'], ['letter', 'diary']],
      ['shovel', 'dig', ['rust', 'lean'], ['hole', 'soil']],
      ['broom', 'sweep', ['store', 'shake'], ['floor', 'dust']],
      ['kettle', 'boil', ['fill', 'descale'], ['steam', 'water']],
      ['needle', 'sew', ['lose', 'sharpen'], ['button', 'dress']],
      ['glue', 'stick', ['squeeze', 'spill'], ['stamp', 'poster']],
      ['telephone', 'call', ['charge', 'unplug'], ['voice', 'friend']],
      ['bed', 'sleep', ['make', 'move'], ['dream', 'night']],
      ['iron', 'press', ['unplug', 'cool'], ['crease', 'shirt']],
      ['scales', 'weigh', ['adjust', 'calibrate'], ['gram', 'parcel']],
      ['soap', 'wash', ['melt', 'unwrap'], ['stain', 'dish']],
      ['ladder', 'climb', ['lean', 'fold'], ['summit', 'mountain']],
      ['oar', 'row', ['lift', 'varnish'], ['river', 'lake']],
      ['oven', 'bake', ['clean', 'preheat'], ['cake', 'loaf']],
      ['cup', 'drink', ['rinse', 'chip'], ['thirst', 'juice']]
    ]
  },
  part: {
    cost: 4,
    twoWay: false,
    pairs: [
      ['petal', 'flower', ['vase', 'gardener']],
      ['page', 'book', ['library', 'author']],
      ['toe', 'foot', ['step', 'kick']],
      ['finger', 'hand', ['wave', 'thimble']],
      ['branch', 'tree', ['squirrel', 'shade']],
      ['sail', 'boat', ['wind', 'captain']],
      ['rung', 'ladder', ['height', 'climber']],
      ['wing', 'aeroplane', ['pilot', 'runway']],
      ['brick', 'wall', ['builder', 'trowel']],
      ['pupil', 'eye', ['tear', 'blink']],
      ['drawer', 'desk', ['pencil', 'chair']],
      ['pedal', 'bicycle', ['helmet', 'race']],
      ['yolk', 'egg', ['chicken', 'nest']],
      ['crust', 'pie', ['baker', 'fork']]
    ]
  },
  material: {
    cost: 4,
    twoWay: false,
    pairs: [
      ['grape', 'wine', ['vineyard', 'cork']],
      ['milk', 'cheese', ['dairy', 'mouse']],
      ['flour', 'bread', ['baker', 'mill']],
      ['wood', 'paper', ['carpenter', 'woodpecker']],
      ['clay', 'pot', ['potter', 'kiln']],
      ['sand', 'glass', ['camel', 'bucket']],
      ['wool', 'jumper', ['shepherd', 'knitting']],
      ['leather', 'saddle', ['rider', 'jockey']],
      ['rubber', 'tyre', ['puncture', 'driver']],
      ['olive', 'oil', ['salad', 'grove']],
      ['potato', 'crisp', ['farmer', 'packet']],
      ['gold', 'coin', ['miner', 'purse']],
      ['wax', 'candle', ['flame', 'birthday']]
    ]
  },
  stronger: {
    cost: 4,
    twoWay: false,
    pairs: [
      ['warm', 'boiling', ['cold', 'chilly']],
      ['cool', 'freezing', ['hot', 'sunny']],
      ['tired', 'exhausted', ['lively', 'rested']],
      ['hungry', 'starving', ['full', 'thirsty']],
      ['happy', 'ecstatic', ['sad', 'gloomy']],
      ['scared', 'terrified', ['brave', 'calm']],
      ['angry', 'furious', ['calm', 'patient']],
      ['big', 'enormous', ['short', 'thin']],
      ['small', 'tiny', ['tall', 'wide']],
      ['bad', 'awful', ['good', 'perfect']],
      ['loud', 'deafening', ['quiet', 'silent']],
      ['clever', 'ingenious', ['foolish', 'dull']],
      ['surprised', 'astonished', ['bored', 'unmoved']],
      ['pretty', 'gorgeous', ['ugly', 'plain']],
      ['dirty', 'filthy', ['clean', 'spotless']]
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

/** Words near to the one asked about, at a cost of two each. */
const NEAR: readonly Choice[] = upTo(MOST_NEAR_WORDS, 'near-word').map(({ rules, cost }) => ({ rules, cost: 2 * cost }));

export function drawAnalogy(random: Random, level: number): Draft<'analogy'> {
  const plan = random.pick([...choicesCosting<Choice>(level, [PLAIN, [NOTHING], NEAR]), ...choicesCosting<Choice>(level, [TURNABLE, [REVERSED], NEAR])]);
  const [{ relation }, turning, { rules: nearWords }] = plan as [RelationChoice, Choice, Choice];
  const pairs = relation.pairs.map(([from, to, near, nearReversed = near]) => (turning === REVERSED ? { from: to, to: from, near: nearReversed } : { from, to, near }));
  const [shown, asked, ...others] = random.shuffle(pairs) as [(typeof pairs)[number], (typeof pairs)[number], ...typeof pairs];
  const near = random.shuffle(asked.near).slice(0, nearWords.length);
  const wrong = [...near, ...others.slice(0, WRONG_OPTIONS - near.length).map(({ to }) => to)];
  return { prompt: { pair: [shown.from, shown.to], word: asked.from }, ...placeAnswer(random, asked.to, wrong), rules: rulesOf(plan) };
}
