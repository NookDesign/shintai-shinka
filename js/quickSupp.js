// ホームのワンタップ記録（v0.26.0）：プロテイン・マルトデキストリンを、タップ1回につき粉末10gずつ食事記録（meals）に足す。
// ・記録の正本は食事・栄養と同じ meals。1件に quick: { kind, g, at, per? } を持たせ、食事画面での編集・削除もそのまま使える。
// ・最後のタップから60分以内の追加は同じ1杯として1件にまとめる（プロテインの「1日◯回」を正しく数えるため）。
// ・栄養値は推定（source: 'estimate'）。食事画面で「食品表示」の値に直すと、以後の記録もその1gあたりの値を使う。
import * as db from './db.js';
import { today } from './util.js';

export const STEP = 10;
const SAME_CUP_MS = 60 * 60 * 1000;
const NUTRI = ['kcal', 'p', 'f', 'c'];
// 1gあたりの推定値。protein：ザバス ホエイプロテイン100 リッチショコラ味の表示（28gで108kcal・P19.5g・F2.0g・C3.7g）、
// malto：NICHIGA マルトデキストリンの表示（100gで369kcal・P0g・F0g・C94g）を代表値として使う。
export const KINDS = {
  protein: { name: 'プロテイン', per: { kcal: 108 / 28, p: 19.5 / 28, f: 2 / 28, c: 3.7 / 28 } },
  malto: { name: 'マルトデキストリン', per: { kcal: 3.69, p: 0, f: 0, c: 0.94 } },
};
const r1 = (n) => Math.round(n * 10) / 10;
const byLast = (a, b) => (a.quick.at < b.quick.at ? 1 : -1);
const ofKind = (list, kind) => list.filter((m) => m.quick?.kind === kind).sort(byLast);

export const isQuick = (m) => !!m.quick;
export function quickTotals(meals) {
  return Object.fromEntries(Object.keys(KINDS).map((k) => [k, ofKind(meals, k).reduce((s, m) => s + m.quick.g, 0)]));
}

// 食事画面で保存する時：名前と量（◯g）がそのままならホームの合計に数え続け、入力された栄養値を1gあたりの値として持つ
export function quickFromForm(quick, rec) {
  const g = Number((rec.amount.match(/^(\d+(?:\.\d+)?)\s*g$/) || [])[1]);
  if (!quick || rec.mode !== 'simple' || rec.name !== KINDS[quick.kind]?.name || !(g > 0)) return null;
  return { kind: quick.kind, g, at: quick.at, per: Object.fromEntries(NUTRI.map((k) => [k, rec[k] == null ? null : rec[k] / g])) };
}

function applyGrams(rec, g) {
  const per = rec.quick.per || KINDS[rec.quick.kind].per;
  rec.quick.g = r1(g);
  rec.amount = `${rec.quick.g}g`;
  for (const k of NUTRI) rec[k] = per[k] == null ? null : r1(per[k] * g);
  if (rec.proteinShake) rec.proteinGrams = rec.p;
}

async function change(kind, dir) {
  const date = today(), now = new Date();
  const last = ofKind(await db.getByDate('meals', date), kind)[0];
  if (dir < 0) {
    if (!last) return;
    if (last.quick.g <= STEP) { await db.del('meals', last.id); return; }
    applyGrams(last, last.quick.g - STEP);
    await db.put('meals', last);
    return;
  }
  if (last && now - new Date(last.quick.at) < SAME_CUP_MS) {
    last.quick.at = now.toISOString();
    applyGrams(last, last.quick.g + STEP);
    await db.put('meals', last);
    return;
  }
  const label = ofKind(await db.getAll('meals'), kind).find((m) => m.source === 'label' && m.quick.per);
  const rec = {
    schema: 1, date, mealType: '間食', mode: 'simple', name: KINDS[kind].name, note: '', items: [], riceGo: 0,
    source: label ? 'label' : 'estimate', proteinShake: kind === 'protein', proteinGrams: null,
    quick: { kind, g: 0, at: now.toISOString(), ...(label ? { per: { ...label.quick.per } } : {}) },
  };
  applyGrams(rec, STEP);
  await db.put('meals', rec);
}

// 連打しても1回ずつ順番に足す（読み込みと保存が重なって数が抜けるのを防ぐ）
let queue = Promise.resolve();
export function tapQuick(kind, dir = 1) {
  const p = queue.then(() => change(kind, dir));
  queue = p.catch(() => {});
  return p;
}
