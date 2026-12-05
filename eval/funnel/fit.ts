// Fit the point values in docs/3 to real outcomes (issue #3, task 10).
//
// The doc's score is uf × ft × availability × yes_rate, so log(score) is a sum. A logistic
// regression of "connected" on one-hot user→friend and friend→target levels plus log(yes rate)
// gives a multiplier per level; scaled so the strongest level keeps the doc's top value, those
// are the fitted point tables. 5-fold cross-validated AUC compares the doc's score with the
// fitted one, so "fitted" only replaces the table if it actually predicts better.
//
// Usage: node eval/funnel/fit.ts outcomes.json   (rows from the `outcomes` query in funnel.sql)

import { readFileSync } from 'node:fs';

export interface Row { user_friend: number; friend_target: number; availability: number; yes_rate: number; connected: 0 | 1 }

const UF = [1, 2, 3, 4]; // user→friend levels (0 never reaches an intro)
const FT = [1, 2, 3, 4];

function features(r: Row): number[] {
  return [
    1, // intercept
    ...UF.slice(1).map((l) => +(r.user_friend === l)), // level 1 is the baseline
    ...FT.slice(1).map((l) => +(r.friend_target === l)),
    Math.log(Math.max(r.yes_rate, 0.01)),
  ];
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z));

/** Logistic regression by gradient descent with a small L2 penalty (not on the intercept). */
export function logistic(rows: Row[], iters = 3000, lr = 0.3, l2 = 0.01): number[] {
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

export const predict = (w: number[], r: Row) => sigmoid(features(r).reduce((s, x, j) => s + x * w[j], 0));
export const docScore = (r: Row) => r.user_friend * r.friend_target * r.availability * r.yes_rate;

/** Area under the ROC curve: how often a connected intro outranks one that didn't. */
export function auc(scores: number[], labels: number[]): number {
  let pos = 0, neg = 0, wins = 0;
  for (let i = 0; i < scores.length; i++) for (let j = 0; j < scores.length; j++) {
    if (labels[i] === 1 && labels[j] === 0) { wins += scores[i] > scores[j] ? 1 : scores[i] === scores[j] ? 0.5 : 0; }
  }
  for (const l of labels) l ? pos++ : neg++;
  return pos && neg ? wins / (pos * neg) : NaN;
}

export function crossValidate(rows: Row[], k = 5, seed = 11) {
  let s = seed;
  const idx = rows.map((_, i) => i).sort(() => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5);
  const doc: number[] = [], fit: number[] = [], lab: number[] = [];
  for (let f = 0; f < k; f++) {
    const test = idx.filter((_, i) => i % k === f), train = idx.filter((_, i) => i % k !== f);
    const w = logistic(train.map((i) => rows[i]));
    for (const i of test) { doc.push(docScore(rows[i])); fit.push(predict(w, rows[i])); lab.push(rows[i].connected); }
  }
  return { doc_auc: auc(doc, lab), fitted_auc: auc(fit, lab) };
}

/** Fitted point tables, scaled so the top level matches the doc's top value (4). */
export function pointTables(w: number[]) {
  const uf = [0, ...w.slice(1, 4)].map(Math.exp);
  const ft = [0, ...w.slice(4, 7)].map(Math.exp);
  const scale = (xs: number[]) => xs.map((x) => Math.round((4 * x) / Math.max(...xs) * 10) / 10);
  return {
    user_friend: Object.fromEntries(UF.map((l, i) => [l, scale(uf)[i]])),
    friend_target: Object.fromEntries(FT.map((l, i) => [l, scale(ft)[i]])),
    yes_rate_exponent: Math.round(w[7] * 100) / 100, // doc assumes 1
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const file = process.argv[2];
  if (!file) { console.error('usage: node eval/funnel/fit.ts outcomes.json'); process.exit(1); }
  const rows: Row[] = JSON.parse(readFileSync(file, 'utf8'));
  const pos = rows.filter((r) => r.connected).length;
  console.log(`${rows.length} resolved intros, ${pos} connected`);
  if (rows.length < 50 || pos < 10 || rows.length - pos < 10) {
    console.log('Too few outcomes to fit (want 50+, with 10+ of each). Keep the doc table for now.');
    process.exit(0);
  }
  const w = logistic(rows);
  const cv = crossValidate(rows);
  console.log('fitted points:', JSON.stringify(pointTables(w)));
  console.log(`5-fold AUC: doc table ${cv.doc_auc.toFixed(3)}, fitted ${cv.fitted_auc.toFixed(3)}`);
  console.log(cv.fitted_auc > cv.doc_auc + 0.02 ? 'Fitted table predicts better: worth switching.' : 'No clear gain: keep the doc table.');
}
