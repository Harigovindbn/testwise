// Scenario configurations. The dev config was used while building and tuning the engine.
export const DEV = {
  name: 'dev', seed: 20261210,
  mix: { aa: 250, at_mde: 250, random: 150, srm: 100, novelty: 100, guardrail: 75, early: 75 },
  binaryBaseline: [0.04, 0.15], ordersPerUser: [0.05, 0.25], orderSigma: [0.6, 1.0], shape: [0.4, 1.0],
  splits: [0.5], days: [14], preShare: 0.6, weeklyTraffic: 0, weekdayEffect: 0,
  mde: [0.08, 0.25], maxN: 120000,
  srmDrop: [0.01, 0.05], noveltyAmp: [2, 4], noveltyTau: [1.5, 3], guardrailHarm: [0.15, 0.35], earlyFraction: [0.4, 0.75],
};
