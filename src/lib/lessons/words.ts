import type { LessonName } from '#lib/server/lessons/lessons.js';

interface LessonWords {
  title: string;
  /** How to solve such a question. */
  steps: readonly string[];
  /** The steps done on the example of the lesson. */
  worked: readonly string[];
}

export const LESSON_WORDS: Record<LessonName, LessonWords> = {
  'one-feature': {
    title: 'Look at one feature at a time',
    steps: [
      'Pick one feature: the shape, how many there are, the shade, the angle or the marks.',
      'Compare it along the rows, and then down the columns. Look for the direction in which it stays the same.',
      'Take its value for the empty place, and cross out every answer with another value.',
      'Do the same with the next feature until one answer is left.'
    ],
    worked: [
      'Every figure has seven shapes, so the number does not help.',
      'Down each column, the shape, the shade and the angle stay the same. The third column holds light half circles, turned 180 degrees.',
      'Cross out the answers with another shape, then those that are not light, and then those at another angle. One is left.'
    ]
  },
  'feature-step': {
    title: 'Find the step',
    steps: [
      'Pick one feature and put its values in order: shades from white to black, or the number of shapes.',
      'Compare two neighbors, first along a row and then down a column. Note how far the value moves.',
      'Check that the same step holds in every full row or column.',
      'Take that step once more to reach the empty place.'
    ],
    worked: [
      'Along each row, the number of shapes stays the same. The last row has three.',
      'Down each column, the shade gets one step darker. The third column goes from white to light, so medium comes next.',
      'The answer has three shapes in the medium shade.'
    ]
  },
  'each-once': {
    title: 'Each value once per line',
    steps: [
      'List the values that a feature takes in the first row.',
      'When the other rows have the same values in another order, check the columns too.',
      'If each value comes once in every row and every column, find the one that the last row still lacks.',
      'Check it against the last column.'
    ],
    worked: [
      'The first row has the shades white, light and black. The second row has the same three in another order, and so do the first two columns.',
      'The last row has light and black, so it lacks white. The last column has black and light, so it lacks white too.',
      'The number of shapes stays the same down each column, so the answer has eight white shapes.'
    ]
  },
  'add-marks': {
    title: 'Add the marks',
    steps: [
      'Look only at the marks around the shapes.',
      'Put the marks of the first two figures of a line together. A mark that both have counts once.',
      'Check that this gives the third figure. When it fails along the rows, try the columns.',
      'Put together the two figures in the line of the empty place.'
    ],
    worked: [
      'Along the first row it fails: the third figure has marks that neither of the first two has. Down the first column it works.',
      'In the third column, the top figure has every mark but the one at the bottom. The middle figure has that one. Together they make all six.',
      'Along each row, the shade gets one step lighter, so the answer is white with all six marks.'
    ]
  },
  'compare-marks': {
    title: 'Compare the marks',
    steps: [
      'Look at the marks of the first two figures of a line, one place at a time.',
      'Ask which ones the third figure keeps: the marks that both have, or the marks that only one of them has.',
      'Check the same rule on a second line.',
      'Use it on the line of the empty place.'
    ],
    worked: [
      'In the first row, the first two figures share the marks at the top right and the bottom right. The third figure has just those two.',
      'In the second row, they share only the one at the top left, and that is all the third figure has. So the rule is to keep the shared marks.',
      'In the last row, both have marks at the bottom right, the bottom and the top left, so the answer has those three. Along each row, the shade gets one step darker, so it is medium.'
    ]
  },
  'same-step': {
    title: 'Same step each time',
    steps: [
      'Take the difference between each number and the next.',
      'If the differences are all the same, add or take away that number once more.',
      'If they are not, divide each number by its neighbor. The same result every time means that you multiply or divide.',
      'In a grid, do this along the rows, and then down the columns.'
    ],
    worked: [
      'The differences are 96, 48, 24 and 12. They are not the same.',
      'Now divide: 192 ÷ 96 = 2, 96 ÷ 48 = 2, and so on. Each number is half of the one before.',
      'Half of 12 is 6.'
    ]
  },
  'growing-step': {
    title: 'A step that grows',
    steps: [
      'Write down the differences between neighbors.',
      'Take the differences between those differences.',
      'If these are all the same, use that number to get the next difference.',
      'Add the next difference to the last number.'
    ],
    worked: [
      'The differences are 7, 12, 17 and 22.',
      'Each of them is 5 more than the one before, so the next one is 27.',
      '78 + 27 = 105.'
    ]
  },
  'two-series': {
    title: 'Two series in one',
    steps: [
      'Suspect two series when the line is long, or when the numbers jump up and down.',
      'Read the first, third and fifth number, and so on. Find their rule.',
      'Read the numbers in between, and find theirs.',
      'Go on with both, in turn.'
    ],
    worked: [
      'The first series is 46, 44, 42, 40. It goes down by 2, so 38 comes next.',
      'The second series is 56, 57, 55, 50. Its steps are up 1, down 2 and down 5. Each is 3 lower than the one before, so the next step is down 8, to 42.',
      'The answer is 38, 42.'
    ]
  },
  'from-before': {
    title: 'Made from the numbers before',
    steps: [
      'When the numbers jump up and down, there are two series. Take every other number, and do each on its own.',
      'Add two neighbors. If the sum is the next number, go on adding.',
      'If not, look at the differences. When each is the same number of times the one before, the series multiplies by that number.',
      'Multiply a number by it, and see how much is missing to the next one. That much is added or taken away each time.',
      'Check both parts on another pair, and then do them on the last number.'
    ],
    worked: [
      '2 + 9 is not 30, so the numbers are not sums.',
      'The differences are 7, 21, 63 and 189. Each is 3 times the one before, so the series multiplies by 3.',
      '2 × 3 = 6, and 3 more make 9. Check: 9 × 3 + 3 = 30.',
      '282 × 3 + 3 = 849.'
    ]
  },
  'combine-line': {
    title: 'Two numbers make the third',
    steps: [
      'Take a full line, and add, subtract or multiply its first two numbers.',
      'Compare the result with the third number. If it is off, note by how much, or by how many times.',
      'Check that the next full line is off in the same way. If it is not, try counting one of the numbers two or three times, or read down the columns.',
      'Do the same with the line of the empty place.'
    ],
    worked: [
      'First row: 11 + 7 = 18, and the third number is 23. That is 5 more.',
      'Second row: 1 + 10 = 11, and the third number is 16. That is 5 more again.',
      'Last row: 4 + 12 = 16, and 5 more make 21.'
    ]
  },
  'mirror-image': {
    title: 'Turned or flipped',
    steps: [
      'Find the longest line of squares in the shape.',
      'Walk along it in your mind toward the rest of the shape. Note whether you then turn left or right.',
      'Do the same walk in an answer. It is the same shape when every line is as long and you turn the same way.',
      'When only the turns go the other way, it is the mirror image. Cross it out.'
    ],
    worked: [
      'The longest line has three squares. Walk along it toward the other two: at the end you turn left.',
      'In the first answer you turn right on the same walk, so it is the mirror image.',
      'In the fifth answer you turn left, and the lines have the same lengths. It is the same shape, turned.'
    ]
  },
  'count-arms': {
    title: 'Count the squares',
    steps: [
      'Split the shape into parts: lines, blocks and single squares that stick out.',
      'Count the squares in each part, and note where the parts join.',
      'Cross out every answer that has other parts or other counts.',
      'Check the answers that are left for the mirror image.'
    ],
    worked: [
      'The shape is a block of four squares with a tail of two.',
      'Only the third and the sixth answer have such a block, so cross out the others.',
      'Walk from the block along the tail. In the shape and in the third answer the tail bends left. In the sixth it bends right, so that one is the mirror image.'
    ]
  },
  'straight-fold': {
    title: 'Open one fold at a time',
    steps: [
      'Start from the hole in the folded paper, and undo the last fold first.',
      'A hole in the part that was folded over comes back on the other side of the fold, as far from it.',
      'Keep the hole where the paper stays.',
      'Undo the next fold in the same way, for every hole you have by now.'
    ],
    worked: [
      'The hole is in row 2, column 5. The last fold brought column 6 onto column 5, so undoing it gives a second hole in column 6.',
      'The first fold brought the left half onto the right half, so column 6 goes back to column 1, and column 5 to column 2.',
      'The holes are in row 2, in columns 1, 2, 5 and 6.'
    ]
  },
  'corner-fold': {
    title: 'Fold over a corner',
    steps: [
      'Undo the last fold first. Find the squares that the diagonal fold runs through. A hole on the fold stays single.',
      'From the hole, go straight to the side until you reach the fold, and count the steps.',
      'From there, take as many steps up or down, toward the corner that was folded.',
      'The second hole is where you end. If that is outside the paper, there is none.'
    ],
    worked: [
      'The top left corner is folded over. The fold runs from row 1, column 3 to row 3, column 1.',
      'The hole is in row 3, column 3. Two steps to the left take you to the fold, at row 3, column 1.',
      'Two steps up from there is row 1, column 1. That is the second hole.'
    ]
  },
  chain: {
    title: 'Join the statements',
    steps: [
      'Find the group that two statements share.',
      'Join them through it: when all A are B and all B are C, all A are C.',
      'Join the result with the next statement, until every statement is used.',
      'Do not turn it around. “All A are C” does not say that all C are A.'
    ],
    worked: [
      'All gardeners are plumbers, and all plumbers are pilots. So all gardeners are pilots.',
      'All pilots are skiers, so all gardeners are skiers.',
      '“All pilots are plumbers” turns the second statement around, so it does not have to be true.'
    ]
  },
  no: {
    title: 'What “no” tells you',
    steps: [
      '“No A are B” works both ways: no B are A either.',
      'Think of two circles that do not touch.',
      'A group that lies fully inside one circle can’t touch the other.',
      'So when no A are B and all C are B, no C are A, and no A are C.'
    ],
    worked: [
      'No teachers are bakers: the two circles do not touch.',
      'All swimmers are bakers, so the swimmers lie inside the circle of the bakers.',
      'So the swimmers can’t touch the teachers: no teachers are swimmers.'
    ]
  },
  'in-between': {
    title: 'Left of and between',
    steps: [
      'Draw a line of places, and write the clues as an order: A … B, with room for others in between.',
      '“Between A and B” has two orders: A … C … B, or B … C … A. Keep both.',
      'Use the other clues to cross out one of them.',
      'Join the orders that are left, and read the place you are asked for.'
    ],
    worked: [
      'Gia is between Kira and Sam, so it is Kira … Gia … Sam, or Sam … Gia … Kira.',
      'Sam is to the left of Gia, so it is Sam … Gia … Kira.',
      'Sam is also to the left of Noah. Everyone else is to the right of Sam, so Sam is at place 1.'
    ]
  },
  some: {
    title: 'What “some” tells you',
    steps: [
      '“Some A are B” means that there is at least one person who is both.',
      'Picture that one person, and follow them through the other statements.',
      'What is true of them is true of some. It does not have to be true of all.',
      '“Some A are B” works both ways: some B are A.'
    ],
    worked: [
      'Some bakers are teachers. Picture one person who is both.',
      'No skiers are bakers, so this person, who is a baker, is not a skier.',
      'This person is a teacher who is not a skier: some teachers are not skiers.'
    ]
  },
  'next-to': {
    title: 'Try each place',
    steps: [
      'Cross out the places that a clue rules out.',
      '“Right next to” means side by side, in either order. Try both.',
      'Put someone in the place you are asked for, and see if every clue still works.',
      'When a clue breaks, cross that person out and try the next one.'
    ],
    worked: [
      'Victor is not at place 1. Kira is not there either, because Victor is to the left of Kira.',
      'Try Sam at place 1. Dan is right next to Sam, so Dan would be at place 2, which a clue rules out.',
      'Only Dan is left for place 1.'
    ]
  },
  'some-not': {
    title: 'What “some are not” tells you',
    steps: [
      '“Some A are not B” means that there is at least one A outside B.',
      'Picture that one person, and follow them through the other statements.',
      'When all C are B, someone outside B is outside C too.',
      'It does not turn around: “some A are not B” does not say that some B are not A.'
    ],
    worked: [
      'Some swimmers are not farmers. Picture one swimmer who is not a farmer.',
      'All golfers are farmers, so this swimmer can’t be a golfer.',
      'So some swimmers are not golfers. “Some farmers are not swimmers” turns the first statement around, so it does not have to be true.'
    ]
  }
};

/** How far the user is with a lesson. */
export function sayLesson({ inRound, timesDone, lastRight }: { inRound: number; timesDone: number; lastRight: number }, total: number): string {
  if (inRound > 0) return `${inRound} of ${total} questions done`;
  return timesDone > 0 ? `Finished, ${lastRight} of ${total} right` : 'Not started';
}
