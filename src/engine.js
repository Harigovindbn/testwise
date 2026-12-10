// TestWise engine: trust checks first, then lift, CUPED, power and a plain-language verdict.
// Pure ES module with no dependencies, shared by the web page, the tests and the evaluation scripts.

import { normCdf, normInv, pTwoSided, compareMeans } from './stats.js';

export { normCdf, normInv } from './stats.js';

export const DEFAULTS = Object.freeze({
  alpha: 0.05,            // two-sided significance level for the primary metric
  power: 0.8,             // target power used for the planned sample size
  mde: 0.05,              // minimum detectable effect, relative (5% = 0.05)
  expectedSplit: 0.5,     // designed share of users in the treatment group
  srmAlpha: 0.001,        // sample ratio mismatch alarm level (industry convention)
  minDays: 7,             // at least one full week so every weekday is represented
  noveltyZ: 2.326,        // one-sided p < 0.01 for "daily lift is shrinking over time"
  noveltyMinDays: 6,
  guardrailAlpha: 0.025,  // one-sided alarm level for a guardrail getting worse
  useCuped: true,
  plannedTotal: null,     // planned total users; if null it is computed from the control baseline
});

// ---------------------------------------------------------------- CSV and dataset

/** Minimal RFC-4180 CSV parser returning an array of objects keyed by header. */
export function parseCSV(text) {
  const rows = []; let row = []; let field = ''; let q = false;
  const s = String(text).replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); if (row.length > 1 || row[0] !== '') rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, j) => [h, (r[j] ?? '').trim()])));
}

const ALIASES = {
  user: ['user_id', 'user', 'userid', 'visitor_id', 'customer_id', 'id'],
  variant: ['variant', 'group', 'arm', 'bucket', 'version', 'treatment'],
  metric: ['metric', 'converted', 'conversion', 'revenue', 'value', 'outcome', 'y', 'orders'],
  pre: ['pre_metric', 'pre', 'pre_period', 'pre_value', 'covariate', 'x', 'pre_revenue', 'pre_orders', 'pre_visits', 'pre_sessions'],
  date: ['date', 'day', 'exposure_date', 'first_seen', 'assigned_date', 'timestamp'],
};
const CONTROL_NAMES = /^(a|control|ctrl|baseline|old|original|0|c)$/i;

function findColumn(headers, key) {
  const norm = headers.map((h) => h.toLowerCase().replace(/[\s-]+/g, '_'));
  for (const alias of ALIASES[key]) {
    const i = norm.indexOf(alias);
    if (i >= 0) return headers[i];
  }
  if (key === 'pre') { const i = norm.findIndex((h) => h.startsWith('pre_')); if (i >= 0) return headers[i]; }
  return null;
}

function dayIndex(values) {
  if (values.every((v) => /^-?\d+$/.test(v))) {
    const nums = values.map(Number); const lo = Math.min(...nums);
    return { days: nums.map((v) => v - lo), labels: null };
  }
  const ms = values.map((v) => Date.parse(String(v).slice(0, 10) + 'T00:00:00Z'));
  if (ms.some((v) => Number.isNaN(v))) return null;
  let lo = Infinity; for (const v of ms) if (v < lo) lo = v;
  const days = ms.map((v) => Math.round((v - lo) / 86400000));
  return { days, firstDate: new Date(lo).toISOString().slice(0, 10) };
}

/**
 * Turn parsed CSV rows (one row per user) into the column arrays the engine works on.
 * Recognised columns: variant (required), metric (required), pre_metric, date, user_id, guardrail_*.
 */
