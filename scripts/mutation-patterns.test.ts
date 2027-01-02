import { matchesGlob } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkEveryFileRead, partOf, patternFor, sortChanged } from './mutation-patterns.js';

/** A folder or file name, with the marks that SvelteKit routes and globs use. */
const aSegment = fc.oneof(fc.constantFrom('[id]', '[[lang]]', '[...rest]', '[x+2e]well-known', '(app)', '[a]-[b]', 'a*b', 'a?b', 'axb', 'i'), fc.stringMatching(/^[a-z0-9._-]{1,8}$/).filter(name => !/^\.+$/.test(name)));
const aFile = fc.array(aSegment, { minLength: 1, maxLength: 5 }).map(segments => `src/${segments.join('/')}.ts`);

describe('patternFor', () => {
  it('matches its own file and no other, whatever the names hold', async () => {
    await fc.assert(
      fc.property(aFile, aFile, (file, other) => {
        const pattern = patternFor(file);
        expect(matchesGlob(file, pattern)).toBe(true);
        // A file that a mark of the name would match as a wildcard or a set of letters.
        for (const near of [other, file.replace(/\*|\?|\[[^\]/]*\]/, 'x'), file.replace(/\[([^\]/])[^\]/]*\]/, '$1')]) {
          if (near !== file) expect(matchesGlob(near, pattern), near).toBe(false);
        }
      })
    );
  });

  it('refuses a name with a comma, which Stryker would read as two patterns', async () => {
    const aName = fc.stringMatching(/^[a-z]{0,8}$/);
    await fc.assert(
      fc.property(aName, aName, (before, after) => {
        const file = `src/${before},${after}.ts`;
        expect(() => patternFor(file)).toThrow(`${file} has a comma in its name`);
      })
    );
  });

  it('refuses a path no pattern can match, instead of leaving the file out', async () => {
    const aName = fc.stringMatching(/^[a-z]{1,8}$/);
    await fc.assert(
      fc.property(aName, aName, (one, another) => {
        const file = `src/{${one},${another}}.ts`;
        expect(() => patternFor(file)).toThrow(`No pattern matches ${file}, so Stryker would skip it`);
      })
    );
  });
});

describe('sortChanged', () => {
  // A name that starts with a dot is hidden from a glob, so Vitest would not run it as a test either.
  const aName = fc.string({ unit: 'grapheme', minLength: 1, maxLength: 10 }).filter(name => !/[\0/]/.test(name) && !name.startsWith('.'));
  const anyChanged = fc.record({
    sources: fc.uniqueArray(aName.map(name => `src/lib/${name}.ts`).filter(file => !file.endsWith('.test.ts'))),
    tests: fc.uniqueArray(aName.map(name => `src/lib/${name}.test.ts`)),
    unmutated: fc.uniqueArray(aName.map(name => `src/cli/${name}.ts`).filter(file => !file.endsWith('.test.ts'))),
    others: fc.uniqueArray(aName.map(name => `src/${name}.css`))
  });

  it('separates the files to mutate from those only other tests cover, in the order of the list, and leaves tests out of both', async () => {
    await fc.assert(
      fc.property(anyChanged, fc.nat(), ({ sources, tests, unmutated, others }, turn) => {
        const all = [...sources, ...tests, ...unmutated, ...others];
        const listed = [...all.slice(turn % (all.length || 1)), ...all.slice(0, turn % (all.length || 1))];
        expect(sortChanged(listed.map(file => `${file}\0`).join(''), ['src/**/*.test.ts', 'src/cli/**'])).toEqual({
          files: listed.filter(file => sources.includes(file)),
          notMutated: listed.filter(file => unmutated.includes(file) || others.includes(file))
        });
      })
    );
  });

  it('refuses a list that is not separated by NUL, instead of reading it as one file', async () => {
    await fc.assert(fc.property(fc.string({ minLength: 1 }).filter(list => !list.endsWith('\0')), list => {
      expect(() => sortChanged(list, [])).toThrow('The list of files must come from git diff --name-only -z or git ls-files -z');
    }));
  });
});

describe('partOf', () => {
  it('puts every file in exactly one part, with neighbours in different parts and sizes that differ by one at most', async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(fc.string(), { maxLength: 40 }), fc.integer({ min: 1, max: 8 }), (files, count) => {
        const parts = Array.from({ length: count }, (_, i) => partOf(files, `${i + 1}/${count}`));
        expect(parts.flat().sort()).toEqual([...files].sort());
        const sizes = parts.map(part => part.length);
        expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThanOrEqual(1);
        if (count > 1) for (const part of parts) for (const file of part) expect(part).not.toContain(files[files.indexOf(file) + 1]);
      })
    );
  });

  it('refuses a part that does not exist or is not written as one, instead of leaving files out', async () => {
    const count = fc.integer({ min: 1, max: 8 });
    const noPart = fc.oneof(
      fc.tuple(count, fc.integer({ min: 1, max: 8 })).map(([all, over]) => `${all + over}/${all}`),
      count.map(all => `0/${all}`),
      fc.nat().map(number => `${number}/0`),
      fc.tuple(count, count, count).map(numbers => numbers.join('/')),
      fc.tuple(count, count).map(([number, all]) => `${number}.5/${all}`),
      fc.string().filter(part => !/^\d+\/\d+$/.test(part))
    );
    await fc.assert(
      fc.property(fc.array(fc.string()), noPart, (files, part) => {
        expect(() => partOf(files, part)).toThrow(`The part must be like 2/4, not ${part}`);
      })
    );
  });
});

describe('checkEveryFileRead', () => {
  const log = (before: string, read: number) => `${before}\nINFO Instrumenter Instrumented ${read} source file(s) with 0 mutant(s)\n`;
  const aCount = fc.integer({ min: 0, max: 500 });
  const noise = fc.string().filter(text => !text.includes('Instrumented'));

  it('accepts a run that read every file, and refuses one that read another number', async () => {
    await fc.assert(
      fc.property(noise, aCount, aCount, (before, expected, read) => {
        expect(() => checkEveryFileRead(log(before, expected), expected)).not.toThrow();
        if (read !== expected) expect(() => checkEveryFileRead(log(before, read), expected)).toThrow(`Stryker read ${read} of the ${expected} files`);
      })
    );
  });

  it('refuses a run that does not say how many files it read', async () => {
    await fc.assert(
      fc.property(noise, aCount, (output, expected) => {
        expect(() => checkEveryFileRead(output, expected)).toThrow('Stryker did not say how many files it read');
      })
    );
  });
});
