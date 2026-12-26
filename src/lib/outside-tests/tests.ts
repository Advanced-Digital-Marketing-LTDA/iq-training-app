/** The tests that count toward the match, which all have a mean of 100 and a standard deviation of 15, and `other` for the rest. */
export const OUTSIDE_TEST_LABELS = {
  'wais-5': 'WAIS-5',
  'wais-iv': 'WAIS-IV',
  sb5: 'Stanford-Binet 5',
  other: 'Another test'
} as const;

export type OutsideTest = keyof typeof OUTSIDE_TEST_LABELS;

export const OUTSIDE_TESTS = Object.keys(OUTSIDE_TEST_LABELS) as OutsideTest[];
