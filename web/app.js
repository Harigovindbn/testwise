import { parseCSV, buildDataset, analyse, powerCalc } from '../src/engine.js';

const SAMPLES = {
  checkout: { file: 'data/sample_checkout.csv', name: 'One-page checkout (conversion)', mde: 10 },
  srm: { file: 'data/sample_widget_srm.csv', name: 'Recommendations widget (revenue per user)', mde: 15 },
  novelty: { file: 'data/sample_banner_novelty.csv', name: 'Home banner redesign (conversion)', mde: 10 },
};
const $ = (id) => document.getElementById(id);
const state = { ds: null, source: '', guardDirs: {} };

const pct = (v, d = 1) => (Number.isFinite(v) ? `${(v * 100).toFixed(d)}%` : 'n/a');
const sp = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : '−'}${Math.abs(v * 100).toFixed(d)}%` : 'n/a');
const num = (v, d = 2) => (Number.isFinite(v) ? v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d }) : 'n/a');
const int = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('en-US') : 'n/a');
const pval = (p) => (p < 0.0001 ? '< 0.0001' : p.toFixed(4));
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mean = (r, v) => (r.isBinary ? pct(v, 2) : num(v));

function loadText(text, source) {
  const warnings = $('warnings');
  warnings.innerHTML = '';
  try {
    state.ds = buildDataset(parseCSV(text));
    state.source = source;
    state.guardDirs = {};
    renderGuardDirs();
    run();
  } catch (e) {
    state.ds = null;
    $('verdict').className = 'verdict v-error';
    $('verdict').innerHTML = `<div><h2>Could not read this file</h2><p>${esc(e.message)}</p></div>`;
  }
}

async function loadSample(key) {
  const s = SAMPLES[key];
  document.querySelectorAll('[data-sample]').forEach((b) => b.classList.toggle('active', b.dataset.sample === key));
  $('mde').value = s.mde; $('planned').value = ''; $('split').value = 50;
  $('data-source').textContent = 'Loading sample…';
  const text = await (await fetch(s.file)).text();
  loadText(text, `Sample: ${s.name}`);
}

function renderGuardDirs() {
  const box = $('guard-dirs');
  if (!state.ds || !state.ds.guardrails.length) { box.innerHTML = ''; return; }
  box.innerHTML = '<span class="muted">Guardrails found:</span>' + state.ds.guardrails.map((g) => `
    <label>${esc(g.name)}
      <select data-guard="${esc(g.name)}">
        <option value="increase_is_bad">an increase is bad</option>
        <option value="decrease_is_bad">a decrease is bad</option>
      </select></label>`).join('');
  box.querySelectorAll('select').forEach((sel) => sel.addEventListener('change', () => { state.guardDirs[sel.dataset.guard] = sel.value; run(); }));
}

function options() {
  const planned = Number($('planned').value);
  return {
    mde: Math.max(0.005, Number($('mde').value) / 100 || 0.1),
    expectedSplit: Math.min(0.99, Math.max(0.01, Number($('split').value) / 100 || 0.5)),
    plannedTotal: planned > 0 ? planned : null,
    useCuped: $('cuped').checked,
    guardrailDirections: state.guardDirs,
  };
}

function run() {
  if (!state.ds) return;
  const ds = state.ds;
  let r;
  try { r = analyse(ds, options()); } catch (e) {
    $('verdict').className = 'verdict v-error';
    $('verdict').innerHTML = `<div><h2>Could not analyse this file</h2><p>${esc(e.message)}</p></div>`;
    return;
  }
  $('data-source').textContent = `${state.source} · ${int(r.n.total)} users · ${ds.labels.control} = control, ${ds.labels.treatment} = treatment`;
  $('warnings').innerHTML = ds.warnings.map((w) => `<li>${esc(w)}</li>`).join('');
  const badge = { ship: 'Ship', dont_ship: "Don't ship", invalid: 'Invalid', keep_running: 'Too early', fading: 'Caution', inconclusive: 'No winner' }[r.verdict.code];
  $('verdict').className = `verdict v-${r.verdict.code}`;
  $('verdict').innerHTML = `<span class="badge">${badge}</span><div><h2>${esc(r.verdict.title)}</h2><p>${esc(r.verdict.text)}</p></div>`;

  $('checks').innerHTML = r.checks.map((c) => `<li><span class="pill ${c.status}">${c.status}</span><div><strong>${esc(c.label)}</strong><span class="d">${esc(c.detail)}</span></div></li>`).join('');
  renderResult(r);
  renderChart(r);
  renderGuardrails(r);
  renderPower(r);
  const pk = $('p-base'); if (!pk.dataset.touched) { $('p-kind').value = r.isBinary ? 'binary' : 'mean'; pk.value = r.isBinary ? +(r.means.control * 100).toFixed(2) : +r.means.control.toFixed(2); if (!r.isBinary) $('p-sd').value = +Math.sqrt(r.plain.se ** 2 / (1 / r.n.control + 1 / r.n.treatment)).toFixed(2); plan(); }
}

function ciSvg(rows, VW = 600) {
  const lo = Math.min(0, ...rows.map((x) => x.ci[0])), hi = Math.max(0, ...rows.map((x) => x.ci[1]));
  const pad = (hi - lo) * 0.08 || 0.01;
  const X = (v) => 20 + ((v - (lo - pad)) / ((hi + pad) - (lo - pad))) * (VW - 40);
  const h = rows.length * 34 + 26;
  return `<svg viewBox="0 0 ${VW} ${h}" role="img" aria-label="95% intervals for the lift">
    <line x1="${X(0)}" x2="${X(0)}" y1="4" y2="${h - 18}" stroke="#868e96" stroke-dasharray="4 4"/>
    <text x="${X(0)}" y="${h - 4}" font-size="13" text-anchor="middle" fill="#5d6679">no change</text>
    ${rows.map((x, i) => { const y = 20 + i * 34; return `<line x1="${X(x.ci[0])}" x2="${X(x.ci[1])}" y1="${y}" y2="${y}" stroke="${x.color}" stroke-width="10" stroke-linecap="round" opacity="0.3"/>
      <circle cx="${X(x.mid)}" cy="${y}" r="7" fill="${x.color}"/>
      <text x="${X(x.ci[0])}" y="${y - 10}" font-size="13" fill="#1d2433">${x.label}</text>`; }).join('')}
  </svg>`;
}

function renderResult(r) {
  $('metric-name').textContent = `Metric: ${r.metricName}${r.isBinary ? ' (conversion rate)' : ' (average per user)'}`;
  const p = r.primary;
  const rows = [{ label: 'Plain', ci: r.plain.relCi, mid: r.plain.rel, color: '#868e96' }];
  if (r.cuped) rows.push({ label: 'CUPED', ci: r.cuped.relCi, mid: r.cuped.rel, color: '#3b5bdb' });
  const methodRow = (name, m) => `<tr><td>${name}</td><td class="num">${sp(m.rel)}</td><td class="num">${sp(m.relCi[0])} to ${sp(m.relCi[1])}</td><td class="num">${pval(m.p)}</td></tr>`;
  $('result').innerHTML = `
    <div class="big-lift">
      <div><div class="k">Lift (${r.used === 'cuped' ? 'CUPED' : 'plain'})</div><div class="v">${sp(p.rel)}</div></div>
      <div><div class="k">95% interval</div><div class="v">${sp(p.relCi[0])} … ${sp(p.relCi[1])}</div></div>
      <div><div class="k">p-value</div><div class="v">${pval(p.p)}</div></div>
    </div>
    <div class="ci-bar">${ciSvg(rows, Math.max(300, Math.min(600, $('result').clientWidth || 600)))}</div>
    <div class="table-wrap"><table>
      <thead><tr><th>Group</th><th class="num">Users</th><th class="num">${r.isBinary ? 'Rate' : 'Mean'}</th></tr></thead>
      <tbody>
        <tr><td>${esc(r.labels.control)} (control)</td><td class="num">${int(r.n.control)}</td><td class="num">${mean(r, r.means.control)}</td></tr>
        <tr><td>${esc(r.labels.treatment)} (treatment)</td><td class="num">${int(r.n.treatment)}</td><td class="num">${mean(r, r.means.treatment)}</td></tr>
      </tbody></table></div>
    <div class="table-wrap"><table style="margin-top:10px">
      <thead><tr><th>Method</th><th class="num">Lift</th><th class="num">95% interval</th><th class="num">p</th></tr></thead>
      <tbody>${methodRow('Plain (Welch z-test)', r.plain)}${r.cuped ? methodRow('CUPED', r.cuped) : ''}</tbody></table></div>
    <p class="note">${r.cuped ? `CUPED used the pre-period column (correlation ${r.cuped.corr.toFixed(2)}) and cut the variance by ${pct(r.cuped.varianceReduction)}, so the interval is ${pct(1 - Math.sqrt(1 - r.cuped.varianceReduction))} narrower.` : 'No pre-period column (or CUPED switched off), so the plain test is used.'}</p>`;
}

function renderChart(r) {
  const d = r.daily.filter((x) => Number.isFinite(x.cumRel));
  if (d.length < 2) { $('chart').innerHTML = '<p class="muted">Add a date column to see the lift over time.</p>'; $('chart-note').textContent = ''; return; }
  const W = Math.max(340, Math.min(1000, $('chart').clientWidth || 1000)), H = W < 600 ? 260 : 300, L = 48, R = 12, T = 14, B = 34;
  const vals = d.flatMap((x) => [x.cumRelCi[0], x.cumRelCi[1], x.dayRel].filter(Number.isFinite)).concat([0]);
  let lo = Math.min(...vals), hi = Math.max(...vals); const pad = (hi - lo) * 0.08 || 0.02; lo -= pad; hi += pad;
  const maxDay = d[d.length - 1].day;
  const X = (day) => L + (day / Math.max(1, maxDay)) * (W - L - R);
  const Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const band = d.map((x) => `${X(x.day)},${Y(x.cumRelCi[1])}`).join(' ') + ' ' + d.slice().reverse().map((x) => `${X(x.day)},${Y(x.cumRelCi[0])}`).join(' ');
  const line = d.map((x) => `${X(x.day)},${Y(x.cumRel)}`).join(' ');
  const ticks = []; const step = niceStep((hi - lo) / 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) ticks.push(v);
  const dayStep = W < 600 ? (maxDay > 14 ? 7 : 4) : maxDay > 20 ? 7 : maxDay > 9 ? 2 : 1;
  const xt = []; for (let k = 0; k <= maxDay; k += dayStep) xt.push(k);
  $('chart').innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Lift over time">
    ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#eef0f4"/><text x="${L - 8}" y="${Y(v) + 4}" font-size="12" text-anchor="end" fill="#5d6679">${(v * 100).toFixed(Math.abs(step) < 0.01 ? 1 : 0)}%</text>`).join('')}
    <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="#868e96" stroke-dasharray="4 4"/>
    <polygon points="${band}" fill="#3b5bdb" opacity="0.13"/>
    <polyline points="${line}" fill="none" stroke="#3b5bdb" stroke-width="2.5"/>
    ${r.daily.filter((x) => Number.isFinite(x.dayRel)).map((x) => `<circle cx="${X(x.day)}" cy="${Y(Math.max(lo, Math.min(hi, x.dayRel)))}" r="4" fill="#f08c00" opacity="0.8"/>`).join('')}
    ${xt.map((k) => `<text x="${X(k)}" y="${H - 10}" font-size="12" text-anchor="middle" fill="#5d6679">Day ${k + 1}</text>`).join('')}
  </svg>`;
  const firstSig = d.find((x) => x.cumP < 0.05);
  $('chart-note').textContent = firstSig
    ? `The cumulative result first looked "significant" on day ${firstSig.day + 1}. Stopping the first time that happens is called peeking; in TestWise's A/A simulations it raised false winners from about 5% to 21-25%.`
    : 'The cumulative result never crossed p < 0.05 during the test.';
}
function niceStep(raw) { const p = Math.pow(10, Math.floor(Math.log10(raw))); const m = raw / p; return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p; }

