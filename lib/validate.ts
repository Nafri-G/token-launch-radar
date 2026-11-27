// Validation, computed at runtime from the same snapshot the board is built on.
// Every number on the dashboard cover comes from here — no hand-written figures.
//
// Comps curve (log mcap on log TVL + category, ridge 10):
//   in-sample R2, 10-fold CV RMSE (folds are slug order, i % 10 — deterministic),
//   walk-forward RMSE/R2 (fit the oldest 70% by listed_at, test the newest 30%),
//   held-out RMSE (every 5th protocol in slug order held out).
// Odds model (logistic, log TVL + log age + category):
//   held-out Brier score on the same every-5th split, against the base-rate Brier
//   (predicting the overall token rate for everyone).
// A negative walk-forward R2 is reported as it is: the newest traded protocols
// price very differently from the oldest, and the dashboard says so rather than
// hiding the split. The in-sample R2 is modest for the same reason — market caps
// vary by ~2 log units around the TVL curve — and the board's implied values are
// presented as a ranking, not a price forecast.

import { ageDays, compsPredict, compsRows, fitComps, fitOdds, oddsPredict, type CompsFit, type OddsFit, type Snapshot, type SnapshotProtocol, type Validation } from './model.ts';

function round4(n: number): number {
  return Math.round(n * 1e4) / 1e4;
}

function logRmse(actual: number[], predicted: number[]): number {
  const n = actual.length;
  return Math.sqrt(actual.reduce((s, y, i) => s + (y - predicted[i]!) ** 2, 0) / n);
}

function r2(actual: number[], predicted: number[]): number {
  const mean = actual.reduce((s, y) => s + y, 0) / actual.length;
  const ssRes = actual.reduce((s, y, i) => s + (y - predicted[i]!) ** 2, 0);
  const ssTot = actual.reduce((s, y) => s + (y - mean) ** 2, 0);
  return ssTot === 0 ? 0 : 1 - ssRes / ssTot;
}

function slugSorted(rows: SnapshotProtocol[]): SnapshotProtocol[] {
  return [...rows].sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

export function validate(snapshot: Snapshot, comps: CompsFit, odds: OddsFit): Validation {
  const compsAll = compsRows(snapshot);
  const bySlug = slugSorted(compsAll);
  const logMcap = (p: SnapshotProtocol): number => Math.log(p.mcap_usd!);

  // In-sample R2 on all comps.
  const inPred = bySlug.map((p) => Math.log(compsPredict(comps, p)));
  const inR2 = r2(bySlug.map(logMcap), inPred);

  // 10-fold CV, deterministic folds by slug order.
  let cvSe = 0;
  let cvN = 0;
  for (let f = 0; f < 10; f++) {
    const test = bySlug.filter((_, i) => i % 10 === f);
    const train = bySlug.filter((_, i) => i % 10 !== f);
    const fit = fitComps(train);
    for (const p of test) {
      const err = logMcap(p) - Math.log(compsPredict(fit, p));
      cvSe += err * err;
      cvN++;
    }
  }
  const cvRmse = Math.sqrt(cvSe / cvN);

  // Walk-forward: oldest 70% by listed_at trains, newest 30% tests.
  const dated = compsAll.filter((p) => p.listed_at !== null).sort((a, b) => (a.listed_at! < b.listed_at! ? -1 : a.listed_at! > b.listed_at! ? 1 : a.slug < b.slug ? -1 : 1));
  const cut = Math.floor(dated.length * 0.7);
  const wfTrain = dated.slice(0, cut);
  const wfTest = dated.slice(cut);
  const wfFit = fitComps(wfTrain);
  const wfPred = wfTest.map((p) => Math.log(compsPredict(wfFit, p)));
  const wfActual = wfTest.map(logMcap);
  const wfRmse = logRmse(wfActual, wfPred);
  const wfR2 = r2(wfActual, wfPred);

  // Held-out comps: every 5th in slug order.
  const hoTest = bySlug.filter((_, i) => i % 5 === 0);
  const hoTrain = bySlug.filter((_, i) => i % 5 !== 0);
  const hoFit = fitComps(hoTrain);
  const hoRmse = logRmse(hoTest.map(logMcap), hoTest.map((p) => Math.log(compsPredict(hoFit, p))));

  // Held-out odds: every 5th protocol in slug order, model refit without them.
  const allSlug = slugSorted(snapshot.protocols);
  const oddsTest = allSlug.filter((_, i) => i % 5 === 0);
  const oddsTrain = allSlug.filter((_, i) => i % 5 !== 0);
  const oddsFit = fitOdds(oddsTrain, snapshot.as_of);
  let brier = 0;
  for (const p of oddsTest) {
    const y = p.symbol !== null ? 1 : 0;
    const pr = oddsPredict(oddsFit, p, snapshot.as_of);
    brier += (pr - y) ** 2;
  }
  brier /= oddsTest.length;
  const base = odds.baseRate;
  const brierBase = snapshot.protocols.reduce((s, p) => {
    const y = p.symbol !== null ? 1 : 0;
    return s + (base - y) ** 2;
  }, 0) / snapshot.protocols.length;

  return {
    comps_n: compsAll.length,
    comps_r2: round4(inR2),
    comps_cv_rmse: round4(cvRmse),
    comps_walk_rmse: round4(wfRmse),
    comps_walk_r2: round4(wfR2),
    comps_heldout_rmse: round4(hoRmse),
    odds_n: snapshot.protocols.length,
    odds_brier_heldout: round4(brier),
    odds_brier_base: round4(brierBase),
    odds_base_rate: round4(base),
  };
}

export function ageOf(p: SnapshotProtocol, asOf: string): number | null {
  return ageDays(asOf, p.listed_at);
}
