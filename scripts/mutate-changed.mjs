// Runs Stryker on the source files a pull request changes and fails if they score below the threshold or Stryker skips one.
// Reads the changed files under src from stdin, as `git diff --name-only -z` prints them: without -z, git quotes unusual names.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { unmutated } from '../stryker.config.mjs';
import { checkEveryFileRead, patternFor, sortChanged } from './mutation-patterns.mjs';

if (process.argv.length > 2) throw new Error('Pass the changed files on stdin, not as arguments');
const { files, notMutated } = sortChanged(await text(process.stdin), unmutated);
if (notMutated.length > 0) {
  console.warn(`WARNING: ${notMutated.length} changed file(s) are not mutation tested; the E2E suite or the container job must cover them:\n${notMutated.join('\n')}`);
}
if (files.length === 0) {
  console.log('No changed TypeScript source files to mutate.');
  process.exit(0);
}
console.log(`Mutating ${files.length} changed file(s):\n${files.join('\n')}`);
// Started without npx, which passes arguments through a shell that turns an escaped [id] back into a plain one.
const stryker = spawn(process.execPath, ['node_modules/@stryker-mutator/core/bin/stryker.js', 'run', 'stryker.changed.config.mjs', '--mutate', files.map(patternFor).join(',')], { stdio: ['ignore', 'pipe', 'inherit'] });
let output = '';
stryker.stdout.setEncoding('utf8').on('data', chunk => {
  output += chunk;
  process.stdout.write(chunk);
});
const [status, signal] = await once(stryker, 'close');
if (signal) throw new Error(`Stryker was stopped by ${signal}`);
if (status !== 0) process.exit(status);
checkEveryFileRead(output, files.length);