export function buildDataset(rows, { metric = null } = {}) {
  const warnings = [];
  if (!rows.length) throw new Error('The file has no data rows.');
  const headers = Object.keys(rows[0]);
  const vCol = findColumn(headers, 'variant');
  const yCol = metric && headers.includes(metric) ? metric : findColumn(headers, 'metric');
  if (!vCol) throw new Error('No variant column found. Name it "variant" (or group / arm).');
  if (!yCol) throw new Error('No metric column found. Name it "metric" (or converted / revenue / value).');
  const xCol = findColumn(headers, 'pre');
  const dCol = findColumn(headers, 'date');
  const uCol = findColumn(headers, 'user');
  const gCols = headers.filter((h) => /^guardrail_/i.test(h));

  const labels = [...new Set(rows.map((r) => r[vCol]).filter((v) => v !== ''))].sort();
  if (labels.length !== 2) throw new Error(`Expected exactly 2 variants, found ${labels.length} (${labels.slice(0, 5).join(', ')}).`);
  let control = labels.find((l) => CONTROL_NAMES.test(l)) ?? labels[0];
  const treatment = labels.find((l) => l !== control);

  const keep = [];
  let dropped = 0;
  for (const r of rows) {
    const y = Number(r[yCol]);
    if (r[vCol] === '' || r[yCol] === '' || !Number.isFinite(y)) { dropped++; continue; }
    keep.push(r);
  }
  if (dropped) warnings.push(`${dropped} row(s) skipped because the variant or metric was empty or not a number.`);
  const n = keep.length;
  const variant = new Uint8Array(n), y = new Float64Array(n);
  let x = xCol ? new Float64Array(n) : null;
  let badX = 0;
  keep.forEach((r, i) => {
    variant[i] = r[vCol] === treatment ? 1 : 0;
    y[i] = Number(r[yCol]);
    if (x) { const v = Number(r[xCol]); if (r[xCol] === '' || !Number.isFinite(v)) { badX++; x[i] = 0; } else x[i] = v; }
  });
  if (x && badX > n * 0.2) { warnings.push(`Pre-period column "${xCol}" is missing for ${badX} users, so CUPED is switched off.`); x = null; }
  else if (x && badX) warnings.push(`Pre-period value missing for ${badX} users; treated as 0.`);

  let day = null, firstDate = null;
  if (dCol) {
    const di = dayIndex(keep.map((r) => r[dCol]));
    if (di) { day = Int32Array.from(di.days); firstDate = di.firstDate ?? null; }
    else warnings.push(`Could not read dates in "${dCol}"; daily checks are skipped.`);
  }
  let duplicates = 0;
  if (uCol) {
    const seen = new Map();
    keep.forEach((r, i) => {
      const id = r[uCol]; if (id === '') return;
      const prev = seen.get(id);
      if (prev === undefined) seen.set(id, variant[i]);
      else if (prev !== variant[i]) duplicates++;
    });
  }
  const guardrails = gCols.map((name) => ({
    name: name.replace(/^guardrail_/i, ''),
    values: Float64Array.from(keep, (r) => { const v = Number(r[name]); return Number.isFinite(v) ? v : 0; }),
  }));
  const isBinary = y.every((v) => v === 0 || v === 1);
  return {
    variant, y, x, day, guardrails, isBinary, firstDate, duplicates, warnings,
    labels: { control, treatment }, columns: { variant: vCol, metric: yCol, pre: xCol, date: dCol, user: uCol },
    metricName: yCol,
  };
}

// ---------------------------------------------------------------- power

/**
 * Total sample size needed to detect a relative change `mde` in the mean with the given power,
 * for a treatment share `split`. varianceReduction (0-1) models CUPED.
 */
export function powerCalc({ baselineMean, baselineVar = null, mde, alpha = 0.05, power = 0.8, isBinary = false, split = 0.5, varianceReduction = 0 }) {
  if (!(baselineMean > 0) || !(mde > 0)) return null;
  const delta = baselineMean * mde;
  let vc, vt;
  if (isBinary) {
    const p1 = baselineMean, p2 = Math.min(0.999999, baselineMean * (1 + mde));
    vc = p1 * (1 - p1); vt = p2 * (1 - p2);
  } else {
    vc = baselineVar; vt = baselineVar;
  }
  const k = 1 - varianceReduction;
  const za = normInv(1 - alpha / 2), zb = normInv(power);
  const total = ((za + zb) ** 2) * k * (vc / (1 - split) + vt / split) / (delta * delta);
  const totalN = Math.ceil(total);
  return { totalN, treatmentN: Math.ceil(totalN * split), controlN: Math.ceil(totalN * (1 - split)), delta };
}

/** Power to detect an absolute difference `delta` given its standard error. */
export function achievedPower(delta, se, alpha = 0.05) {
  if (!(se > 0)) return NaN;
  const za = normInv(1 - alpha / 2);
  return normCdf(Math.abs(delta) / se - za) + normCdf(-Math.abs(delta) / se - za);
}

