import { matchesGlob } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { checkEveryFileRead, patternFor, sortChanged } from './mutation-patterns.mjs';

describe('patternFor', () => {
  it('matches a route with a parameter, and not the one-letter route its plain path would match', () => {
    const pattern = patternFor('src/routes/x/[id]/+server.ts');
    expect(matchesGlob('src/routes/x/[id]/+server.ts', pattern)).toBe(true);
    expect(matchesGlob('src/routes/x/i/+server.ts', pattern)).toBe(false);
  });

  it('matches its own file for every route name SvelteKit allows', async () => {
    const segment = fc.constantFrom('[id]', '[[lang]]', '[...rest]', '[x+2e]well-known', '(app)', 'plain', '[a]-[b]');
    await fc.assert(
      fc.property(fc.array(segment, { minLength: 1, maxLength: 5 }), segments => {
        const file = `src/routes/${segments.join('/')}/+page.server.ts`;
        expect(matchesGlob(file, patternFor(file))).toBe(true);
      })
    );
  });

  it('matches a name holding * or ? and none of the files a wildcard would match', () => {
    for (const [file, other] of [['src/lib/a*b.ts', 'src/lib/axb.ts'], ['src/lib/a?b.ts', 'src/lib/axb.ts']] as const) {
      const pattern = patternFor(file);
      expect(matchesGlob(file, pattern)).toBe(true);
      expect(matchesGlob(other, pattern)).toBe(false);
    }
  });

  it('refuses a name with a comma, which Stryker would read as two patterns', () => {
    expect(() => patternFor('src/lib/a,b.ts')).toThrow('src/lib/a,b.ts has a comma in its name, which Stryker reads as two patterns; rename it');
  });

  it('refuses a path no pattern can match, instead of leaving the file out', () => {
    expect(() => patternFor('src/lib/{a,b}.ts')).toThrow('No pattern matches src/lib/{a,b}.ts, so Stryker would skip it');
  });
});

describe('sortChanged', () => {
  it('separates the files to mutate from those only other tests cover, and leaves tests out of both', () => {
    const list = ['src/lib/a.ts', 'src/lib/a.test.ts', 'src/lib/caf\u00e9 "b".ts', 'src/cli/migrate.ts', 'src/app.css'].map(file => `${file}\0`).join('');
    expect(sortChanged(list, ['src/**/*.test.ts', 'src/cli/**'])).toEqual({ files: ['src/lib/a.ts', 'src/lib/caf\u00e9 "b".ts'], notMutated: ['src/cli/migrate.ts', 'src/app.css'] });
  });

  it('finds nothing in an empty list', () => {
    expect(sortChanged('', [])).toEqual({ files: [], notMutated: [] });
  });

  it('refuses a list that is not separated by NUL, instead of reading it as one file', () => {
    expect(() => sortChanged('src/lib/a.ts\nsrc/app.css\n', [])).toThrow('The list of changed files must come from git diff --name-only -z');
  });
});

describe('checkEveryFileRead', () => {
  const log = (count: string) => `INFO ProjectReader Found 3 of 90\nINFO Instrumenter Instrumented ${count} source file(s) with 0 mutant(s)\n`;

  it('accepts a run that read every file, even one with nothing to mutate', () => {
    expect(() => checkEveryFileRead(log('3'), 3)).not.toThrow();
    expect(() => checkEveryFileRead(log('12'), 12)).not.toThrow();
  });

  it('refuses a run that read fewer files or does not say how many', () => {
    expect(() => checkEveryFileRead(log('2'), 3)).toThrow('Stryker read 2 of the 3 changed files');
    expect(() => checkEveryFileRead(log('0'), 1)).toThrow('Stryker read 0 of the 1 changed files');
    expect(() => checkEveryFileRead('', 1)).toThrow('Stryker did not say how many files it read');
  });
});
