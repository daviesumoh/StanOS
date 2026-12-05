// Fit the point values in docs/3 to real outcomes (issue #3, task 10).
//
// The doc's score is uf × ft × availability × yes_rate, so log(score) is a sum. A logistic
// regression of "connected" on one-hot user→friend and friend→target levels plus log(availability)
// and log(yes rate) gives a multiplier per level and an exponent for each continuous factor.
// Those become a deployable table:
//
//   fitted score = UF[uf] × FT[ft] × availability^a × yes_rate^b
//
// with UF/FT scaled so the strongest level keeps the doc's top value (4) and rounded to 0.1,
// exactly what would be written back into rank.ts. Cross-validation scores held-out rows with
// that rounded table (not model probabilities), so the comparison is the one you'd ship.
//
// Availability 0 (open ask) never reaches an outcome: those paths are never asked. Rows with
// availability 0 are rejected rather than silently dropped.
//
// Usage: node eval/funnel/fit.ts outcomes.json   (rows from the `outcomes` query in funnel.sql)

import { readFileSync } from 'node:fs';

export interface Row { user_friend: number; friend_target: number; availability: number; yes_rate: number; connected: 0 | 1 }

export interface Tables {
  user_friend: Record<number, number>;
  friend_target: Record<number, number>;
  availability_exponent: number; // doc assumes 1
  yes_rate_exponent: number; // doc assumes 1
}

const UF = [1, 2, 3, 4]; // user→friend levels (0 never reaches an intro)
const FT = [1, 2, 3, 4];

export function checkRows(rows: Row[]): void {
  const bad = rows.filter((r) => !(r.availability > 0));
  if (bad.length) {
    throw new Error(`${bad.length} rows have availability 0: an open ask is never sent, so these can't be outcomes. Check the outcomes query.`);
  }
}

function features(r: Row): number[] {
  return [
    1, // intercept
    ...UF.slice(1).map((l) => +(r.user_friend === l)), // level 1 is the baseline
    ...FT.slice(1).map((l) => +(r.friend_target === l)),
    Math.log(r.availability),
    Math.log(Math.max(r.yes_rate, 0.01)),
  ];
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Logistic regression by gradient descent with a small L2 penalty (not on the intercept). */
export function logistic(rows: Row[], iters = 3000, lr = 0.3, l2 = 0.01): number[] {
  checkRows(rows);
  const X = rows.map(features);
  const w = new Array(X[0].length).fill(0);
  for (let it = 0; it < iters; it++) {
    const g = new Array(w.length).fill(0);
    for (let i = 0; i < X.length; i++) {
      const err = sigmoid(X[i].reduce((s, x, j) => s + x * w[j], 0)) - rows[i].connected;
      for (let j = 0; j < w.length; j++) g[j] += err * X[i][j];
    }
    for (let j = 0; j < w.length; j++) w[j] -= lr * (g[j] / X.length + (j ? l2 * w[j] : 0));
  }
  return w;
}

export const docScore = (r: Row) => r.user_friend * r.friend_target * r.availability * r.yes_rate;

/** The deployable table: point levels scaled to a top value of 4, rounded to 0.1; exponents to 0.01. */
export function pointTables(w: number[]): Tables {
  const uf = [0, ...w.slice(1, 4)].map(Math.exp);
  const ft = [0, ...w.slice(4, 7)].map(Math.exp);
  const scale = (xs: number[]) => xs.map((x) => Math.round(((4 * x) / Math.max(...xs)) * 10) / 10);
  const su = scale(uf), sf = scale(ft);
  return {
    user_friend: Object.fromEntries(UF.map((l, i) => [l, su[i]])),
    friend_target: Object.fromEntries(FT.map((l, i) => [l, sf[i]])),
    availability_exponent: Math.round(w[7] * 100) / 100,
    yes_rate_exponent: Math.round(w[8] * 100) / 100,
  };
}

/** Production-style score with a fitted table: the same product rank.ts computes. */
export function tableScore(t: Tables, r: Row): number {
  return (t.user_friend[r.user_friend] ?? 0) * (t.friend_target[r.friend_target] ?? 0) *
    Math.pow(r.availability, t.availability_exponent) * Math.pow(Math.max(r.yes_rate, 0.01), t.yes_rate_exponent);
}

/**
 * Area under the ROC curve: how often a connected intro outranks one that didn't, ties counting
 * half. Rank-based (Mann–Whitney), O(n log n). NaN without both classes.
 */
export function auc(scores: number[], labels: number[]): number {
  const idx = scores.map((_, i) => i).sort((a, b) => scores[a] - scores[b]);
  const rank = new Array<number>(scores.length);
  for (let i = 0; i < idx.length; ) {
    let j = i;
    while (j + 1 < idx.length && scores[idx[j + 1]] === scores[idx[i]]) j++;
    const avg = (i + j) / 2 + 1; // average 1-based rank for a tie group
    for (let k = i; k <= j; k++) rank[idx[k]] = avg;
    i = j + 1;
  }
  let pos = 0, sumPos = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i] === 1) { pos++; sumPos += rank[i]; }
  const neg = labels.length - pos;
  return pos && neg ? (sumPos - (pos * (pos + 1)) / 2) / (pos * neg) : NaN;
}

