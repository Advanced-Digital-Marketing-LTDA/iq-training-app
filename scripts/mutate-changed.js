// Runs Stryker on the source files listed on stdin and fails if they score below the threshold or Stryker skips one.
// Reads files under src as `git diff --name-only -z` or `git ls-files -z` prints them: without -z, git quotes unusual names.
// The argument says which part of the list to run: 2/4 is the second of four, 1/1 is all of it.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { text } from 'node:stream/consumers';
import { unmutated } from '../stryker.config.js';
import { checkEveryFileRead, partOf, patternFor, sortChanged } from './mutation-patterns.js';

if (process.argv.length !== 3) throw new Error('Pass the files on stdin, and the part as the only argument, such as 1/1');
const { files: all, notMutated } = sortChanged(await text(process.stdin), unmutated);
const part = process.argv[2];
const files = partOf(all, part);
if (part !== '1/1' && files.length === 0) throw new Error(`Part ${part} has no files to mutate, so the list or the number of parts is wrong`);
if (notMutated.length > 0) {
  console.warn(`WARNING: ${notMutated.length} file(s) are not mutation tested; the E2E suite or the container job must cover them:\n${notMutated.join('\n')}`);
}
if (files.length === 0) {
  console.log('No TypeScript source files to mutate.');
  process.exit(0);
}
console.log(`Mutating ${files.length} file(s):\n${files.join('\n')}`);
// Started without npx, which passes arguments through a shell that turns an escaped [id] back into a plain one.
const stryker = spawn(process.execPath, ['node_modules/@stryker-mutator/core/bin/stryker.js', 'run', 'stryker.changed.config.js', '--mutate', files.map(patternFor).join(',')], { stdio: ['ignore', 'pipe', 'inherit'] });
let output = '';
stryker.stdout.setEncoding('utf8').on('data', chunk => {
  output += chunk;
  process.stdout.write(chunk);
});
const [status, signal] = await once(stryker, 'close');
if (signal) throw new Error(`Stryker was stopped by ${signal}`);
if (status !== 0) process.exit(status);
checkEveryFileRead(output, files.length);
