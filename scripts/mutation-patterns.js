import { matchesGlob } from 'node:path';

/**
 * The pattern that makes Stryker mutate a file. Stryker reads each path as a glob, where the [id] of a route such as
 * src/routes/x/[id]/+server.ts would match one letter, and skips a pattern that matches nothing without failing.
 * @param {string} file
 */
export function patternFor(file) {
  const pattern = file.replace(/[[\]*?]/g, '[$&]');
  if (!matchesGlob(file, pattern)) throw new Error(`No pattern matches ${file}, so Stryker would skip it`);
  if (file.includes(',')) throw new Error(`${file} has a comma in its name, which Stryker reads as two patterns; rename it`);
  return pattern;
}

/**
 * Splits the listed files into those to mutate and those only other tests cover. Test files are in neither.
 * @param {string} list the output of git diff --name-only -z or git ls-files -z
 * @param {readonly string[]} unmutated
 */
export function sortChanged(list, unmutated) {
  if (list !== '' && !list.endsWith('\0')) throw new Error('The list of files must come from git diff --name-only -z or git ls-files -z');
  const changed = list.split('\0').filter(Boolean);
  const files = changed.filter(file => file.endsWith('.ts') && !unmutated.some(pattern => matchesGlob(file, pattern)));
  return { files, notMutated: changed.filter(file => !files.includes(file) && !file.endsWith('.test.ts')) };
}

/**
 * Fails unless Stryker's log says it read as many files as it was given: it only warns about a file it cannot find.
 * @param {string} output
 * @param {number} expected
 */
export function checkEveryFileRead(output, expected) {
  const read = /Instrumented (\d+) source file\(s\)/.exec(output)?.[1];
  if (read === undefined) throw new Error('Stryker did not say how many files it read');
  if (Number(read) !== expected) throw new Error(`Stryker read ${read} of the ${expected} files`);
}

/**
 * One of the parts that mutation testing is split into, so that several machines can share it. Neighbours go to
 * different parts, because files that take long to test, such as the question generators, lie next to each other.
 * @param {readonly string[]} files
 * @param {string} part such as 2/4
 */
export function partOf(files, part) {
  const [number, count] = /^(\d+)\/(\d+)$/.exec(part)?.slice(1).map(Number) ?? [];
  if (!number || !count || number > count) throw new Error(`The part must be like 2/4, not ${part}`);
  return files.filter((_, index) => index % count === number - 1);
}
