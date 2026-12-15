// 人生設計 — データの読み書きと進捗の計算（画面は js/views/lifeDesign.js）
// 保存方針（並行スレッド共通）：新しい記録も REBUILD と同じ表名・列の形で rebuild ストアに保存する。DBの版は上げない。
//   人生ビジョン・理念・行動ルール … settings 表（key: life.vision / life.values / life.rules、value は {"text": …} のJSON文字列）
//   長期目標 … milestones（＋達成条件 milestone_conditions）
//   中期目標 … goals（period_type = 'year'）／短期目標 … goals（period_type = 'month' / 'week'）＋進捗 goal_checkins
//   BIG GOALS … wishes（REBUILDの「やりたいこと」。資金の割り当ては wish_allocations を読むだけ）
// 削除は REBUILD と同じく、削除日時（deleted_at / archived_at）を入れて非表示にする（記録そのものは残す）。
import * as rb from './rebuild.js';
import { weekStart, today } from './util.js';
import { seedLifePlan } from './lifeSeed.js';

export const DOMAINS = [
  ['LIFE', '人生', '#ffffff'], ['BODY', '身体', '#9cd8d4'], ['BUSINESS', '事業', '#84c0bc'],
  ['MONEY', 'お金', '#449490'], ['MIND', '思考・自己成長', '#90c4c4'], ['TIME', '時間', '#5c8484'],
];
export const domainOf = (code) => DOMAINS.find((d) => d[0] === code) || [code || '—', code || '—', '#90c4c4'];

export const LIFE_TEXTS = [
  ['life.vision', '人生ビジョン', 'どんな人生を送りたいか。5年後・10年後に、どこで・誰と・何をしているか。'],
  ['life.values', '人生理念（大切にすること）', '判断に迷ったときに立ち返る考え方・価値観。'],
  ['life.rules', '行動ルール', '理念を毎日の行動に落とした決まりごと。'],
  ['life.money_policy', 'お金に関する基本方針', 'お金を何のために使い、どう守るか。'],
  ['life.philosophy', '人生設計の最終理念', '人生設計全体の土台になる考え方。'],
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
  await seedLifePlan(); // 本人指定の初期登録（端末ごとに1回）
  const t = async (name) => (await rb.rows(name)).filter((r) => !r.archived_at);
  const [settings, milestones, conds, goals, checkins, wishes, allocs, cats, events, media] = await Promise.all([
    rb.rows('settings'), t('milestones'), rb.rows('milestone_conditions'), rb.rows('goals'), rb.rows('goal_checkins'),
    t('wishes'), rb.rows('wish_allocations'), rb.rows('categories'), t('life_events'), rb.rows('media'),
  ]);
  const mediaBy = Object.fromEntries(media.map((m) => [m.id, m]));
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
      .sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || String(a.target_date || '9999').localeCompare(String(b.target_date || '9999')) || String(a.id).localeCompare(String(b.id))),
    goals: goals.map((g) => ({ ...g, checkins: (ciBy[g.id] || []).slice().sort((a, b) => a.date.localeCompare(b.date)) }))
      .sort((a, b) => statusOrder(a.status) - statusOrder(b.status) || recurOrder(a) - recurOrder(b) || String(a.start_date || a.period_start).localeCompare(String(b.start_date || b.period_start)) || String(a.id).localeCompare(String(b.id))),
    wishes: wishes.map((w) => ({ ...w, funded: fundBy[w.id] || 0, categoryName: catName(wishCats, w.category_id), imgSrc: mediaSrc(mediaBy[w.image_id]), specObj: parseSpec(w.spec) }))
      .sort((a, b) => (a.status === 'achieved') - (b.status === 'achieved') || (a.commitment === 'lifetime') - (b.commitment === 'lifetime') || (a.priority ?? 9) - (b.priority ?? 9) || (a.sort || 0) - (b.sort || 0)),
    wishCats,
    events: events.slice().sort((a, b) => b.date.localeCompare(a.date)),
  };
}
// 画像（REBUILD の media 表と同じ形。端末で設定した画像は data_url に保存）
function mediaSrc(m) {
  if (!m) return null;
  if (m.data_url) return m.data_url;
  if (typeof m.bytes === 'string' && m.bytes) return m.bytes.startsWith('data:') ? m.bytes : `data:${m.mime || 'image/jpeg'};base64,${m.bytes}`;
  return null;
}
export function parseSpec(v) {
  if (!v) return null;
  if (typeof v === 'object') return v;
  try { const o = JSON.parse(v); return o && typeof o === 'object' ? o : null; } catch (_) { return null; }
}
export const SPEC_FIELDS = [['brand', 'ブランド'], ['model', 'モデル'], ['reference', 'リファレンス'], ['material', '素材'], ['dial', '文字盤'], ['case_size', 'ケースサイズ'], ['bezel', 'ベゼル'], ['bracelet', 'ブレスレット'], ['movement', 'ムーブメント']];
const recurOrder = (g) => ({ day: 1, week: 2, month: 3 }[g.recur] || 0);
const statusOrder = (s) => ({ active: 0, saving: 0, planned: 0, achieved: 1, missed: 2, on_hold: 2, dropped: 3 }[s] ?? 1);
function catName(cats, id) { const c = cats.find((x) => x.id === id); return c ? (WISH_CAT_LABEL[c.name] || c.name) : null; }