// ---------------------------------------------------------------- checks

/** Sample ratio mismatch: chi-square goodness of fit of the observed split against the designed split. */
export function srmTest(nC, nT, expectedSplit = 0.5) {
  const N = nC + nT;
  const eT = N * expectedSplit, eC = N - eT;
  const chi2 = (nT - eT) ** 2 / eT + (nC - eC) ** 2 / eC;
  const p = pTwoSided(Math.sqrt(chi2)); // chi-square with 1 df
  return { chi2, p, observedShare: nT / N, expectedShare: expectedSplit };
}

function cupedAdjust(y, x) {
  let sx = 0, sy = 0; const n = y.length;
  for (let i = 0; i < n; i++) { sx += x[i]; sy += y[i]; }
  const mx = sx / n, my = sy / n;
  let cxy = 0, cxx = 0, cyy = 0;
  for (let i = 0; i < n; i++) { const dx = x[i] - mx, dy = y[i] - my; cxy += dx * dy; cxx += dx * dx; cyy += dy * dy; }
  if (cxx === 0) return null;
  const theta = cxy / cxx;
  const adj = new Float64Array(n);
  for (let i = 0; i < n; i++) adj[i] = y[i] - theta * (x[i] - mx);
  const corr = cyy > 0 ? cxy / Math.sqrt(cxx * cyy) : 0;
  return { adj, theta, corr };
}

function groupStats(values, variant, mask = null) {
  const s = [{ n: 0, s: 0, ss: 0 }, { n: 0, s: 0, ss: 0 }];
  for (let i = 0; i < values.length; i++) {
    if (mask && !mask[i]) continue;
    const g = s[variant[i]]; const v = values[i];
    g.n++; g.s += v; g.ss += v * v;
  }
  return s.map(({ n, s: sum, ss }) => {
    const mean = n ? sum / n : NaN;
    return { n, mean, variance: n > 1 ? Math.max(0, (ss - n * mean * mean) / (n - 1)) : NaN };
  });
}

/** Per-day cumulative and daily results (used for the chart, the novelty check and the peeking simulation). */
export function dailyResults(ds, alpha = 0.05, values = null) {
  if (!ds.day) return [];
  const y = values ?? ds.y;
  let maxDay = 0; for (const d of ds.day) if (d > maxDay) maxDay = d;
  const acc = Array.from({ length: maxDay + 1 }, () => [{ n: 0, s: 0, ss: 0 }, { n: 0, s: 0, ss: 0 }]);
  for (let i = 0; i < y.length; i++) { const g = acc[ds.day[i]][ds.variant[i]]; g.n++; g.s += y[i]; g.ss += y[i] * y[i]; }
  const toStats = ({ n, s, ss }) => { const mean = n ? s / n : NaN; return { n, mean, variance: n > 1 ? Math.max(0, (ss - n * mean * mean) / (n - 1)) : NaN }; };
  const cum = [{ n: 0, s: 0, ss: 0 }, { n: 0, s: 0, ss: 0 }];
  const out = [];
  for (let d = 0; d <= maxDay; d++) {
    for (let g = 0; g < 2; g++) { cum[g].n += acc[d][g].n; cum[g].s += acc[d][g].s; cum[g].ss += acc[d][g].ss; }
    const cc = toStats(cum[0]), ct = toStats(cum[1]);
    const dc = toStats(acc[d][0]), dt = toStats(acc[d][1]);
    const row = { day: d, users: acc[d][0].n + acc[d][1].n, cumUsers: cum[0].n + cum[1].n };
    if (cc.n > 1 && ct.n > 1) { const r = compareMeans(cc, ct, alpha); Object.assign(row, { cumDiff: r.diff, cumRel: r.rel, cumRelCi: r.relCi, cumP: r.p }); }
    if (dc.n > 1 && dt.n > 1) { const r = compareMeans(dc, dt, alpha); Object.assign(row, { dayDiff: r.diff, dayRel: r.rel }); }
    out.push(row);
  }
  return out;
}

/**
 * Novelty check: does the daily lift shrink as the test goes on? Fits a weighted least-squares line of
 * the daily difference (treatment - control) against log(1 + day), weights = 1 / variance of each day's
 * difference. A clearly negative slope (one-sided z > noveltyZ) with a larger early lift is flagged.
 * log(1 + day) is used because novelty usually wears off fast at first and then levels out.
 */
