import base from './stryker.config.js';

/** The nightly run has every mutant in the code, which slows the tests down many times over, so it gives them more time. */
export default { ...base, dryRunTimeoutMinutes: 60, vitest: { configFile: 'vite.nightly.config.ts' } };
