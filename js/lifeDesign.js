// 人生設計 — データの読み書きと進捗の計算（画面は js/views/lifeDesign.js）
// 保存方針（並行スレッド共通）：新しい記録も REBUILD と同じ表名・列の形で rebuild ストアに保存する。DBの版は上げない。
//   人生ビジョン・理念・行動ルール … settings 表（key: life.vision / life.values / life.rules、value は {"text": …} のJSON文字列）
//   長期目標 … milestones（＋達成条件 milestone_conditions）
//   中期目標 … goals（period_type = 'year'）／短期目標 … goals（period_type = 'month' / 'week'）＋進捗 goal_checkins
//   BIG GOALS … wishes（REBUILDの「やりたいこと」。資金の割り当ては wish_allocations を読むだけ）
// 削除は REBUILD と同じく、削除日時（deleted_at / archived_at）を入れて非表示にする（記録そのものは残す）。
import * as rb from './rebuild.js';
import { weekStart } from './util.js';

export const DOMAINS = [
  ['LIFE', '人生', '#C9A227'], ['BODY', '身体', '#4FA37A'], ['BUSINESS', '事業', '#6B9BE8'],
  ['MONEY', 'お金', '#3FA7A0'], ['MIND', '思考・自己成長', '#A595D6'], ['TIME', '時間', '#D9805E'],
];
export const domainOf = (code) => DOMAINS.find((d) => d[0] === code) || [code || '—', code || '—', '#94A3B8'];

export const LIFE_TEXTS = [
  ['life.vision', '人生ビジョン', 'どんな人生を送りたいか。5年後・10年後に、どこで・誰と・何をしているか。'],
  ['life.values', '人生理念（大切にすること）', '判断に迷ったときに立ち返る考え方・価値観。'],
  ['life.rules', '行動ルール', '理念を毎日の行動に落とした決まりごと。'],
];

export const WISH_CAT_LABEL = { 'LIFE GOALS': '人生の目標', TRAVEL: '旅行', EXPERIENCE: '経験', LIFESTYLE: '暮らし' };
const DEFAULT_WISH_CATS = [['LIFE GOALS', 1], ['TRAVEL', 2], ['EXPERIENCE', 3], ['LIFESTYLE', 4]];

const nowIso = () => new Date().toISOString();
export const newId = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
export const saveRow = (table, row) => rb.saveRow(table, row);
// 削除日時の列が無い表（進捗記録・達成条件）は行ごと消す
export const removeRow = (table, row) => rb.removeRow(table, row);

// 画面で使う記録をまとめて読む
export async function loadLife() {
  const t = async (name) => (await rb.rows(name)).filter((r) => !r.archived_at);
  const [settings, milestones, conds, goals, checkins, wishes, allocs, cats, events] = await Promise.all([
    rb.rows('settings'), t('milestones'), rb.rows('milestone_conditions'), rb.rows('goals'), rb.rows('goal_checkins'),
    t('wishes'), rb.rows('wish_allocations'), rb.rows('categories'), t('life_events'),
  ]);
  const texts = {};
  for (const [key] of LIFE_TEXTS) {
    const r = settings.find((s) => s.key === key);
    if (!r) continue;
    let v = r.value; try { v = typeof v === 'string' ? JSON.parse(v) : v; } catch (_) { /* 文字列のまま */ }
    const text = typeof v === 'string' ? v : v?.text;
    if (text) texts[key] = { text, updatedAt: r.updated_at || null, fromReport: !!v?.from_report, row: r };
  }
  const by = (arr, k) => arr.reduce((m, x) => ((m[x[k]] = m[x[k]] || []).push(x), m), {});
  const condBy = by(conds, 'milestone_id');
  const ciBy = by(checkins, 'goal_id');
  const fundBy = {};
  for (const a of allocs) fundBy[a.wish_id] = (fundBy[a.wish_id] || 0) + (Number(a.amount) || 0);
  const wishCats = cats.filter((c) => c.kind === 'wish' && !c.archived_at);
  return {
    texts,
    long: milestones.map((m) => ({ ...m, conditions: (condBy[m.id] || []).slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)) }))
      .sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || String(a.target_date).localeCompare(String(b.target_date))),
    goals: goals.map((g) => ({ ...g, checkins: (ciBy[g.id] || []).slice().sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || String(a.period_start).localeCompare(String(b.period_start)) || (a.sort || 0) - (b.sort || 0)),
    wishes: wishes.map((w) => ({ ...w, funded: fundBy[w.id] || 0, categoryName: catName(wishCats, w.category_id) }))
      .sort((a, b) => (a.status === 'achieved') - (b.status === 'achieved') || (a.commitment === 'lifetime') - (b.commitment === 'lifetime') || (a.priority || 3) - (b.priority || 3) || (a.sort || 0) - (b.sort || 0)),
    wishCats,
    events: events.slice().sort((a, b) => b.date.localeCompare(a.date)),
  };
}
const statusOrder = (s) => ({ active: 0, saving: 0, planned: 0, achieved: 1, missed: 2, on_hold: 2, dropped: 3 }[s] ?? 1);
function catName(cats, id) { const c = cats.find((x) => x.id === id); return c ? (WISH_CAT_LABEL[c.name] || c.name) : null; }

