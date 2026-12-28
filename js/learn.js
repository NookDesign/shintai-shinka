// 自己投資 — 今日の学び（v0.30.0）：1日1つ、図・イラスト付きの短い教材と、その日のニュース。
// 教材：learn/lessons.json（最初から入っている分）と learn/daily.json（毎日自動で足される分。day の日に出る）。
// 記録：rebuild ストアの表 learn_progress（id＝教材ID、read_at 学習済み・done_at 実践済み・fav・note 考えた答え）。端末の同期の対象。
// ニュース：カレンダー受信API（Cloudflare Worker）の GET /news から見出しとリンクだけ受け取り、この端末に一時保存する。
import { rows, saveRow } from './rebuild.js';
import { today, daysBetween, addDays } from './util.js';
import { getPrefs } from './calendarSync.js';

const EPOCH = '2026-12-28'; // この日を1日目として並びを決める（全ての端末で同じ教材になる）。並びが変わるので lessons.json の件数・順番は変えず、新しい教材は daily.json に足す
const TABLE = 'learn_progress';
const readJson = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`教材を読み込めませんでした（${r.status}）`); return r.json(); };
const okLesson = (x) => x && x.id && x.title && x.cat && Array.isArray(x.points);

let cache = null, cacheAt = 0;
export async function loadLessons() {
  if (cache && Date.now() - cacheAt < 10 * 60000) return cache;
  const [base, daily] = await Promise.all([readJson('./learn/lessons.json'), readJson('./learn/daily.json').catch(() => [])]);
  cache = { base: base.filter(okLesson), daily: (Array.isArray(daily) ? daily : []).filter((x) => okLesson(x) && /^\d{4}-\d{2}-\d{2}$/.test(x.day || '')) };
  cacheAt = Date.now();
  return cache;
}

// 決まった種から作る乱数（同じ日なら、どの端末でも同じ順番になる）
const rng = (seed) => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
// 1周分の並び：全部を1回ずつ。同じ分野が続かないように、残りの多い分野から選ぶ
function order(list, cycle) {
  const rnd = rng(7919 * (cycle + 1)), by = {}, out = [];
  list.forEach((x) => (by[x.cat] ||= []).push(x));
  Object.values(by).forEach((a) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } });
  let last = '';
  while (out.length < list.length) {
    const cs = Object.keys(by).filter((c) => by[c].length), left = list.length - out.length;
    const must = cs.find((c) => c !== last && by[c].length * 2 > left); // 1つの分野だけが最後に残らないようにする
    const pool = cs.filter((c) => c !== last);
    let c = must;
    if (!c) { const use = pool.length ? pool : cs; let r = rnd() * use.reduce((a, k) => a + by[k].length, 0); c = use.find((k) => (r -= by[k].length) < 0) || use[0]; }
    out.push(by[c].pop()); last = c;
  }
  return out;
}
export function lessonFor(data, day) {
  const d = data.daily.find((x) => x.day === day);
  if (d) return d;
  const list = data.base, n = Math.max(0, daysBetween(EPOCH, day));
  if (!list.length) return null;
  return order(list, Math.floor(n / list.length))[n % list.length];
}
// これまでに出た教材（新しい順）。まだ出ていない教材は先に見せない
export function pastLessons(data, day = today()) {
  const out = [], seen = new Set();
  for (let d = day, i = 0; d >= EPOCH && i < 400; d = addDays(d, -1), i++) { const x = lessonFor(data, d); if (x && !seen.has(x.id)) { seen.add(x.id); out.push({ day: d, lesson: x }); } }
  return out;
}

export async function progressMap() { return Object.fromEntries((await rows(TABLE)).map((r) => [r.id, r])); }
export async function saveProgress(id, patch) { const cur = (await rows(TABLE)).find((r) => r.id === id) || { id }; return saveRow(TABLE, { ...cur, ...patch }); }

// ---------- ニュース ----------
export const NEWS_CATS = [['biz', 'ビジネス'], ['money', 'お金・経済'], ['ai', 'AI・IT'], ['used', '古着・ロレックス']];
const NEWS_KEY = 'learnNews', FRESH = 30 * 60000;
const readNews = () => { try { const v = JSON.parse(localStorage.getItem(NEWS_KEY) || 'null'); return Array.isArray(v?.items) ? v : null; } catch (_) { return null; } };
export const cachedNews = readNews;
// 戻り値 { at, items } または { need: true }（受信APIが未設定）。取得できない時は前回の分に stale を付けて返す
export async function loadNews({ force = false } = {}) {
  const old = readNews();
  if (!force && old && Date.now() - new Date(old.at).getTime() < FRESH) return old;
  const { inbox } = await getPrefs();
  if (!inbox?.url || !inbox?.token) return old ? { ...old, stale: true } : { need: true, items: [] };
  try {
    const r = await fetch(`${new URL(/^https?:/.test(inbox.url) ? inbox.url : `https://${inbox.url}`).origin}/news`, { cache: 'no-store', headers: { Authorization: `Bearer ${inbox.token}` }, signal: AbortSignal.timeout?.(20000) });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j?.ok || !j.items?.length) throw new Error(`ニュースを取得できませんでした（${r.status}）`);
    const v = { at: j.at, items: j.items.filter((x) => /^https:\/\//.test(x.link || '')) };
    try { localStorage.setItem(NEWS_KEY, JSON.stringify(v)); } catch (_) { /* 容量不足：表示だけする */ }
    return v;
  } catch (e) { console.warn(e); return old ? { ...old, stale: true } : { error: true, items: [] }; }
}
// その日の教材に関係する見出しを1つ（見出しに kw が入っているものだけ。無ければ出さない）
export function relatedNews(lesson, items) {
  const kws = (lesson.kw || []).filter((k) => k.length >= 2);
  let best = null;
  for (const n of items) { const s = kws.filter((k) => n.title.toLowerCase().includes(k.toLowerCase())).length; if (s && (!best || s > best.s || (s === best.s && n.at > best.n.at))) best = { s, n }; }
  return best?.n || null;
}
