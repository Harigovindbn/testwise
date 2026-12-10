import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simulate, trueEffect, convProb, lambdaForProb } from '../src/simulate.js';

test('closed-form conversion probability inverts exactly', () => {
  for (const p of [0.02, 0.1, 0.4]) for (const a of [0.3, 1, 3]) assert.ok(Math.abs(convProb(lambdaForProb(p, a), a) - p) < 1e-12);
});

test('true effect equals the planted lift when there is no weekday pattern or novelty', () => {
  assert.ok(Math.abs(trueEffect({ metric: 'binary', baseline: 0.07, lift: 0.1 }).rel - 0.1) < 1e-9);
  assert.ok(Math.abs(trueEffect({ metric: 'revenue', baseline: 0.2, lift: -0.05 }).rel + 0.05) < 1e-9);
  assert.ok(trueEffect({ lift: 0, novelty: { amp: 0.3, tau: 2 } }).rel > 0.01);
});

test('simulated means are close to the closed-form truth', () => {
  const { ds, truth } = simulate({ seed: 3, metric: 'binary', baseline: 0.1, lift: 0.2, totalN: 200000 });
  let s = [0, 0], n = [0, 0];
  for (let i = 0; i < ds.y.length; i++) { s[ds.variant[i]] += ds.y[i]; n[ds.variant[i]]++; }
  assert.ok(Math.abs(s[0] / n[0] - truth.control) < 0.003);
  assert.ok(Math.abs(s[1] / n[1] - truth.treatment) < 0.003);
});

test('same seed, same experiment', () => {
  const a = simulate({ seed: 9, totalN: 2000 }).ds, b = simulate({ seed: 9, totalN: 2000 }).ds;
  assert.deepEqual([...a.y], [...b.y]);
  assert.deepEqual([...a.x], [...b.x]);
});
