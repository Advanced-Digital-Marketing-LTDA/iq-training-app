import base from './stryker.config.js';

/** Pull request run: only the changed files, which must score at least 80%. */
export default { ...base, incremental: false, thresholds: { ...base.thresholds, break: 80 } };
