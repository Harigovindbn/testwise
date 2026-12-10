// Runs the held-out set ONE time and stores the result. Refuses to overwrite an existing first run.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { runScenario, summarise } from './eval_lib.mjs';
import { FROZEN_FILES, hashFile } from './freeze.mjs';
const out = new URL('../eval/holdout_first_run.json', import.meta.url);
if (existsSync(out)) { console.error('eval/holdout_first_run.json already exists; the held-out set is only run once.'); process.exit(1); }
const frozen = JSON.parse(readFileSync(new URL('../eval/FROZEN.json', import.meta.url), 'utf8'));
for (const f of FROZEN_FILES) if (frozen.files[f] !== hashFile(f)) { console.error(`${f} changed since freezing`); process.exit(1); }
const scenarios = JSON.parse(readFileSync(new URL('../eval/holdout_scenarios.json', import.meta.url), 'utf8'));
const records = scenarios.map(runScenario);
const summary = summarise(records);
writeFileSync(out, JSON.stringify({ run_at: new Date().toISOString(), engine_hashes_verified: true, summary, records }, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 2));