export function noveltyTest(ds, values, opts) {
  if (!ds.day) return { status: 'skip', detail: 'No date column, so the lift over time cannot be checked.' };
  let maxDay = 0; for (const d of ds.day) if (d > maxDay) maxDay = d;
  const days = maxDay + 1;
  if (days < opts.noveltyMinDays) return { status: 'skip', days, detail: `Only ${days} day(s) of data; need ${opts.noveltyMinDays}+ to check for a fading effect.` };
  const acc = Array.from({ length: days }, () => [{ n: 0, s: 0, ss: 0 }, { n: 0, s: 0, ss: 0 }]);
  for (let i = 0; i < values.length; i++) { const g = acc[ds.day[i]][ds.variant[i]]; g.n++; g.s += values[i]; g.ss += values[i] * values[i]; }
  const pts = [];
  for (let d = 0; d < days; d++) {
    const [c, t] = acc[d];
    if (c.n < 2 || t.n < 2) continue;
    const mc = c.s / c.n, mt = t.s / t.n;
    const v = Math.max(0, (c.ss - c.n * mc * mc) / (c.n - 1)) / c.n + Math.max(0, (t.ss - t.n * mt * mt) / (t.n - 1)) / t.n;
    if (v > 0) pts.push({ u: Math.log1p(d), diff: mt - mc, w: 1 / v });
  }
  if (pts.length < opts.noveltyMinDays) return { status: 'skip', days, detail: 'Too few days with users in both groups to check for a fading effect.' };
  let W = 0, Su = 0, Sy = 0;
  for (const p of pts) { W += p.w; Su += p.w * p.u; Sy += p.w * p.diff; }
  const mu = Su / W, my = Sy / W;
  let Suu = 0, Suy = 0;
  for (const p of pts) { Suu += p.w * (p.u - mu) ** 2; Suy += p.w * (p.u - mu) * (p.diff - my); }
  const slope = Suy / Suu, slopeSe = Math.sqrt(1 / Suu);
  const z = -slope / slopeSe;
  const cut = Math.floor(days / 2);
  const early = new Uint8Array(ds.day.length), late = new Uint8Array(ds.day.length);
  for (let i = 0; i < ds.day.length; i++) { if (ds.day[i] < cut) early[i] = 1; else late[i] = 1; }
  const [ec, et] = groupStats(values, ds.variant, early);
  const [lc, lt] = groupStats(values, ds.variant, late);
  const e = compareMeans(ec, et, opts.alpha), l = compareMeans(lc, lt, opts.alpha);
  const flagged = z > opts.noveltyZ && e.diff > l.diff && e.diff > 0;
  return {
    status: flagged ? 'warn' : 'pass', days, cut, z, p: 1 - normCdf(z), slope,
    early: { diff: e.diff, rel: e.rel, p: e.p }, late: { diff: l.diff, rel: l.rel, p: l.p },
  };
}

// ---------------------------------------------------------------- main analysis