function renderGuardrails(r) {
  if (!r.guardrails.length) { $('guardrails').innerHTML = '<p class="muted">No guardrail columns. Add columns named <code>guardrail_&lt;name&gt;</code> (for example guardrail_page_load_ms) to check that B does not hurt them.</p>'; return; }
  $('guardrails').innerHTML = `<div class="table-wrap"><table>
    <thead><tr><th>Guardrail</th><th class="num">${esc(r.labels.control)}</th><th class="num">${esc(r.labels.treatment)}</th><th class="num">Change</th><th>Status</th></tr></thead>
    <tbody>${r.guardrails.map((g) => `<tr><td>${esc(g.name)}</td><td class="num">${num(g.control, g.control < 1 ? 4 : 1)}</td><td class="num">${num(g.treatment, g.treatment < 1 ? 4 : 1)}</td><td class="num">${sp(g.rel)}</td><td><span class="pill ${g.status}" style="padding:2px 8px">${g.status === 'fail' ? 'worse' : 'ok'}</span></td></tr>`).join('')}</tbody></table></div>
    <p class="note">A guardrail fails when it gets worse with one-sided p &lt; 0.025. Change the direction above if a decrease is the bad case (for example retention).</p>`;
}

function renderPower(r) {
  const pw = r.power;
  $('power').innerHTML = `<div class="kv">
    <div>Planned total users (${pw.planSource === 'given' ? 'entered' : `for ${pct(r.options.mde, 1)} lift, 80% power`})</div><div>${int(pw.plannedTotal)}</div>
    <div>Users so far</div><div>${int(r.n.total)} (${pct(pw.progress, 0)})</div>
    <div>Power to detect a ${pct(r.options.mde, 1)} lift now</div><div>${pct(pw.powerAtMde, 0)}</div>
    <div>Smallest lift this test can reliably detect</div><div>${pct(pw.mdeNow, 1)}</div>
    ${pw.days ? `<div>Days of data</div><div>${pw.days}</div>` : ''}
  </div>`;
}

