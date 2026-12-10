// Usage: node scripts/evaluate.mjs dev|holdout [--limit N]
// dev: (re)builds eval/dev_results.json. holdout: prints the result; the first run was stored once
// by scripts/run_holdout_once.mjs and is never overwritten here.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { runScenario, summarise } from './eval_lib.mjs';

const which = process.argv[2] ?? 'dev';
const limitArg = process.argv.indexOf('--limit');
const limit = limitArg > 0 ? Number(process.argv[limitArg + 1]) : Infinity;
const file = new URL(`../eval/${which}_scenarios.json`, import.meta.url);
if (!existsSync(file)) { console.error(`Missing eval/${which}_scenarios.json`); process.exit(1); }
const scenarios = JSON.parse(readFileSync(file, 'utf8')).slice(0, limit);
const t0 = Date.now();
const records = scenarios.map(runScenario);
const summary = summarise(records);
console.log(JSON.stringify(summary, null, 2));
console.error(`${records.length} experiments in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
if (which === 'dev' && limit === Infinity) {
  writeFileSync(new URL('../eval/dev_results.json', import.meta.url), JSON.stringify({ summary, records }, null, 1) + '\n');
}
