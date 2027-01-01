import { mergeConfig } from 'vitest/config';
import base from './vite.config.ts';

/** The same tests, with more time for each. */
export default mergeConfig(base, { test: { testTimeout: 60_000 } });
