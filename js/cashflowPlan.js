// 自己投資 — 月間キャッシュフローの計画（本人指定の初期設定。実績の記録とは別に保存し、実績には足さない）
// 2026-12-21 本人指示：月間収入 210,000円・支出（返済含む）130,000円・残額 80,000円。2027年4月末（退職）までの計画。
// 本人から変更指示があるまで数値は変えない（画面の「計画を変更」で本人が変えた場合だけ変わる）。
import * as db from './db.js';
import { today } from './util.js';

export const CF_KEY = 'cashflowPlan';
export const CF_DEFAULT = { income: 210000, expense: 130000, until: '2027-04-30', note: '退職（2027年4月末）までの計画', source: 'initial' };

export async function getCashflowPlan() {
  let p = await db.getSetting(CF_KEY, null);
  if (!p) { p = { ...CF_DEFAULT, setAt: today() }; await db.setSetting(CF_KEY, p); }
  return p;
}
export async function saveCashflowPlan(p) {
  await db.setSetting(CF_KEY, { ...p, source: 'manual', updatedAt: new Date().toISOString() });
}
export const planLeft = (p) => p.income - p.expense;
// 今月から計画の終わりの月まで（両端を含む）の月数。期間が終わっていれば 0
export function monthsLeft(p, d = today()) {
  if (!p.until || d > p.until) return 0;
  const [y1, m1] = d.slice(0, 7).split('-').map(Number), [y2, m2] = p.until.slice(0, 7).split('-').map(Number);
  return Math.max(0, (y2 - y1) * 12 + (m2 - m1) + 1);
}
