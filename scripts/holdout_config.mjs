// Held-out configuration, written AFTER the engine was frozen (see eval/FROZEN.json).
// Deliberately different from dev: weekday traffic and weekday effects, unequal designed splits,
// 10/14/21-day tests, more unequal users and heavier-tailed order values, lower baselines,
// smaller SRM bugs, slower-fading novelty, smaller guardrail harm, later early stops.
export const HOLDOUT = {
  name: 'holdout', seed: 77031,
  mix: { aa: 250, at_mde: 250, random: 150, srm: 100, novelty: 100, guardrail: 75, early: 75 },
  binaryBaseline: [0.02, 0.12], ordersPerUser: [0.03, 0.2], orderSigma: [1.0, 1.5], shape: [0.25, 0.6],
  splits: [0.5, 0.5, 0.2, 0.1], days: [10, 14, 21], preShare: 0.5, weeklyTraffic: 0.3, weekdayEffect: 0.08,
  mde: [0.05, 0.2], maxN: 150000,
  srmDrop: [0.005, 0.04], noveltyAmp: [1.5, 3.5], noveltyTau: [2, 5], guardrailHarm: [0.1, 0.3], earlyFraction: [0.5, 0.85],
};
