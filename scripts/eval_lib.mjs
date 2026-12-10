// Shared evaluation code: build scenario lists and score the engine on them.
import { makeRng } from '../src/stats.js';
import { simulate, pilotStats } from '../src/simulate.js';
import { analyse, powerCalc } from '../src/engine.js';

const pick = (rng, arr) => arr[Math.floor(rng.uniform() * arr.length)];
const unif = (rng, lo, hi) => lo + (hi - lo) * rng.uniform();

/**
 * Build a list of scenarios from a config. Every scenario stores its full simulator spec,
 * the analysis options a real analyst would use, and the ground-truth label.
 */
export function buildScenarios(cfg) {
  const rng = makeRng(cfg.seed);
  const out = [];
  let id = 0;
  for (const [kind, count] of Object.entries(cfg.mix)) {
    for (let k = 0; k < count; k++) {
      for (let attempt = 0; ; attempt++) {
        const metric = rng.uniform() < 0.5 ? 'binary' : 'revenue';
        const spec = {
          seed: Math.floor(rng.uniform() * 2 ** 31),
          metric,
          baseline: metric === 'binary' ? unif(rng, ...cfg.binaryBaseline) : unif(rng, ...cfg.ordersPerUser),
          orderSigma: unif(rng, ...cfg.orderSigma),
          shape: unif(rng, ...cfg.shape),
          split: pick(rng, cfg.splits),
          days: pick(rng, cfg.days),
          hasPre: rng.uniform() < cfg.preShare,
          weeklyTraffic: cfg.weeklyTraffic, weekdayEffect: cfg.weekdayEffect,
          startWeekday: Math.floor(rng.uniform() * 7),
        };
        const mde = Math.round(unif(rng, ...cfg.mde) * 1000) / 1000;
        const pilot = pilotStats(spec, 10000);
        const plan = powerCalc({ baselineMean: pilot.mean, baselineVar: pilot.variance, mde, isBinary: metric === 'binary', split: spec.split });
        if (!plan || plan.totalN > cfg.maxN || plan.totalN < 2000) { if (attempt < 50) continue; }
        let lift = 0, fraction = unif(rng, 1.0, 1.08);
        if (kind === 'aa') lift = 0;
        else if (kind === 'at_mde') lift = mde;
        else if (kind === 'random') lift = Math.round(unif(rng, -1, 2) * mde * 1000) / 1000;
        else if (kind === 'srm') { lift = Math.round(unif(rng, 0, 1.5) * mde * 1000) / 1000; spec.srmDrop = unif(rng, ...cfg.srmDrop); }
        else if (kind === 'novelty') { lift = rng.uniform() < 0.5 ? 0 : Math.round(0.5 * mde * 1000) / 1000; spec.novelty = { amp: unif(rng, ...cfg.noveltyAmp) * mde, tau: unif(rng, ...cfg.noveltyTau) }; }
        else if (kind === 'guardrail') { lift = Math.round(unif(rng, 0, 1.5) * mde * 1000) / 1000; spec.guardrailHarm = unif(rng, ...cfg.guardrailHarm); }
        else if (kind === 'early') { lift = Math.round(unif(rng, 0, 1.5) * mde * 1000) / 1000; fraction = unif(rng, ...cfg.earlyFraction); }
        spec.lift = lift;
        spec.totalN = Math.round(plan.totalN * fraction);
        out.push({ id: `${cfg.name}-${String(id++).padStart(4, '0')}`, kind, spec, options: { mde, plannedTotal: plan.totalN, expectedSplit: spec.split } });
        break;
      }
    }
  }
  return out;
}

/** What a correct tool should say for each planted situation. */
export function expectedVerdicts(sc) {
  switch (sc.kind) {
    case 'srm': return ['invalid'];
    case 'guardrail': return ['dont_ship'];
    case 'early': return ['keep_running'];
    case 'novelty': return ['fading', 'inconclusive'];
    default:
      if (sc.spec.lift > 0) return ['ship'];
      if (sc.spec.lift < 0) return ['dont_ship'];
      return ['inconclusive'];
  }
}

/** Run one scenario and return a compact record of everything needed for scoring. */
export function runScenario(sc) {
  const { ds, truth } = simulate(sc.spec);
  const r = analyse(ds, sc.options);
  const cover = (ci) => ci[0] <= truth.abs && truth.abs <= ci[1];
  const rec = {
    id: sc.id, kind: sc.kind, metric: sc.spec.metric, n: r.n.total, lift: sc.spec.lift,
    trueAbs: +truth.abs.toPrecision(6),
    plainSig: r.plain.p < 0.05, plainCover: cover(r.plain.ci), plainWidth: +(r.plain.ci[1] - r.plain.ci[0]).toPrecision(5),
    cupedSig: r.cuped ? r.cuped.p < 0.05 : null, cupedCover: r.cuped ? cover(r.cuped.ci) : null,
    cupedWidth: r.cuped ? +(r.cuped.ci[1] - r.cuped.ci[0]).toPrecision(5) : null,
    varRed: r.cuped ? +r.cuped.varianceReduction.toFixed(4) : null,
    primarySig: r.significant, primaryDiff: +r.primary.diff.toPrecision(5),
    srm: r.srm.status === 'fail', srmGapPts: +(Math.abs(r.srm.observedShare - r.srm.expectedShare) * 100).toFixed(3), novelty: r.novelty.status === 'warn',
    guardrail: r.guardrails.some((g) => g.status === 'fail'), early: r.checks.find((c) => c.id === 'sample').status === 'warn',
    verdict: r.verdict.code,
  };
  // Peeking: an analyst who looks every day and stops at the first p < 0.05 (plain test).
  if (sc.kind === 'aa') rec.peekSig = r.daily.some((d) => d.cumP !== undefined && d.cumP < 0.05);
  rec.expected = expectedVerdicts(sc);
  rec.correct = rec.expected.includes(rec.verdict);
  return rec;
}

