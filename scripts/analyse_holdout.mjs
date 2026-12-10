// Breaks the stored held-out first run down by scenario properties (does not rerun the engine).
import { readFileSync, writeFileSync } from 'node:fs';
const run = JSON.parse(readFileSync(new URL('../eval/holdout_first_run.json', import.meta.url), 'utf8'));
const sc = Object.fromEntries(JSON.parse(readFileSync(new URL('../eval/holdout_scenarios.json', import.meta.url), 'utf8')).map((s) => [s.id, s]));
const recs = run.records.map((r) => ({ ...r, s: sc[r.id] }));
const rate = (a, f) => (a.length ? +(a.filter(f).length / a.length).toFixed(4) : null);
const band = (arr, key, edges, f) => edges.slice(0, -1).map((lo, i) => { const hi = edges[i + 1]; const g = arr.filter((r) => key(r) >= lo && key(r) < hi); return { range: `${lo}-${hi}`, n: g.length, rate: rate(g, f) }; });
const harmful = recs.filter((r) => r.verdict === 'ship' && (r.lift <= 0 || ['srm', 'guardrail'].includes(r.kind)));
const by = (k) => recs.filter((r) => r.kind === k);
const clean = recs.filter((r) => ['aa', 'at_mde', 'random'].includes(r.kind));
const out = {
  harmful_ships_by_kind: harmful.reduce((m, r) => ({ ...m, [r.kind]: (m[r.kind] ?? 0) + 1 }), {}),
  srm_detection_by_gap_pts: band(by('srm'), (r) => r.srmGapPts, [0, 0.25, 0.5, 1, 5], (r) => r.srm),
  novelty_detection_by_tau_days: band(by('novelty'), (r) => r.s.spec.novelty.tau, [2, 3, 4, 5.01], (r) => r.novelty),
  novelty_false_alarm_clean_by_days: [10, 14, 21].map((d) => { const g = clean.filter((r) => r.s.spec.days === d); return { days: d, n: g.length, rate: rate(g, (r) => r.novelty) }; }),
  guardrail_detection_by_harm: band(by('guardrail'), (r) => r.s.spec.guardrailHarm, [0.1, 0.15, 0.2, 0.3001], (r) => r.guardrail),
  power_at_mde_by_metric: ['binary', 'revenue'].map((m) => { const g = by('at_mde').filter((r) => r.metric === m); return { metric: m, n: g.length, detected: rate(g, (r) => r.primarySig && r.primaryDiff > 0) }; }),
  coverage_by_metric: ['binary', 'revenue'].map((m) => { const g = clean.filter((r) => r.metric === m); return { metric: m, n: g.length, plain: rate(g, (r) => r.plainCover) }; }),
  coverage_by_split: [0.5, 0.2, 0.1].map((s) => { const g = clean.filter((r) => r.s.spec.split === s); return { split: s, n: g.length, plain: rate(g, (r) => r.plainCover) }; }),
  srm_false_alarms: recs.filter((r) => r.kind !== 'srm' && r.srm).map((r) => ({ id: r.id, kind: r.kind, split: r.s.spec.split, gap_pts: r.srmGapPts })),
};
writeFileSync(new URL('../eval/holdout_analysis.json', import.meta.url), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out, null, 1));