const pct = (v, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : 'n/a');
const signedPct = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%` : 'n/a');
const fmtInt = (v) => Math.round(v).toLocaleString('en-US');

/**
 * Analyse an experiment. `ds` comes from buildDataset() (or the simulator).
 * opts.guardrailDirections: { name: 'increase_is_bad' | 'decrease_is_bad' } (default increase_is_bad).
 */
export function analyse(ds, options = {}) {
  const opts = { ...DEFAULTS, ...options };
  const [c, t] = groupStats(ds.y, ds.variant);
  if (c.n < 2 || t.n < 2) throw new Error('Each variant needs at least 2 users.');
  const checks = [];

  // 1. Sample ratio mismatch
  const srm = srmTest(c.n, t.n, opts.expectedSplit);
  srm.status = srm.p < opts.srmAlpha ? 'fail' : 'pass';
  checks.push({
    id: 'srm', label: 'Traffic split (sample ratio mismatch)', status: srm.status,
    detail: srm.status === 'fail'
      ? `Designed ${pct(opts.expectedSplit)} in ${ds.labels.treatment}, got ${pct(srm.observedShare, 2)} (p = ${srm.p.toExponential(1)}). Users went missing or were assigned unevenly, so the comparison is biased. Find the cause before reading any result.`
      : `${pct(srm.observedShare, 2)} of users in ${ds.labels.treatment} vs ${pct(opts.expectedSplit)} designed (p = ${srm.p.toFixed(3)}). The split looks healthy.`,
  });
  if (ds.duplicates) {
    checks.push({ id: 'dupes', label: 'Users seen in both variants', status: 'warn', detail: `${fmtInt(ds.duplicates)} user id(s) appear in both variants. Assignment may be leaking.` });
  }

  // 2. Primary metric: plain and CUPED
  const plain = compareMeans(c, t, opts.alpha);
  let cuped = null;
  if (opts.useCuped && ds.x) {
    const a = cupedAdjust(ds.y, ds.x);
    if (a) {
      const [ac, at] = groupStats(a.adj, ds.variant);
      const r = compareMeans(ac, at, opts.alpha);
      // relative lift is expressed against the unadjusted control mean
      const relSe = r.se / Math.abs(c.mean);
      const zc = normInv(1 - opts.alpha / 2);
      const rel = r.diff / c.mean;
      cuped = { ...r, rel, relCi: [rel - zc * relSe, rel + zc * relSe], theta: a.theta, corr: a.corr, varianceReduction: 1 - (r.se / plain.se) ** 2, adjusted: a.adj };
    }
  }
  const primary = cuped ?? plain;
  const used = cuped ? 'cuped' : 'plain';
  const sig = primary.p < opts.alpha;

  // 3. Power / planned sample ("too early" check)
  const plan = opts.plannedTotal
    ? { totalN: opts.plannedTotal, source: 'given' }
    : { ...powerCalc({ baselineMean: c.mean, baselineVar: c.variance, mde: opts.mde, alpha: opts.alpha, power: opts.power, isBinary: ds.isBinary, split: opts.expectedSplit }), source: 'computed' };
  const N = c.n + t.n;
  const progress = plan.totalN ? N / plan.totalN : NaN;
  const delta = c.mean * opts.mde;
  const powerNow = achievedPower(delta, primary.se, opts.alpha);
  const mdeNow = (normInv(1 - opts.alpha / 2) + normInv(opts.power)) * primary.se / Math.abs(c.mean);
  let days = null; if (ds.day) { let m = 0; for (const d of ds.day) if (d > m) m = d; days = m + 1; }
  const tooFewUsers = Number.isFinite(progress) && progress < 0.98;
  const tooShort = days !== null && days < opts.minDays;
  const early = tooFewUsers || tooShort;
  checks.push({
    id: 'sample', label: 'Enough data (no stopping early)', status: early ? 'warn' : 'pass',
    detail: early
      ? [tooFewUsers ? `${fmtInt(N)} of the ${fmtInt(plan.totalN)} planned users (${pct(progress, 0)}).` : '', tooShort ? `Ran ${days} day(s); run at least ${opts.minDays} so every weekday is included.` : '', 'Stopping as soon as the result looks significant inflates false positives, so wait for the planned sample.'].filter(Boolean).join(' ')
      : `${fmtInt(N)} users, ${pct(progress, 0)} of the ${fmtInt(plan.totalN)} planned${days ? `, over ${days} days` : ''}.`,
  });

  // 4. Novelty
  const novelty = noveltyTest(ds, cuped ? cuped.adjusted : ds.y, opts);
  checks.push({
    id: 'novelty', label: 'Effect stable over time (novelty)', status: novelty.status === 'skip' ? 'skip' : novelty.status,
    detail: novelty.status === 'skip' ? novelty.detail
      : novelty.status === 'warn'
        ? `Lift was ${signedPct(novelty.early.rel)} in the first ${novelty.cut} days but ${signedPct(novelty.late.rel)} afterwards (trend p = ${novelty.p.toFixed(4)}). People may be reacting to something new; the long-run effect is probably smaller.`
        : `First half ${signedPct(novelty.early.rel)}, second half ${signedPct(novelty.late.rel)}: no sign the effect is fading.`,
  });

  // 5. Guardrails
  const guardrails = ds.guardrails.map((g) => {
    const dir = opts.guardrailDirections?.[g.name] ?? 'increase_is_bad';
    const [gc, gt] = groupStats(g.values, ds.variant);
    const r = compareMeans(gc, gt, opts.alpha);
    const worse = dir === 'increase_is_bad' ? r.diff : -r.diff;
    const zW = r.se > 0 ? worse / r.se : 0;
    const pWorse = 1 - normCdf(zW);
    return { name: g.name, direction: dir, control: gc.mean, treatment: gt.mean, ...r, pWorse, status: pWorse < opts.guardrailAlpha ? 'fail' : 'pass' };
  });
  for (const g of guardrails) {
    checks.push({
      id: `guardrail:${g.name}`, label: `Guardrail: ${g.name}`, status: g.status,
      detail: `${g.status === 'fail' ? 'Got worse' : 'No significant harm'}: ${signedPct(g.rel)} (${g.direction === 'increase_is_bad' ? 'an increase is bad' : 'a decrease is bad'}, one-sided p = ${g.pWorse.toFixed(4)}).`,
    });
  }

  // 6. Verdict
  const verdict = makeVerdict({ ds, srm, guardrails, primary, sig, early, novelty, progress, tooShort, days, opts, mdeNow, plan });
  return {
    options: opts, labels: ds.labels, metricName: ds.metricName, isBinary: ds.isBinary,
    n: { control: c.n, treatment: t.n, total: N }, means: { control: c.mean, treatment: t.mean },
    srm, plain, cuped: cuped ? { ...cuped, adjusted: undefined } : null, used, primary: { ...primary, adjusted: undefined }, significant: sig,
    power: { plannedTotal: plan.totalN, planSource: plan.source, progress, powerAtMde: powerNow, mdeNow, days },
    novelty, guardrails, checks, verdict,
    daily: dailyResults(ds, opts.alpha),
  };
}

function makeVerdict({ ds, srm, guardrails, primary, sig, early, novelty, progress, tooShort, days, opts, mdeNow, plan }) {
  const B = ds.labels.treatment, A = ds.labels.control;
  const liftTxt = `${signedPct(primary.rel)} (95% CI ${signedPct(primary.relCi[0])} to ${signedPct(primary.relCi[1])})`;
  if (srm.status === 'fail') {
    return { code: 'invalid', title: 'Do not trust this result', text: `The traffic split is off (${pct(srm.observedShare, 2)} vs ${pct(srm.expectedShare)} designed), so the groups are not comparable. Fix the assignment or logging bug and rerun. The measured lift, ${liftTxt}, should not be used.` };
  }
  const harmed = guardrails.filter((g) => g.status === 'fail');
  if (harmed.length) {
    return { code: 'dont_ship', title: `Do not ship ${B}`, text: `${B} made ${harmed.map((g) => `${g.name} worse (${signedPct(g.rel)})`).join(' and ')}. Primary metric lift: ${liftTxt}.` };
  }
  if (sig && primary.diff < 0) {
    return { code: 'dont_ship', title: `Do not ship ${B}`, text: `${B} is worse than ${A} on ${ds.metricName}: ${liftTxt}.` };
  }
  if (early) {
    const why = Number.isFinite(progress) && progress < 0.98 ? `only ${pct(progress, 0)} of the planned ${Math.round(plan.totalN).toLocaleString('en-US')} users are in` : `it ran ${days} day(s), less than ${opts.minDays}`;
    return { code: 'keep_running', title: 'Keep the test running', text: `It is too early to call: ${why}. Current lift ${liftTxt}${sig ? ' looks significant, but early significance is often a false alarm' : ''}.` };
  }
  if (novelty.status === 'warn' && sig) {
    return { code: 'fading', title: 'Promising, but the effect is fading', text: `Overall lift ${liftTxt}, but it dropped from ${signedPct(novelty.early.rel)} early on to ${signedPct(novelty.late.rel)} in the second half. Extend the test (or look at new users only) before shipping.` };
  }
  if (sig) {
    return { code: 'ship', title: `Ship ${B}`, text: `${B} beat ${A} on ${ds.metricName}: ${liftTxt}. All trust checks passed.` };
  }
  return { code: 'inconclusive', title: 'No clear winner', text: `No significant difference: ${liftTxt}. With this many users the test could reliably detect a change of about ${pct(mdeNow)} or more, so any real effect is probably smaller than that.` };
}

export const VERDICT_CODES = ['invalid', 'dont_ship', 'keep_running', 'fading', 'ship', 'inconclusive'];
