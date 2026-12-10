import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normCdf, normInv, compareMeans, makeRng } from '../src/stats.js';

test('normal CDF and its inverse match table values', () => {
  assert.ok(Math.abs(normCdf(0) - 0.5) < 1e-7);
  assert.ok(Math.abs(normCdf(1.959964) - 0.975) < 1e-6);
  assert.ok(Math.abs(normInv(0.975) - 1.959964) < 1e-5);
  assert.ok(Math.abs(normInv(0.8) - 0.841621) < 1e-5);
  for (const p of [0.001, 0.02, 0.3, 0.7, 0.99, 0.9995]) assert.ok(Math.abs(normCdf(normInv(p)) - p) < 1e-6);
});

test('compareMeans gives the textbook unpooled z-test', () => {
  // 10% vs 12% conversion, 5,000 users each
  const c = { n: 5000, mean: 0.10, variance: 0.10 * 0.90 * 5000 / 4999 };
  const t = { n: 5000, mean: 0.12, variance: 0.12 * 0.88 * 5000 / 4999 };
  const r = compareMeans(c, t);
  assert.ok(Math.abs(r.diff - 0.02) < 1e-12);
  const se = Math.sqrt(0.09 / 4999 + 0.1056 / 4999);
  assert.ok(Math.abs(r.se - se) < 1e-9);
  assert.ok(Math.abs(r.rel - 0.2) < 1e-12);
  assert.ok(r.p < 0.01 && r.p > 0.001);
  assert.ok(r.relCi[0] < 0.2 && r.relCi[1] > 0.2);
});

test('seeded generator is deterministic and has the right moments', () => {
  const a = makeRng(42), b = makeRng(42);
  for (let i = 0; i < 5; i++) assert.equal(a.uniform(), b.uniform());
  const r = makeRng(7); let s = 0, ss = 0, g = 0; const n = 50000;
  for (let i = 0; i < n; i++) { const z = r.normal(); s += z; ss += z * z; g += r.gamma(0.5); }
  assert.ok(Math.abs(s / n) < 0.02);
  assert.ok(Math.abs(ss / n - 1) < 0.03);
  assert.ok(Math.abs(g / n - 0.5) < 0.02);
});