const rate = (arr) => (arr.length ? arr.filter(Boolean).length / arr.length : null);
const r4 = (v) => (v === null ? null : Math.round(v * 10000) / 10000);
const mean = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null);

/** Aggregate records into the headline metrics reported in the README. */
export function summarise(records) {
  const by = (k) => records.filter((r) => r.kind === k);
  const clean = records.filter((r) => ['aa', 'at_mde', 'random'].includes(r.kind));
  const aa = by('aa'), atMde = by('at_mde');
  const withCuped = clean.filter((r) => r.cupedCover !== null);
  const notSrm = records.filter((r) => r.kind !== 'srm');
  const notGuard = records.filter((r) => r.kind !== 'guardrail');
  const verdictTable = {};
  for (const r of records) {
    verdictTable[r.kind] ??= { total: 0 };
    verdictTable[r.kind].total++;
    verdictTable[r.kind][r.verdict] = (verdictTable[r.kind][r.verdict] ?? 0) + 1;
  }
  const badShip = records.filter((r) => r.verdict === 'ship' && (r.lift <= 0 || ['srm', 'guardrail'].includes(r.kind)));
  return {
    experiments: records.length,
    users_simulated: records.reduce((a, r) => a + r.n, 0),
    false_positive_rate_aa: { plain: r4(rate(aa.map((r) => r.plainSig))), cuped: r4(rate(aa.filter((r) => r.cupedSig !== null).map((r) => r.cupedSig))), n: aa.length },
    ci_coverage_95: { plain: r4(rate(clean.map((r) => r.plainCover))), cuped: r4(rate(withCuped.map((r) => r.cupedCover))), n_plain: clean.length, n_cuped: withCuped.length },
    power_at_mde: { planned: 0.8, plain: r4(rate(atMde.map((r) => r.plainSig && r.primaryDiff > 0))), with_cuped_where_available: r4(rate(atMde.map((r) => r.primarySig && r.primaryDiff > 0))), n: atMde.length },
    cuped: { mean_variance_reduction: r4(mean(withCuped.map((r) => r.varRed))), mean_ci_width_ratio: r4(mean(withCuped.map((r) => r.cupedWidth / r.plainWidth))), n: withCuped.length },
    srm: {
      detection: r4(rate(by('srm').map((r) => r.srm))), false_alarm: r4(rate(notSrm.map((r) => r.srm))), n_planted: by('srm').length,
      detection_gap_under_0_5pt: r4(rate(by('srm').filter((r) => r.srmGapPts < 0.5).map((r) => r.srm))), n_gap_under_0_5pt: by('srm').filter((r) => r.srmGapPts < 0.5).length,
      detection_gap_0_5_to_1pt: r4(rate(by('srm').filter((r) => r.srmGapPts >= 0.5 && r.srmGapPts < 1).map((r) => r.srm))), n_gap_0_5_to_1pt: by('srm').filter((r) => r.srmGapPts >= 0.5 && r.srmGapPts < 1).length,
      detection_gap_1pt_plus: r4(rate(by('srm').filter((r) => r.srmGapPts >= 1).map((r) => r.srm))), n_gap_1pt_plus: by('srm').filter((r) => r.srmGapPts >= 1).length,
    },
    novelty: { detection: r4(rate(by('novelty').map((r) => r.novelty))), false_alarm_clean: r4(rate(clean.map((r) => r.novelty))), n_planted: by('novelty').length },
    guardrail: { detection: r4(rate(by('guardrail').map((r) => r.guardrail))), false_alarm: r4(rate(notGuard.map((r) => r.guardrail))), n_planted: by('guardrail').length },
    early_stop: { flagged: r4(rate(by('early').map((r) => r.early))), n_planted: by('early').length },
    peeking_aa: { daily_peeking_false_positive_rate: r4(rate(aa.map((r) => r.peekSig))), testwise_false_ship_rate: r4(rate(aa.map((r) => r.verdict === 'ship'))), n: aa.length },
    verdict: { correct: r4(rate(records.map((r) => r.correct))), harmful_ship_rate: r4(badShip.length / records.length), harmful_ships: badShip.length, by_kind: verdictTable },
  };
}
