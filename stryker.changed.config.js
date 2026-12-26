import base from './stryker.config.js';

/** Run of scripts/mutate-changed.js: only the files it is given, which must score at least 80%. */
export default { ...base, incremental: false, thresholds: { ...base.thresholds, break: 80 } };