export const horizonOf = (g) => (g.period_type === 'year' ? 'mid' : 'short');

// ---- 進捗（実際に記録された値だけで計算。記録が無ければ null＝未記録） ----
export function goalProgress(g) {
  if (g.status === 'achieved') return { pct: 100, label: '達成' };
  if (g.measure === 'check') return { pct: null, label: '未達成（達成したら「達成」にする）' };
  const last = g.checkins && g.checkins.length ? g.checkins[g.checkins.length - 1] : null;
  if (!last) return { pct: null, label: g.measure === 'auto' ? '未記録（REBUILDで自動集計していた目標。ここでは手入力で記録）' : '未記録' };
  const cur = Number(last.value), tgt = Number(g.target_value);
  let pct = null;
  if (g.direction === 'down') {
    const base = Number(g.baseline_value);
    if (Number.isFinite(base) && base !== tgt) pct = ((base - cur) / (base - tgt)) * 100;
  } else {
    const base = g.baseline_value == null || g.baseline_value === '' ? 0 : Number(g.baseline_value);
    if (Number.isFinite(tgt) && tgt !== base) pct = ((cur - base) / (tgt - base)) * 100;
  }
  return { pct: pct == null ? null : Math.max(0, Math.min(100, Math.round(pct))), current: cur, lastDate: last.date };
}

export function milestoneProgress(m) {
  if (m.status === 'achieved') return { pct: 100, label: '達成' };
  // 自動判定の条件（REBUILDのサーバーで計算していたもの）はここでは判定できないため「未達」として数える（達成扱いにしない）
  const total = m.conditions.length;
  const auto = m.conditions.filter((c) => c.kind === 'auto').length;
  if (!total) return { pct: null, label: '達成条件が未設定' };
  const met = m.conditions.filter((c) => c.kind !== 'auto' && c.met_on).length;
  return { pct: Math.round((met / total) * 100), met, total, auto };
}

export function wishProgress(w) {
  if (w.status === 'achieved') return { pct: 100, label: '達成' };
  if (!(Number(w.target_amount) > 0)) return { pct: null, label: '金額は未設定' };
  return { pct: Math.max(0, Math.min(100, Math.floor((w.funded / Number(w.target_amount)) * 100))), funded: w.funded };
}

