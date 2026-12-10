# TestWise

**Upload A/B test results and TestWise checks whether the result can be trusted (traffic split, stopping early, novelty, guardrails) before it reports the lift, with confidence intervals, CUPED variance reduction, power and a plain-language verdict. Runs entirely in your browser.**

[![CI](https://github.com/Harigovindbn/testwise/actions/workflows/ci.yml/badge.svg)](https://github.com/Harigovindbn/testwise/actions/workflows/ci.yml)

**Live demo (nothing is uploaded; your file stays in the browser tab):** https://harigovindbn.github.io/testwise/

![TestWise: a "Ship B" verdict, the trust checks (traffic split, enough data, novelty, guardrails), the lift with plain and CUPED 95% intervals, and the lift over time](docs/screenshot.png)

## The problem

Most product ideas do not work, so the few "winners" an A/B test finds need to be real. Dashboards make it easy to declare a winner from noise: a lopsided traffic split, a test stopped the first day it looked good, or a shiny new design that people click only because it is new.

- Ron Kohavi and Stefan Thomke report that **at Google and Bing only about 10% to 20% of experiments generate positive results, and at Microsoft as a whole one-third prove effective, one-third are neutral and one-third are negative** [1].
- Microsoft's experimentation platform team found that **about 6% of A/B tests have a sample ratio mismatch**, a broken traffic split that makes the results untrustworthy, and cites LinkedIn research putting it at about 10% of their zoomed-in tests [2].
- Johari, Pekelis and Walsh show that p-values and confidence intervals become **"wholly unreliable"** when people continuously monitor a test and stop when it looks significant [3]. In TestWise's own simulations (below), checking an A/A test every day and stopping at the first p < 0.05 declared a false winner in 25% of tests instead of 5%.

Big companies have in-house platforms that run these checks automatically. A data scientist or analyst at a smaller team usually gets a CSV export and a spreadsheet. TestWise puts the trust checks first, in a tool anyone can open.

## What it does

1. **Reads one CSV row per user**: `variant` and `metric` (conversion 0/1 or a value such as revenue) are required; `date`, a pre-period column (`pre_*`), `user_id` and any number of `guardrail_*` columns are optional. Column names are matched flexibly and the control group is detected (A / control / baseline).
2. **Trust checks, before any result:**
   - **Sample ratio mismatch (SRM):** chi-square test of the observed split against the designed split (any split, not just 50/50). Alarm at p < 0.001, the industry convention.
   - **Enough data / no stopping early:** compares the users collected with the sample size needed for the smallest lift you care about (80% power, 5% significance), and requires at least 7 days so every weekday is covered.
   - **Novelty:** a weighted trend line of each day's lift against log(1 + day). A clearly shrinking lift (one-sided p < 0.01) is flagged as "fading".
   - **Guardrails:** each `guardrail_*` metric is tested one-sided for getting worse (p < 0.025); you choose whether an increase or a decrease is bad.
   - Users who appear in both variants are reported.
3. **Lift**: absolute and relative difference with 95% confidence intervals (unpooled Welch z-test; delta-method interval for the relative lift).
4. **CUPED**: when a pre-period column exists, the metric is adjusted with θ = cov(Y, X) / var(X), which removes noise that existed before the test and narrows the interval without biasing it.
5. **Power and sample size**: planned users, progress, power to detect your minimum lift right now, the smallest lift the test can reliably detect, and a planner for new tests.
6. **A plain-language verdict**: *Do not trust this result* (SRM) → *Do not ship* (guardrail harmed or significantly worse) → *Keep the test running* (too early) → *Promising, but fading* (novelty) → *Ship B* → *No clear winner*.
7. **A lift-over-time chart** showing the cumulative lift with its interval and each day's own lift, plus the day the result first "looked significant".

## How to use it

**In the browser:** open the [live demo](https://harigovindbn.github.io/testwise/). It loads a sample checkout test. Click the other two samples to see a broken traffic split and a fading novelty effect, or upload your own CSV. Set the smallest lift worth detecting and the designed split; enter the planned total users if you planned one.

**From the command line (Node 20+, nothing to install):**

```bash
git clone https://github.com/Harigovindbn/testwise && cd testwise
npm test                                   # 19 tests
node scripts/evaluate.mjs dev              # 1,000 simulated experiments, about 10 s
python -m http.server 8000                 # then open http://localhost:8000
```

The engine is a plain ES module, so the page, the tests and the evaluation all run the same code:

```js
import { parseCSV, buildDataset, analyse } from './src/engine.js';
const ds = buildDataset(parseCSV(csvText));
const r = analyse(ds, { mde: 0.10, expectedSplit: 0.5 });
console.log(r.verdict.title, r.primary.rel, r.primary.relCi);
```

## How accurate is it?

The only way to know whether an A/B tool tells the truth is to feed it experiments where the truth is known. `src/simulate.js` generates experiments user by user: each user has a hidden engagement level (Gamma distributed), places Poisson-distributed orders, and converts if they order at least once (or spends the sum of log-normal order values). The pre-period column is visits before the test, driven by the same engagement. Because of this design, the **true effect of every experiment is known exactly** (closed form), so we can check whether each confidence interval contains it.

Each experiment is planned like a real one: the sample size comes from a power calculation on a separate pilot sample, for a minimum lift of 5-25%.

- **Dev set**: 1,000 experiments (20.8 million simulated users), seed 20261210, 50/50 splits, 14 days, no weekday patterns. Mix: 250 A/A (no effect), 250 with the true lift equal to the planned minimum lift, 150 with a random lift between −1× and +2× of it, and 100 / 100 / 75 / 75 with a planted SRM, novelty effect, guardrail harm or early stop. I developed and tuned against this set; for example it showed that the first novelty test (first half vs second half) caught only 12% of planted novelty, so I replaced it with the weighted trend test (34%).
- **Held-out set**: 1,000 experiments (62.0 million users), written **after** the engine was frozen (SHA-256 hashes in [`eval/FROZEN.json`](eval/FROZEN.json), checked by a test). It is deliberately different and harder: weekday traffic and weekday effects on the metric, unequal designed splits (50/50, 80/20, 90/10), 10, 14 or 21-day tests, more unequal users and heavier-tailed order values, lower baselines, smaller SRM bugs, slower-fading novelty and smaller guardrail harm. **It was run once**; the result is in [`eval/holdout_first_run.json`](eval/holdout_first_run.json) and nothing was changed afterwards.

**Statistics** (targets in brackets)

| Check | Dev | **Held-out (first run)** |
| --- | ---: | ---: |
| False-positive rate on A/A tests, plain test [5%] | 6.0% (of 250) | **5.2%** (of 250) |
| False-positive rate on A/A tests, CUPED [5%] | 11.1% (of 144) | **4.2%** (of 119) |
| 95% confidence interval contains the true effect, plain [95%] | 94.9% (of 650) | **94.6%** (of 650) |
| 95% confidence interval contains the true effect, CUPED [95%] | 94.0% (of 386) | **95.0%** (of 320) |
| Power when the true lift equals the planned minimum lift [80%] | 84.0% | **78.0%** |
| Same, using CUPED where a pre-period column exists | 86.8% | **81.6%** |
| CUPED: average variance removed / interval width vs plain | 11.1% / 94.3% | **11.4% / 94.1%** |

The dev CUPED A/A figure (16 false positives out of 144) looked high, so I ran 800 extra A/A experiments as a check ([`eval/dev_aa_calibration.json`](eval/dev_aa_calibration.json)): **5.1% plain, 4.7% CUPED**. The 11.1% was sampling noise on a small subset, and the held-out set agrees (4.2%).

**Trust checks**

| Check | Dev | **Held-out (first run)** |
| --- | ---: | ---: |
| SRM caught (planted logging bug) | 13% (of 100) | **27%** (of 100) |
| SRM false alarms on experiments without one | 0.0% | **0.2%** (2 of 900) |
| Novelty caught | 34% (of 100) | **42%** (of 100) |
| Novelty false alarms on clean experiments | 0.15% | **1.2%** |
| Guardrail harm caught | 69% (of 75) | **84%** (of 75) |
| Guardrail false alarms | 2.5% | **3.0%** |
| Tests stopped early that were flagged "keep running" | 100% (of 75) | **100%** (of 75) |
| A/A tests: false winners if you peek daily and stop at p < 0.05 | 25.2% | **24.8%** |
| A/A tests: false "Ship B" verdicts from TestWise | 4.8% | **2.0%** |

**Verdicts**

| | Dev | **Held-out** |
| --- | ---: | ---: |
| Verdict matched the planted truth | 72.0% | **74.1%** |
| Real wins (true lift > 0, clean) called "Ship B" | 280 of 357 (78%) | **263 of 347 (76%)** |
| Real losses (true lift < 0) called "Ship B" | 0 of 43 | **0 of 53** |
| Harmful "Ship B" (no real win, or SRM / guardrail planted) | 90 of 1,000 | **62 of 1,000** |

**Known misses (honest list, from [`eval/holdout_analysis.json`](eval/holdout_analysis.json))**

- **Small SRMs get through.** Of the 62 harmful ship verdicts on the held-out set, 43 were experiments with a planted logging bug that the SRM test did not catch. Detection depends on how far the split moves: 0% when it moved less than 0.25 percentage points (28 experiments), 17% for 0.25-0.5, 50% for 0.5-1, and 100% for 1 point or more (5). A tiny SRM can still bias the result; at p < 0.001 the test is built to avoid false alarms, not to catch every bug. Watch the split in your logging pipeline as well.
- **Novelty is caught less than half the time** (42%), and less when it fades slowly (36% when the novelty half-life was 4-5 days, 47% at 2-3 days). 8 experiments with no long-run effect were called "Ship B" because their early excitement was not detected.
- **Weekday effects cause more novelty false alarms**: 1.2% on held-out vs 0.15% on dev, highest for 21-day tests (1.5%).
- **Heavy-tailed revenue is harder.** Power for revenue experiments was 75% against the 80% plan (binary: 86%), and interval coverage for revenue was 93.3% (binary 95.4%): a few big spenders make the normal approximation less accurate.
- **Small guardrail harm is missed**: 60% detection when the support-contact rate rose 10-15%, 88-92% above that. 6 of these experiments were called "Ship B".
- Planted SRM, novelty and guardrail scenarios were generated with lifts up to 1.5× the minimum lift, so some "ship" calls in those groups would have been right about the primary metric; they are still counted as misses because the trust problem was not reported.

Reproduce every number:

```bash
node scripts/make_sample.mjs              # rebuilds the demo CSVs byte for byte
node scripts/evaluate.mjs dev             # rewrites eval/dev_results.json (identical)
node scripts/calibration_aa.mjs           # the 800 extra A/A experiments
node scripts/evaluate.mjs holdout         # prints the held-out result (does not overwrite the first run)
node scripts/analyse_holdout.mjs          # the breakdown behind "known misses"
npm test                                  # includes tests that stored results reproduce exactly
```

## Limitations

- **Simulated data only.** The simulator is realistic in shape (unequal users, heavy-tailed spend, weekday cycles) but real data has bots, outliers, tracking gaps and users who change behaviour over months. Treat the scores as evidence the statistics behave correctly, not as a guarantee on your data.
- **Two variants only**, one primary metric at a time, users as the unit of analysis. No A/B/n, no ratio metrics such as revenue per session (these need the delta method on the ratio), no clustered or switchback designs.
- **Fixed-horizon test.** TestWise protects against peeking by refusing to call a winner before the planned sample. It does not implement sequential or always-valid tests, which would allow safe early stopping.
- **Large-sample normal approximation.** Intervals assume at least a few hundred users per group; very small tests or extremely skewed metrics need bootstrap or exact methods.
- **No multiple-testing correction** across guardrails or segments. With many guardrails, expect about 2.5% false alarms each.
- The novelty check needs a date column and at least 6 days, and it looks at calendar days, not days since each user's first exposure.
- The browser reads the whole CSV into memory; files of a few hundred thousand rows are fine, tens of millions are not.

## Project layout

```
index.html              the app (GitHub Pages serves it from the repo root)
web/app.js              page logic: file reading, verdict, checks, tables, SVG charts, planner
web/styles.css
src/
  stats.js              normal CDF / inverse, Welch z-test with delta-method relative CI, seeded RNG
  engine.js             CSV parsing, column matching, SRM, power, CUPED, novelty, guardrails, verdict
  simulate.js           experiment simulator with exact (closed-form) true effects
scripts/
  configs.mjs           dev scenario configuration
  eval_lib.mjs          scenario builder, per-experiment scoring, summary metrics
  make_dev_scenarios.mjs, evaluate.mjs, calibration_aa.mjs
  freeze.mjs            SHA-256 of the engine, simulator, evaluation code and dev scenarios
  holdout_config.mjs    held-out configuration (written after freezing)
  make_holdout.mjs, run_holdout_once.mjs, analyse_holdout.mjs
  make_sample.mjs       the three demo CSVs
  screenshot.mjs        desktop and mobile layout check (Playwright)
data/                   demo experiments (synthetic, one row per user)
eval/                   scenarios, FROZEN.json, dev results, A/A calibration, held-out first run and analysis
tests/                  node --test suites
```

## How this was built

I designed and directed this project and built it with Claude (Anthropic's AI assistant) as a coding partner. Every number above comes from the code and data in this repository and can be reproduced with the tests.

Harigovind B Nair · [LinkedIn](https://www.linkedin.com/in/harigovind-balan-nair-7b99b0373)

## Sources

1. Ron Kohavi and Stefan Thomke, "The Surprising Power of Online Experiments", *Harvard Business Review*, September-October 2017: https://exp-platform.com/hbr-the-surprising-power-of-online-experiments/ (full text: https://web-docs.stern.nyu.edu/executive/The%20Surprising%20Power%20of%20Online%20Experiments.pdf)
2. Aleksander Fabijan et al., Microsoft Experimentation Platform, "Diagnosing Sample Ratio Mismatch in A/B Testing", Microsoft Research blog, September 2020: https://www.microsoft.com/en-us/research/articles/diagnosing-sample-ratio-mismatch-in-a-b-testing/
3. Ramesh Johari, Leo Pekelis and David J. Walsh, "Always Valid Inference: Bringing Sequential Analysis to A/B Testing", arXiv:1512.04922 (2015, revised 2019): https://arxiv.org/abs/1512.04922

## Licence

MIT, see [LICENSE](LICENSE).
