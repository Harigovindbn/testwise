import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { runScenario } from '../scripts/eval_lib.mjs';
import { FROZEN_FILES, hashFile } from '../scripts/freeze.mjs';

const read = (f) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'));

test('engine, simulator and dev set are unchanged since freezing', () => {
  const frozen = read('eval/FROZEN.json');
  for (const f of FROZEN_FILES) assert.equal(hashFile(f), frozen.files[f], `${f} changed after the freeze`);
});

test('stored dev results reproduce exactly (first 25 experiments)', () => {
  const sc = read('eval/dev_scenarios.json');
  const { records } = read('eval/dev_results.json');
  for (let i = 0; i < 25; i++) assert.deepEqual(runScenario(sc[i]), records[i]);
});

test('held-out first run exists and reproduces (first 10 experiments)', () => {
  assert.ok(existsSync(new URL('../eval/holdout_first_run.json', import.meta.url)));
  const sc = read('eval/holdout_scenarios.json');
  const { records, summary } = read('eval/holdout_first_run.json');
  assert.equal(summary.experiments, sc.length);
  for (let i = 0; i < 10; i++) assert.deepEqual(runScenario(sc[i]), records[i]);
});
