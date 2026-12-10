import { writeFileSync } from 'node:fs';
import { buildScenarios } from './eval_lib.mjs';
import { HOLDOUT } from './holdout_config.mjs';
const sc = buildScenarios(HOLDOUT);
writeFileSync(new URL('../eval/holdout_scenarios.json', import.meta.url), JSON.stringify(sc, null, 1) + '\n');
console.log(`${sc.length} held-out scenarios, ${sc.reduce((a, s) => a + s.spec.totalN, 0).toLocaleString()} users`);