export const horizonOf = (g) => (g.period_type === 'year' ? 'mid' : 'short');

// ---- 進捗（実際に記録された値だけで計算。記録が無ければ null＝未記録） ----
// 繰り返しの目標（毎日・毎週・毎月）の「今の期間」の開始日
export function recurKey(g, d = today()) {
  if (g.recur === 'month') return `${d.slice(0, 7)}-01`;
  if (g.recur === 'week') return weekStart(d);
  return d;
}
export const RECUR_LABEL = { day: '毎日', week: '毎週', month: '毎月' };
const RECUR_NOW = { day: '今日', week: '今週', month: '今月' };
export const recurNow = (g) => RECUR_NOW[g.recur] || '';
// 繰り返しの目標の、今の期間にチェックした項目ID
export function recurDone(g, d = today()) {
  const k = recurKey(g, d);
  const ci = (g.checkins || []).find((c) => c.date === k);
  return { key: k, row: ci || null, ids: Array.isArray(ci?.done_ids) ? ci.done_ids : [] };
}

// 期間の開始日（終了日だけ決まっている目標は、すでに始まっているものとして扱う）
const startOf = (g) => String(g.start_date || (g.end_date ? '0000-01-01' : g.period_start) || '9999');

export function goalProgress(g) {
  const list = Array.isArray(g.checklist) ? g.checklist : [];
  if (g.recur && list.length) {
    const { ids } = recurDone(g);
    const done = list.filter((x) => ids.includes(x.id)).length;
    return { pct: Math.round((done / list.length) * 100), done, total: list.length, label: `${recurNow(g)} ${done} / ${list.length}` };
  }
  if (g.status === 'achieved') return { pct: 100, label: '達成' };
  if (g.measure === 'check') {
    if (list.length) { const done = list.filter((x) => x.done_on).length; return { pct: Math.round((done / list.length) * 100), done, total: list.length, label: `チェック項目 ${done} / ${list.length}` }; }
    const started = startOf(g) <= today();
    return { pct: null, label: started ? '期間中（やり切ったら「達成にする」）' : 'まだ始まっていない期間です' };
  }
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
  if (!(Number(w.target_amount) > 0)) return { pct: null, label: '予算は未設定', funded: w.funded };
  return { pct: Math.max(0, Math.min(100, Math.floor((w.funded / Number(w.target_amount)) * 100))), funded: w.funded };
}

// 状態（完了・進行中・未着手など）。記録から判断し、記録が無いものを進行中にはしない
export function stateOfMilestone(m) {
  if (m.status === 'achieved') return 'done';
  if (m.status === 'dropped') return 'dropped';
  return m.conditions.some((c) => c.met_on) ? 'doing' : 'todo';
}
export function stateOfGoal(g) {
  if (g.status === 'achieved') return 'done';
  if (g.status === 'dropped') return 'dropped';
  if (g.status === 'missed') return 'missed';
  if (g.recur) return 'recur';
  const list = Array.isArray(g.checklist) ? g.checklist : [];
  if ((g.checkins || []).length || list.some((x) => x.done_on)) return 'doing';
  // チェック項目の無い「達成したかどうか」の目標は、期間が始まっていれば進行中
  if (g.measure === 'check' && !list.length && startOf(g) <= today()) return 'doing';
  return 'todo';
}
export function stateOfWish(w) {
  if (w.status === 'achieved') return 'done';
  if (w.status === 'dropped') return 'dropped';
  if (w.status === 'on_hold') return 'hold';
  return w.funded > 0 || w.status === 'saving' ? 'doing' : 'todo';
}
export const STATE_LABEL = { done: '完了', doing: '進行中', todo: '未着手', hold: '保留', dropped: '中止', missed: '未達', recur: '継続' };

