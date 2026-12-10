// Small, dependency-free statistics helpers used by the engine, the tests and the simulations.

/** Standard normal cumulative distribution function (Abramowitz-Stegun 7.1.26 via erf, |error| < 1.5e-7). */
export function normCdf(z) {
  if (!Number.isFinite(z)) return z > 0 ? 1 : 0;
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + y) : 0.5 * (1 - y);
}

/** Inverse of the standard normal CDF (Acklam's algorithm, relative error < 1.2e-9). */
export function normInv(p) {
  if (p <= 0) return -Infinity;
  if (p >= 1) return Infinity;
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const lo = 0.02425, hi = 1 - lo;
  let q, r;
  if (p < lo) {
    q = Math.sqrt(-2 * Math.log(p));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (p > hi) {
    q = Math.sqrt(-2 * Math.log(1 - p));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  q = p - 0.5; r = q * q;
  return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}

/** Two-sided p-value for a z statistic. */
export const pTwoSided = (z) => 2 * (1 - normCdf(Math.abs(z)));

/** Running sums for one group: count, sum, sum of squares (and cross-products with a covariate). */
export function summarise(values, mask, want) {
  let n = 0, s = 0, ss = 0;
  for (let i = 0; i < values.length; i++) {
    if (mask && mask[i] !== want) continue;
    const v = values[i];
    n++; s += v; ss += v * v;
  }
  const mean = n ? s / n : NaN;
  const variance = n > 1 ? Math.max(0, (ss - n * mean * mean) / (n - 1)) : NaN;
  return { n, mean, variance };
}

/**
 * Compare two groups from (n, mean, variance) summaries with a large-sample (Welch / unpooled z) test.
 * Returns the absolute difference (t - c), its standard error, a two-sided CI, the relative lift
 * (t / c - 1) with a delta-method CI, and the two-sided p-value.
 */
export function compareMeans(c, t, alpha = 0.05) {
  const z = normInv(1 - alpha / 2);
  const diff = t.mean - c.mean;
  const se = Math.sqrt(c.variance / c.n + t.variance / t.n);
  const p = se > 0 ? pTwoSided(diff / se) : (diff === 0 ? 1 : 0);
  let rel = NaN, relSe = NaN;
  if (c.mean !== 0) {
    rel = t.mean / c.mean - 1;
    relSe = Math.sqrt(t.variance / (t.n * c.mean * c.mean) + (t.mean * t.mean * c.variance) / (c.n * c.mean ** 4));
  }
  return {
    diff, se, ci: [diff - z * se, diff + z * se], p,
    rel, relCi: [rel - z * relSe, rel + z * relSe],
  };
}

/** Seeded pseudo-random generator (mulberry32) with normal, gamma, beta, Poisson and lognormal draws. */
export function makeRng(seed) {
  let a = seed >>> 0;
  const uniform = () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let u, v, s;
    do { u = uniform() * 2 - 1; v = uniform() * 2 - 1; s = u * u + v * v; } while (s >= 1 || s === 0);
    const m = Math.sqrt(-2 * Math.log(s) / s);
    spare = v * m;
    return u * m;
  };
  const gamma = (shape) => {
    if (shape < 1) return gamma(shape + 1) * Math.pow(uniform() || 1e-12, 1 / shape);
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d);
    for (;;) {
      let x, v;
      do { x = normal(); v = 1 + c * x; } while (v <= 0);
      v = v * v * v;
      const u = uniform();
      if (u < 1 - 0.0331 * x ** 4) return d * v;
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  };
  const beta = (a1, b1) => { const x = gamma(a1); return x / (x + gamma(b1)); };
  const poisson = (lambda) => {
    if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal()));
    const L = Math.exp(-lambda); let k = 0, p = 1;
    do { k++; p *= uniform(); } while (p > L);
    return k - 1;
  };
  const lognormal = (mu, sigma) => Math.exp(mu + sigma * normal());
  return { uniform, normal, gamma, beta, poisson, lognormal };
}
