// Records SHA-256 hashes of the engine, simulator, evaluation code and dev scenarios.
// Run once before the held-out set was created; tests/reproduce.test.mjs checks the hashes still match.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
export const FROZEN_FILES = ['src/stats.js', 'src/engine.js', 'src/simulate.js', 'scripts/eval_lib.mjs', 'scripts/configs.mjs', 'eval/dev_scenarios.json'];
export const hashFile = (f) => createHash('sha256').update(readFileSync(new URL(`../${f}`, import.meta.url))).digest('hex');
if (process.argv[1] && process.argv[1].endsWith('freeze.mjs')) {
  const out = { frozen_at: new Date().toISOString(), note: 'Engine and dev set frozen before the held-out scenarios were written.', files: Object.fromEntries(FROZEN_FILES.map((f) => [f, hashFile(f)])) };
  writeFileSync(new URL('../eval/FROZEN.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
  console.log(out);
}
