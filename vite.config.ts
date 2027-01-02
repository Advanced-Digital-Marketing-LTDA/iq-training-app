import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';

/** Starts with the stored questions. They catch most changes to a generator in seconds, and Stryker stops at the first test that fails, so the mutation job is done far sooner. */
class StoredQuestionsFirst extends BaseSequencer {
  override async sort(files: TestSpecification[]) {
    const last = (file: TestSpecification) => Number(!file.moduleId.endsWith('/questions/index.test.ts'));
    return (await super.sort(files)).sort((a, b) => last(a) - last(b));
  }
}

export default defineConfig({
  plugins: [sveltekit({ adapter: adapter() })],
  test: {
    environment: 'node',
    // Each test draws many inputs, and some hash a password or fill a database for each one.
    // They take many times longer while mutations are measured.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    sequence: { sequencer: StoredQuestionsFirst },
    globalSetup: ['src/lib/server/testing/global-setup.ts'],
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/.stryker-tmp/**']
  }
});