// 期間の開始日を REBUILD の決まりにそろえる（年=1/1、月=1日、週=月曜）
export function normalizeStart(type, s) {
  if (type === 'year') return `${String(s).slice(0, 4)}-01-01`;
  if (type === 'month') return `${String(s).slice(0, 7)}-01`;
  return weekStart(s);
}
export function periodLabel(g) {
  const s = String(g.period_start || '');
  if (g.period_type === 'year') return `${s.slice(0, 4)}年`;
  if (g.period_type === 'month') return `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月`;
  const [y, m, d] = s.split('-').map(Number);
  const e = new Date(y, m - 1, d + 6);
  return `${m}/${d}〜${e.getMonth() + 1}/${e.getDate()}の週`;
}
// 期間の最終日（期限が近い順の並び替え用）
export function periodEnd(g) {
  const [y, m, d] = String(g.period_start).split('-').map(Number);
  const e = g.period_type === 'year' ? new Date(y, 11, 31) : g.period_type === 'month' ? new Date(y, m, 0) : new Date(y, m - 1, d + 6);
  return `${e.getFullYear()}-${String(e.getMonth() + 1).padStart(2, '0')}-${String(e.getDate()).padStart(2, '0')}`;
}

// ---- 保存 ----
export async function saveLifeText(key, text, prev) {
  const row = { ...(prev || {}), key, value: JSON.stringify({ text }), updated_at: nowIso() };
  return saveRow('settings', row);
}

export async function saveMilestone(m) {
  const t = nowIso();
  const row = { domain_code: 'LIFE', status: 'active', decided_on: null, note: null, archived_at: null, created_at: t, ...m, updated_at: t };
  if (!row.id) row.id = newId();
  if (row.status === 'active') row.decided_on = null;
  delete row.conditions;
  return saveRow('milestones', row);
}
export async function saveCondition(c) {
  const t = nowIso();
  const row = { kind: 'manual', metric_key: null, metric_params: null, comparator: null, threshold: null, unit: null, met_on: null, sort: 0, created_at: t, ...c, updated_at: t };
  if (!row.id) row.id = newId();
  return saveRow('milestone_conditions', row);
}

export async function saveGoal(g) {
  const t = nowIso();
  const row = { measure: 'manual', metric_key: null, metric_params: null, direction: 'up', baseline_value: null, target_value: null, unit: null, parent_id: null, carried_from_id: null,
    status: 'active', sort: 0, deleted_at: null, source: 'manual', created_at: t, ...g, updated_at: t };
  if (!row.id) row.id = newId();
  delete row.checkins;
  return saveRow('goals', row);
}
// 進捗は1日1件（REBUILDと同じ：同じ目標・同じ日は上書き）
export async function saveCheckin(goal, { date, value, note }) {
  const t = nowIso();
  const same = (goal.checkins || []).find((c) => c.date === date);
  const row = same ? { ...same, value, note: note || null, updated_at: t } : { id: newId(), goal_id: goal.id, date, value, note: note || null, source: 'manual', created_at: t, updated_at: t };
  return saveRow('goal_checkins', row);
}

export async function ensureWishCats(cats) {
  if (cats.length) return cats;
  const t = nowIso();
  const out = [];
  for (const [name, sort] of DEFAULT_WISH_CATS) {
    const row = { id: `wishcat-${name.toLowerCase().replace(/\s+/g, '-')}`, kind: 'wish', name, cost_type: null, domain_code: 'LIFE', color: null, sort, archived_at: null, created_at: t, updated_at: t };
    await saveRow('categories', row); out.push(row);
  }
  return out;
}
export async function saveWish(w) {
  const t = nowIso();
  const row = { domain_code: 'LIFE', commitment: 'lifetime', target_age: null, due_date: null, priority: 3, status: 'planned', achieved_on: null, actual_amount: null,
    milestone_id: null, image_id: null, memo: null, spec: null, sort: 0, archived_at: null, created_at: t, ...w, updated_at: t };
  if (!row.id) row.id = newId();
  delete row.funded; delete row.categoryName;
  if (row.status !== 'achieved') { row.achieved_on = null; row.actual_amount = null; }
  return saveRow('wishes', row);
}
