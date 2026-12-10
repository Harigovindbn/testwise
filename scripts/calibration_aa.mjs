// Extra dev check: 800 more A/A experiments (no true effect) to measure the false-positive rate
// with a bigger sample than the 250 A/A runs inside the dev set.
import { writeFileSync } from 'node:fs';
import { buildScenarios, runScenario, summarise } from './eval_lib.mjs';
import { DEV } from './configs.mjs';
const sc = buildScenarios({ ...DEV, name: 'aa-calibration', seed: 999, mix: { aa: 800 }, maxN: 40000 });
const s = summarise(sc.map(runScenario));
const out = { experiments: s.experiments, false_positive_rate_aa: s.false_positive_rate_aa, ci_coverage_95: s.ci_coverage_95, peeking_aa: s.peeking_aa };
console.log(JSON.stringify(out, null, 2));
writeFileSync(new URL('../eval/dev_aa_calibration.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
