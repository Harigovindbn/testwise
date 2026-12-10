// Seeded experiment simulator with known true effects.
//
// Each user has a latent engagement g ~ Gamma(a, 1/a) (mean 1). In the test window they place
// Poisson(lambda * g) orders. Binary metric: converted = at least one order. Revenue metric: the sum
// of the order values (log-normal). The pre-period covariate (visits before the test) uses the same
// g, which is what makes CUPED work. Because g is Gamma, expected conversion has a closed form, so true effects are exact.

import { makeRng } from './stats.js';

/** P(at least one order) when orders ~ Poisson(lambda * g), g ~ Gamma(a, 1/a). */
export const convProb = (lambda, a) => 1 - Math.pow(1 + lambda / a, -a);
/** Inverse of convProb: the lambda that gives conversion probability p. */
export const lambdaForProb = (p, a) => a * (Math.pow(1 - p, -1 / a) - 1);

export const SIM_DEFAULTS = Object.freeze({
  metric: 'binary',      // 'binary' | 'revenue'
  baseline: 0.08,        // binary: control conversion rate; revenue: orders per user (lambda)
  orderMu: 4.6,          // revenue: log-normal order value parameters (exp(4.6) ~ AED 100)
  orderSigma: 0.8,
  shape: 1.0,            // Gamma shape a of engagement (smaller = more unequal users)
  lift: 0,               // true long-run relative lift on the metric mean
  totalN: 20000,
  split: 0.5,            // share of users assigned to treatment
  days: 14,
  hasPre: true,
  preVisits: 6,          // expected visits per user in the pre-period (CUPED covariate)
  novelty: null,         // { amp, tau }: extra relative lift amp * exp(-day / tau)
  srmDrop: 0,            // fraction of non-converting treatment users lost from the logs
  guardrailBase: 0.03,   // share of users who contact support (binary guardrail, an increase is bad)
  guardrailHarm: 0,      // relative increase of the support-contact rate in treatment
  weeklyTraffic: 0,      // amplitude of the weekday traffic pattern (0 = flat)
  weekdayEffect: 0,      // amplitude of the weekday effect on the metric (both groups)
  startWeekday: 0,
});

function dayWeights(days, amp, start) {
  const w = Array.from({ length: days }, (_, d) => 1 + amp * Math.cos(2 * Math.PI * (d + start) / 7));
  const s = w.reduce((x, y) => x + y, 0);
  return w.map((v) => v / s);
}

/** Expected metric value for one user-day context (closed form). */
function expected(spec, lambda) {
  if (spec.metric === 'binary') return convProb(lambda, spec.shape);
  return lambda * Math.exp(spec.orderMu + spec.orderSigma ** 2 / 2);
}

/** Control and treatment order rates on a given day. */
function rates(spec, day) {
  const weekday = 1 + spec.weekdayEffect * Math.sin(2 * Math.PI * (day + spec.startWeekday) / 7);
  const nov = spec.novelty ? spec.novelty.amp * Math.exp(-day / spec.novelty.tau) : 0;
  const L = spec.lift + nov;
  if (spec.metric === 'binary') {
    const pc = Math.min(0.95, spec.baseline * weekday);
    const lc = lambdaForProb(pc, spec.shape);
    const lt = lambdaForProb(Math.min(0.99, pc * (1 + L)), spec.shape);
    return { lc, lt };
  }
  const lc = spec.baseline * weekday;
  return { lc, lt: lc * (1 + L) };
}

/** Exact expected control/treatment means over the traffic mix (includes any novelty). */
export function trueEffect(specIn) {
  const spec = { ...SIM_DEFAULTS, ...specIn };
  const w = dayWeights(spec.days, spec.weeklyTraffic, spec.startWeekday);
  let mc = 0, mt = 0;
  for (let d = 0; d < spec.days; d++) {
    const { lc, lt } = rates(spec, d);
    mc += w[d] * expected(spec, lc); mt += w[d] * expected(spec, lt);
  }
  return { control: mc, treatment: mt, abs: mt - mc, rel: mt / mc - 1, longRunRel: spec.lift };
}

/** Generate one experiment as engine-ready column arrays, plus the ground truth. */
export function simulate(specIn) {
  const spec = { ...SIM_DEFAULTS, ...specIn };
  const rng = makeRng(spec.seed ?? 1);
  const w = dayWeights(spec.days, spec.weeklyTraffic, spec.startWeekday);
  const cum = []; let acc = 0; for (const v of w) { acc += v; cum.push(acc); }
  const dayRates = Array.from({ length: spec.days }, (_, d) => rates(spec, d));
  const ticketT = Math.min(0.99, spec.guardrailBase * (1 + spec.guardrailHarm));

  const variant = [], y = [], x = [], day = [], ticket = [];
  const orderValue = () => rng.lognormal(spec.orderMu, spec.orderSigma);
  for (let i = 0; i < spec.totalN; i++) {
    const u = rng.uniform();
    let d = 0; while (d < spec.days - 1 && u > cum[d]) d++;
    const treat = rng.uniform() < spec.split ? 1 : 0;
    const g = rng.gamma(spec.shape) / spec.shape;
    const lam = treat ? dayRates[d].lt : dayRates[d].lc;
    const orders = rng.poisson(lam * g);
    let value;
    if (spec.metric === 'binary') value = orders > 0 ? 1 : 0;
    else { value = 0; for (let k = 0; k < orders; k++) value += orderValue(); value = Math.round(value * 100) / 100; }
    // Sample ratio mismatch: some treatment users who did not convert are never logged.
    if (treat && spec.srmDrop > 0 && value === 0 && rng.uniform() < spec.srmDrop) continue;
    // Pre-period: number of visits in the weeks before the test (same engagement g).
    const pre = spec.hasPre ? rng.poisson(spec.preVisits * g) : 0;
    variant.push(treat); y.push(value); x.push(pre); day.push(d);
    ticket.push(rng.uniform() < (treat ? ticketT : spec.guardrailBase) ? 1 : 0);
  }
  const ds = {
    variant: Uint8Array.from(variant), y: Float64Array.from(y), x: spec.hasPre ? Float64Array.from(x) : null,
    day: Int32Array.from(day), guardrails: [{ name: 'support_tickets', values: Float64Array.from(ticket) }],
    isBinary: spec.metric === 'binary', labels: { control: 'A', treatment: 'B' },
    metricName: spec.metric === 'binary' ? 'converted' : 'revenue', duplicates: 0, warnings: [],
  };
  return { ds, truth: trueEffect(spec), spec };
}

/** Estimate baseline mean and variance from a pre-test sample of control users (for planning). */
export function pilotStats(specIn, n = 20000) {
  const { ds } = simulate({ ...specIn, seed: (specIn.seed ?? 1) + 7919, lift: 0, novelty: null, srmDrop: 0, guardrailHarm: 0, split: 0, totalN: n });
  let s = 0, ss = 0; for (const v of ds.y) { s += v; ss += v * v; }
  const mean = s / ds.y.length;
  return { mean, variance: (ss - ds.y.length * mean * mean) / (ds.y.length - 1) };
}
