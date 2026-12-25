import type { PartName, Progress } from '#lib/server/planner/session.js';
import type { Review } from '#lib/server/planner/time.js';
import type { AreaName } from '#lib/server/questions/areas.js';

export const PART_NAMES: Record<PartName, string> = {
  coaching: 'Rule coaching',
  mixed: 'Mixed problems',
  vocabulary: 'Vocabulary',
  experimental: 'Experimental slot'
};

export const AREA_LABELS: Record<AreaName, string> = {
  patterns: 'Patterns',
  numbers: 'Numbers',
  spatial: 'Spatial reasoning',
  logic: 'Verbal logic'
};

/** Why the time for each area changed, or why it did not. */
export function sayReview({ to, minutes }: Review): string {
  if (!to) return 'No area gained clearly more than the others, so the time for each stays the same.';
  const area = AREA_LABELS[to].toLowerCase();
  return `You gained clearly more in ${area} than in the other areas, so ${minutes} more minutes a day go to ${area}.`;
}

export const sayDone = ({ done, minutes }: Progress): string => (done === minutes ? 'Done' : `${done} of ${minutes} minutes done`);
