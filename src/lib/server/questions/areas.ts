import type { CheckType, PracticeType, QuestionType } from './index.js';

interface Area {
  practice: readonly PracticeType[];
  usual: CheckType;
  /** Appears only in the long checks, so it is still new to the user in the last one. */
  sealed: CheckType;
}

export const AREAS = {
  patterns: { practice: ['grid-puzzle'], usual: 'figure-sequence', sealed: 'odd-one-out' },
  numbers: { practice: ['number-series', 'number-grid', 'comparison'], usual: 'missing-operator', sealed: 'balance-puzzle' },
  spatial: { practice: ['mental-rotation', 'paper-folding'], usual: 'shape-assembly', sealed: 'cube-net' },
  logic: { practice: ['syllogism', 'ordering', 'deduction', 'odd-word-out'], usual: 'rule-testing', sealed: 'analogy' }
} as const satisfies Record<string, Area>;

export type AreaName = keyof typeof AREAS;
export const AREA_NAMES = Object.keys(AREAS) as AreaName[];

export function areaOf(type: QuestionType): AreaName {
  const area = AREA_NAMES.find(name => {
    const { practice, usual, sealed }: Area = AREAS[name];
    return [...practice, usual, sealed].includes(type as CheckType & PracticeType);
  });
  if (!area) throw new Error(`No area for "${type}"`);
  return area;
}
