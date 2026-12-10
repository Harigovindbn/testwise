// Builds the three demo experiments in data/ (one row per user). Seeded, so files rebuild byte for byte.
import { writeFileSync } from 'node:fs';
import { simulate, pilotStats } from '../src/simulate.js';
import { powerCalc } from '../src/engine.js';
import { makeRng } from '../src/stats.js';

const START = Date.UTC(2026, 10, 2); // Monday 2 Nov 2026
const iso = (d) => new Date(START + d * 86400000).toISOString().slice(0, 10);

function write(file, spec, mde, metricCol) {
  const pilot = pilotStats(spec, 20000);
  const plan = powerCalc({ baselineMean: pilot.mean, baselineVar: pilot.variance, mde, isBinary: spec.metric === 'binary', split: 0.5 });
  const { ds } = simulate({ ...spec, totalN: Math.round(plan.totalN * spec.fraction) });
  const rng = makeRng(spec.seed + 31);
  const lines = [`user_id,date,variant,${metricCol},pre_visits,guardrail_support_tickets,guardrail_page_load_ms`];
  for (let i = 0; i < ds.y.length; i++) {
    const load = Math.round(rng.lognormal(Math.log(1400), 0.35) * (ds.variant[i] ? 1 + (spec.loadHarm ?? 0) : 1));
    lines.push([`u${String(100000 + i)}`, iso(ds.day[i]), ds.variant[i] ? 'B' : 'A', ds.y[i], ds.x[i], ds.guardrails[0].values[i], load].join(','));
  }
  writeFileSync(new URL(`../data/${file}`, import.meta.url), lines.join('\n') + '\n');
  console.log(file, ds.y.length, 'users; planned', plan.totalN);
}

// 1. One-page checkout: a real, stable win.
write('sample_checkout.csv', { seed: 101, metric: 'binary', baseline: 0.062, lift: 0.12, shape: 0.6, days: 14, fraction: 1.04 }, 0.10, 'converted');
// 2. Recommendations widget (revenue per user): a logging bug loses some treatment users.
write('sample_widget_srm.csv', { seed: 202, metric: 'revenue', baseline: 0.11, orderSigma: 0.8, lift: 0.03, shape: 0.6, days: 14, fraction: 1.03, srmDrop: 0.06 }, 0.15, 'revenue');
// 3. Home banner redesign: an exciting first few days that wear off.
write('sample_banner_novelty.csv', { seed: 303, metric: 'binary', baseline: 0.09, lift: 0.0, shape: 0.6, days: 14, fraction: 1.05, novelty: { amp: 0.6, tau: 2.5 } }, 0.10, 'converted');
