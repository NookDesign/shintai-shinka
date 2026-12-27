// ホームのワンタップ記録（v0.26.0）：プロテイン・マルトデキストリンを、タップ1回につき粉末10gずつ食事記録（meals）に足す。
// ・記録の正本は食事・栄養と同じ meals。1件に quick: { kind, g, at, per? } を持たせ、食事画面での編集・削除もそのまま使える。
// ・最後のタップから60分以内の追加は同じ1杯として1件にまとめる（プロテインの「1日◯回」を正しく数えるため）。
// ・栄養値は下の KINDS（製品の値）。食事画面で「食品表示」の値に直すと、以後の記録もその1gあたりの値を使う。
import * as db from './db.js';
import { today } from './util.js';

export const STEP = 10;
const SAME_CUP_MS = 60 * 60 * 1000;
const NUTRI = ['kcal', 'p', 'f', 'c'];
// 1gあたりの栄養値（本人が使っている製品、2026-12-27 に本人が画像で指定）。
// protein：REYS ホエイプロテイン グレープ風味（30gで118.2kcal・P22.0g・F1.6g・C3.9g）。P22.0gは販売店の表示で確認、
//   ほかは比較・レビュー記事の転記で、メーカーの表示そのものは未確認のため estimate のままにする。
// malto：HULX-FACTOR マルトデキストリン。販売元シーエスシーの栄養成分表示（20gで76.8kcal・P0g・F0g・C19.2g）。
export const KINDS = {
  protein: { name: 'プロテイン', source: 'estimate', per: { kcal: 118.2 / 30, p: 22 / 30, f: 1.6 / 30, c: 3.9 / 30 } },
  malto: { name: 'マルトデキストリン', source: 'label', per: { kcal: 76.8 / 20, p: 0, f: 0, c: 19.2 / 20 } },
};
// 1日の目標（粉末の量・g）。本人指定（2026-12-27）：プロテイン110g、マルトデキストリン60〜100g。max が null なら上限なし。
// ホームの「目標を変更」で変えた値は設定 quickTargets に保存する。min を空にすると目標なし。
const TARGETS = { protein: { min: 110, max: null }, malto: { min: 60, max: 100 } };
export const getTargets = async () => ({ ...TARGETS, ...((await db.getSetting('quickTargets', null)) || {}) });
export const saveTargets = (v) => db.setSetting('quickTargets', v);
export const targetText = (t) => (t?.min ? `目標 ${t.min}${t.max ? `〜${t.max}` : ''}g` : '目標 未設定');
// 目標に対する今の状態。目標なしは null
export function targetState(g, t) {
  if (!t?.min) return null;
  const pct = Math.min(100, (g / t.min) * 100);
  if (t.max && g > t.max) return { cls: 'over', pct, text: `上限を${r1(g - t.max)}g超過` };
  return g >= t.min ? { cls: 'ok', pct, text: '達成' } : { cls: '', pct, text: `あと${r1(t.min - g)}g` };
}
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
  if (!rec.quick.per) rec.source = KINDS[rec.quick.kind].source;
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
    source: label ? 'label' : KINDS[kind].source, proteinShake: kind === 'protein', proteinGrams: null,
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
