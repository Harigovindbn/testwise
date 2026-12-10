import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCSV, buildDataset, analyse, powerCalc, srmTest, achievedPower } from '../src/engine.js';
import { simulate } from '../src/simulate.js';

const load = (f) => buildDataset(parseCSV(readFileSync(new URL(`../data/${f}`, import.meta.url), 'utf8')));

test('CSV parser handles quotes, commas and CRLF', () => {
  const rows = parseCSV('a,b\r\n"x, y","he said ""hi"""\r\n1,2\n');
  assert.deepEqual(rows, [{ a: 'x, y', b: 'he said "hi"' }, { a: '1', b: '2' }]);
});

test('dataset builder finds columns by alias and picks the control group', () => {
  const ds = buildDataset(parseCSV('Group,Revenue,pre_spend,Date\ncontrol,10,5,2026-01-01\ntest,0,3,2026-01-02\ncontrol,4,1,2026-01-03\n'));
  assert.equal(ds.labels.control, 'control');
  assert.equal(ds.labels.treatment, 'test');
  assert.equal(ds.columns.pre, 'pre_spend');
  assert.deepEqual([...ds.day], [0, 1, 2]);
  assert.equal(ds.isBinary, false);
  assert.throws(() => buildDataset(parseCSV('variant,metric\nA,1\nB,0\nC,1\n')), /exactly 2 variants/);
  assert.throws(() => buildDataset(parseCSV('foo,metric\nA,1\n')), /No variant column/);
});

test('power calculation matches the standard two-proportion formula', () => {
  // 10% baseline, 10% relative lift: n per group = (1.96 + 0.8416)^2 (0.09 + 0.0979) / 0.01^2 = 14,749
  const r = powerCalc({ baselineMean: 0.10, mde: 0.10, isBinary: true });
  assert.ok(Math.abs(r.controlN - 14749) <= 3, `got ${r.controlN}`);
  assert.ok(Math.abs(achievedPower(0.01, 0.01 / (1.959964 + 0.841621)) - 0.8) < 0.001);
  // unequal split needs more users in total
  assert.ok(powerCalc({ baselineMean: 0.10, mde: 0.10, isBinary: true, split: 0.2 }).totalN > r.totalN);
});

test('SRM test: 50.7% of 100,000 users is a mismatch, 50.1% is not', () => {
  assert.ok(srmTest(49300, 50700).p < 0.001);
  assert.ok(Math.abs(srmTest(49500, 50500).chi2 - 10) < 1e-9);
  assert.ok(srmTest(49900, 50100).p > 0.1);
  assert.ok(srmTest(80000, 20000, 0.2).p > 0.99);
});

test('sample files give the intended verdicts', () => {
  assert.equal(analyse(load('sample_checkout.csv'), { mde: 0.10 }).verdict.code, 'ship');
  assert.equal(analyse(load('sample_widget_srm.csv'), { mde: 0.15 }).verdict.code, 'invalid');
  const nov = analyse(load('sample_banner_novelty.csv'), { mde: 0.10 });
  assert.equal(nov.verdict.code, 'fading');
  assert.equal(nov.checks.find((c) => c.id === 'novelty').status, 'warn');
});

test('stopping early is flagged even when the result looks significant', () => {
  const ds = load('sample_checkout.csv');
  const r = analyse(ds, { mde: 0.10, plannedTotal: 120000 });
  assert.equal(r.verdict.code, 'keep_running');
  assert.ok(r.significant);
});

test('guardrail direction is respected', () => {
  const { ds } = simulate({ seed: 11, totalN: 40000, guardrailHarm: 0.4 });
  assert.equal(analyse(ds, { mde: 0.1 }).guardrails[0].status, 'fail');
  assert.equal(analyse(ds, { mde: 0.1, guardrailDirections: { support_tickets: 'decrease_is_bad' } }).guardrails[0].status, 'pass');
});

test('no date column: novelty and duration checks are skipped, not failed', () => {
  const rows = []; for (let i = 0; i < 400; i++) rows.push({ variant: i % 2 ? 'B' : 'A', metric: String(i % 7 === 0 ? 1 : 0) });
  const r = analyse(buildDataset(rows), { mde: 0.5, plannedTotal: 400 });
  assert.equal(r.checks.find((c) => c.id === 'novelty').status, 'skip');
  assert.equal(r.daily.length, 0);
});

test('CUPED keeps the false-positive rate near 5% on A/A tests and narrows intervals', () => {
  let fpPlain = 0, fpCuped = 0, ratio = 0; const N = 300;
  for (let s = 0; s < N; s++) {
    const { ds } = simulate({ seed: 5000 + s, metric: s % 2 ? 'binary' : 'revenue', baseline: s % 2 ? 0.08 : 0.12, shape: 0.5, totalN: 6000 });
    const r = analyse(ds, { mde: 0.2 });
    if (r.plain.p < 0.05) fpPlain++;
    if (r.cuped.p < 0.05) fpCuped++;
    ratio += r.cuped.se / r.plain.se;
  }
  assert.ok(fpPlain / N > 0.015 && fpPlain / N < 0.09, `plain ${fpPlain / N}`);
  assert.ok(fpCuped / N > 0.015 && fpCuped / N < 0.09, `cuped ${fpCuped / N}`);
  assert.ok(ratio / N < 0.97);
});