/** Seeded Fisher–Yates permutation of 0..n-1. */
export function permutation(n: number, seed = 11): number[] {
  let s = seed % 2147483647 || 1;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const p = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [p[i], p[j]] = [p[j], p[i]];
  }
  return p;
}

export interface FoldResult { fold: number; pairs: number; doc_auc: number; fitted_auc: number; tables: Tables }

/**
 * k-fold CV. Each fold: fit on the training rows, round to a deployable table, score the held-out
 * rows with that table and with the doc table, and compute both AUCs on that fold only. Folds
 * without both outcomes are skipped. Aggregate = mean weighted by each fold's (pos × neg) pairs,
 * so the overall number is the share of held-out pairs ordered correctly within folds.
 */
export function crossValidate(rows: Row[], k = 5, seed = 11) {
  checkRows(rows);
  const perm = permutation(rows.length, seed);
  const folds: FoldResult[] = [];
  for (let f = 0; f < k; f++) {
    const test = perm.filter((_, i) => i % k === f);
    const train = perm.filter((_, i) => i % k !== f);
    const lab = test.map((i) => rows[i].connected);
    const pos = lab.filter((l) => l === 1).length, neg = lab.length - pos;
    if (!pos || !neg) continue;
    const tables = pointTables(logistic(train.map((i) => rows[i])));
    folds.push({
      fold: f,
      pairs: pos * neg,
      doc_auc: auc(test.map((i) => docScore(rows[i])), lab),
      fitted_auc: auc(test.map((i) => tableScore(tables, rows[i])), lab),
      tables,
    });
  }
  const total = folds.reduce((s, f) => s + f.pairs, 0);
  const weighted = (key: 'doc_auc' | 'fitted_auc') => (total ? folds.reduce((s, f) => s + f[key] * f.pairs, 0) / total : NaN);
  return { doc_auc: weighted('doc_auc'), fitted_auc: weighted('fitted_auc'), folds_used: folds.length, folds };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node eval/funnel/fit.ts outcomes.json'); process.exit(1); }
  const rows: Row[] = JSON.parse(readFileSync(file, 'utf8'));
  checkRows(rows);
  const pos = rows.filter((r) => r.connected).length;
  console.log(`${rows.length} resolved intros, ${pos} connected`);
  if (rows.length < 50 || pos < 10 || rows.length - pos < 10) {
    console.log('Too few outcomes to fit (want 50+, with 10+ of each). Keep the doc table for now.');
    process.exit(0);
  }
  const tables = pointTables(logistic(rows));
  const cv = crossValidate(rows);
  console.log('fitted table (score = UF × FT × availability^a × yes_rate^b):', JSON.stringify(tables));
  console.log(`5-fold AUC over ${cv.folds_used} usable folds, scored with each fold's rounded table: doc ${cv.doc_auc.toFixed(3)}, fitted ${cv.fitted_auc.toFixed(3)}`);
  console.log(cv.fitted_auc > cv.doc_auc + 0.02 ? 'Fitted table predicts better: worth switching.' : 'No clear gain: keep the doc table.');
}
