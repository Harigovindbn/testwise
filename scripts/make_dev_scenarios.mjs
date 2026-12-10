import { writeFileSync } from 'node:fs';
import { buildScenarios } from './eval_lib.mjs';
import { DEV } from './configs.mjs';
const sc = buildScenarios(DEV);
writeFileSync(new URL('../eval/dev_scenarios.json', import.meta.url), JSON.stringify(sc, null, 1) + '\n');
console.log(`${sc.length} dev scenarios, ${sc.reduce((a, s) => a + s.spec.totalN, 0).toLocaleString()} users`);