function plan() {
  const kind = $('p-kind').value;
  const base = Number($('p-base').value), mde = Number($('p-mde').value) / 100, traffic = Number($('p-traffic').value);
  const res = kind === 'binary'
    ? powerCalc({ baselineMean: base / 100, mde, isBinary: true })
    : powerCalc({ baselineMean: base, baselineVar: Number($('p-sd').value) ** 2, mde });
  if (!res) { $('plan-out').textContent = 'Enter a positive baseline and lift.'; return; }
  const days = traffic > 0 ? Math.ceil(res.totalN / traffic) : NaN;
  $('plan-out').innerHTML = `You need about <strong>${int(res.totalN)} users</strong> (${int(res.controlN)} per group) for 80% power at 5% significance${Number.isFinite(days) ? `: <strong>${days} day${days === 1 ? '' : 's'}</strong> at ${int(traffic)} users a day${days < 7 ? ', but run at least 7 days to cover every weekday' : ''}` : ''}.`;
}

$('file').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  document.querySelectorAll('[data-sample]').forEach((b) => b.classList.remove('active'));
  loadText(await f.text(), `File: ${f.name}`);
});
document.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => loadSample(b.dataset.sample)));
['mde', 'split', 'planned', 'cuped'].forEach((id) => $(id).addEventListener('change', run));
['p-base', 'p-kind', 'p-sd', 'p-mde', 'p-traffic'].forEach((id) => $(id).addEventListener('input', () => { $('p-base').dataset.touched = '1'; plan(); }));
loadSample('checkout');