// BIG GOALS の集計。目標予算は「一回の目標」と「毎年の予算」を分けて合計する。
// 他の目標の予算に含める設定（included_in）がある目標と、やめた目標は合計に入れない（二重計上しない）。
export function wishTotals(list) {
  const act = list.filter((w) => w.status !== 'dropped');
  const counted = act.filter((w) => !w.included_in);
  const once = counted.filter((w) => w.amount_period !== 'year' && Number(w.target_amount) > 0);
  const yearly = counted.filter((w) => w.amount_period === 'year' && Number(w.target_amount) > 0);
  const sum = (a, f) => a.reduce((s, x) => s + (Number(f(x)) || 0), 0);
  const target = sum(once, (w) => w.target_amount);
  const fundedOnce = sum(once, (w) => Math.min(w.funded, w.target_amount));
  return {
    count: act.length, done: act.filter((w) => w.status === 'achieved').length,
    doing: act.filter((w) => stateOfWish(w) === 'doing').length, todo: act.filter((w) => stateOfWish(w) === 'todo').length,
    unset: act.filter((w) => !(Number(w.target_amount) > 0)).length, included: act.filter((w) => w.included_in).length,
    target, yearly: sum(yearly, (w) => w.target_amount), funded: sum(act, (w) => w.funded),
    rate: target > 0 ? Math.floor((fundedOnce / target) * 1000) / 10 : null,
  };
}

// 期間の開始日を REBUILD の決まりにそろえる（年=1/1、月=1日、週=月曜）
export function normalizeStart(type, s) {
  if (type === 'year') return `${String(s).slice(0, 4)}-01-01`;
  if (type === 'month') return `${String(s).slice(0, 7)}-01`;
  return weekStart(s);
}
export function periodLabel(g) {
  if (g.recur) return RECUR_LABEL[g.recur] || '繰り返し';
  if (g.start_date || g.end_date) {
    const f = (d) => { const [y, m, dd] = d.split('-').map(Number); return `${y}年${m}月${dd}日`; };
    return `${g.start_date ? f(g.start_date) : ''}〜${g.end_date ? f(g.end_date) : ''}`;
  }
  const s = String(g.period_start || '');
  if (g.period_type === 'year') return `${s.slice(0, 4)}年`;
  if (g.period_type === 'month') return `${s.slice(0, 4)}年${Number(s.slice(5, 7))}月`;
  const [y, m, d] = s.split('-').map(Number);
  const e = new Date(y, m - 1, d + 6);
  return `${m}/${d}〜${e.getMonth() + 1}/${e.getDate()}の週`;
}
// 期間の最終日（期限が近い順の並び替え用）
export function periodEnd(g) {
  if (g.recur) return null;
  if (g.end_date) return g.end_date;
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
  const row = { domain_code: 'LIFE', commitment: 'lifetime', target_age: null, due_date: null, priority: null, status: 'planned', achieved_on: null, actual_amount: null,
    milestone_id: null, image_id: null, memo: null, spec: null, sort: 0, archived_at: null, created_at: t, ...w, updated_at: t };
  if (!row.id) row.id = newId();
  delete row.funded; delete row.categoryName; delete row.imgSrc; delete row.specObj;
  if (row.status !== 'achieved') { row.achieved_on = null; row.actual_amount = null; }
  return saveRow('wishes', row);
}
// 一番の目標（1件だけ）。ほかの目標の印は外す
export async function setFeatured(list, wish) {
  for (const o of list) if (o.featured && o.id !== wish.id) await saveWish({ ...o, featured: false });
  return saveWish({ ...wish, featured: true });
}
// 写真を端末に保存（長辺1080pxのJPEGに縮小。外部には送らない）
export async function saveWishImage(wish, file) {
  const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('画像を読み込めませんでした')); i.src = url; });
  const k = Math.min(1, 1080 / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
  const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
  cv.getContext('2d').drawImage(img, 0, 0, w, hh);
  const id = newId();
  await saveRow('media', { id, mime: 'image/jpeg', bytes: null, data_url: cv.toDataURL('image/jpeg', 0.85), width: w, height: hh });
  const saved = await saveWish({ ...wish, image_id: id });
  // 前に端末で設定した写真は消す（REBUILDから取り込んだ写真は残す）
  if (wish.image_id) { const old = (await rb.rows('media')).find((m) => m.id === wish.image_id); if (old?.data_url) await removeRow('media', old); }
  return saved;
}

// 積み立て（REBUILD の wish_allocations と同じ形。deposit=積み立て、withdraw=取り崩し）
export async function saveAllocation(wish, { date, kind, amount, note }) {
  const amt = Math.round(Math.abs(amount)) * (kind === 'deposit' ? 1 : -1);
  return saveRow('wish_allocations', { id: newId(), wish_id: wish.id, date, kind, amount: amt, note: note || null });
}
// 繰り返しの目標：今の期間のチェックを保存（goal_checkins に1期間1件。value=チェックした数）
export async function saveRecurCheck(goal, ids) {
  const { key, row } = recurDone(goal);
  return saveRow('goal_checkins', { ...(row || { id: newId(), goal_id: goal.id, date: key, source: 'manual' }), value: ids.length, done_ids: ids, note: null });
}
