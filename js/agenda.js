// 自己投資 — 予定のまとめ（面談・アプリの予定・Taska/カレンダー）を1つの一覧にする（読むだけ。保存はしない）
// ホームの「今日の予定」、時間管理の「今日」「予定」、事業管理の「面談記録」が同じ一覧を使う。
// ・plans … 日付が決まっている予定（目立たせて表示する）
// ・todo  … 期限が書いていないTaskaのタスク（当日扱い）と、予定ではない完了記録
// 同じ予定が複数の場所にある時は1件にまとめる（面談 ＞ アプリの予定 ＞ Taska の順に優先し、完了の状態は引き継ぐ）。
import { rows } from './rebuild.js';
import { getSetting } from './db.js';
import { today } from './util.js';
import { loadEvents, isTaskaDoneLog, normTitle, classify, catOf, isStale } from './calendarSync.js';
import { eventsBetween } from './views/time.js';

const MEET = 'meet';
const pad = (n) => String(n).padStart(2, '0');
// 1日は5時から（0:00〜4:59 は前日の続き）として並べる。24:00以降の書き方（25:30）にも対応
export const dayMin = (t) => { const m = /(\d{1,2}):(\d{2})/.exec(t || ''); if (!m) return null; const v = Number(m[1]) * 60 + Number(m[2]); return v < 300 ? v + 1440 : v; };
// 23:59 は「24時」の代わりに入れている時刻（本人のルール、2026-12-22。Taska に 24:00 が無いため）なので、画面では 24:00 と出す。保存データは変えない
export const clock = (t) => { if (t === '23:59' || t === '24:00') return '24:00'; const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); if (!m) return t || ''; const hh = Number(m[1]); return hh >= 24 ? `翌${hh - 24}:${m[2]}` : `${hh}:${m[2]}`; };
const bare = (s) => normTitle(s).replace(/(さん|様|くん|ちゃん)$/, '');

// タスク名から面談の相手を取り出す（登録済みの相手の名前 → （ ）の中 の順。分からなければ空のまま）
export function personOf(title, people = []) {
  const n = normTitle(title);
  const hit = people.find((p) => bare(p) && n.includes(bare(p)));
  if (hit) return hit;
  const m = /[（(]([^）)]+)[）)]/.exec(title || '');
  return m ? m[1].trim() : '';
}

// 相手の名前を除いた予定名（「打ち合わせ（山下さん）」→「打ち合わせ」）
export const topicOf = (p) => p.title.replace(/[（(][^）)]*[）)]/g, '').replace(p.with || '', '').trim();

function fromTaska(x) {
  const rem = x.kind === 'reminder';
  const when = rem && x.due ? x.due : x.start; // 完了済みでも、もとの予定の日時に置く
  const time = when.length > 10 ? when.slice(11, 16) : null;
  // リマインダーの 0:00 は「その日のうち」の意味で入る時刻なので、時刻の予定としては並べない（元の時刻は補足に出す）
  const dayOnly = !time || (rem && time === '00:00');
  const end = !rem && x.end && x.end.length > 10 && x.end > x.start ? x.end.slice(11, 16) : null;
  return {
    src: 'taska', id: `cal:${x.id}`, date: when.slice(0, 10), t: dayOnly ? null : time === '23:59' ? '24:00' : time, e: end, midnight: rem && time === '23:59',
    title: x.title, cat: x.cat, done: x.status === 'done', ref: x,
    todo: !!x.due_assumed || isTaskaDoneLog(x) || (rem && !x.due),
  };
}

// 期間のあるタスク：本人ルール（2026-12-27）。Taska のタスク名かメモに「〜1/26」「1/26まで」と書くと、期限の日から書いた日まで毎日出し、「1/24〜1/26」と表示する。
// 繰り返しの設定はショートカットから読めないため、書いてある日付だけを使う（推測で期間を作らない）
// 書き方：「大阪 1/24〜1/26」「大阪 〜1/26」「大阪 1/26まで」（開始日を書いた時はその日から）
const RANGE_RE = /\s*(?:(\d{1,2})\/(\d{1,2})\s*)?(?:[〜~～]\s*(\d{1,2})\/(\d{1,2})(?:まで)?|(\d{1,2})\/(\d{1,2})\s*まで)\s*$/;
const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export function rangeOf(x, startDate) {
  for (const src of [x.title, x.notes]) {
    const m = RANGE_RE.exec(String(src || '').trim());
    if (!m) continue;
    const mo = Number(m[3] || m[5]), da = Number(m[4] || m[6]);
    if (!(mo >= 1 && mo <= 12 && da >= 1 && da <= 31)) continue;
    if (m[1] && !m[5]) { // 開始日も書いてある：期限の日にいちばん近い年のその日から
      const sm = Number(m[1]), sd = Number(m[2]);
      if (!(sm >= 1 && sm <= 12 && sd >= 1 && sd <= 31)) continue;
      const by = Number(startDate.slice(0, 4)), base = new Date(`${startDate}T00:00`);
      const c = [by - 1, by, by + 1].map((yy) => new Date(yy, sm - 1, sd)).reduce((a, b) => (Math.abs(b - base) < Math.abs(a - base) ? b : a));
      startDate = `${c.getFullYear()}-${String(sm).padStart(2, '0')}-${String(sd).padStart(2, '0')}`;
    }
    let y = Number(startDate.slice(0, 4));
    let end = `${y}-${String(mo).padStart(2, '0')}-${String(da).padStart(2, '0')}`;
    if (end < startDate) end = `${y + 1}${end.slice(4)}`; // 年をまたぐ（12/30〜1/2）
    const days = Math.round((new Date(`${end}T00:00`) - new Date(`${startDate}T00:00`)) / 86400000);
    if (days < 1 || days > 62) continue;
    return { start: startDate, end, days, title: src === x.title ? x.title.replace(RANGE_RE, '').trim() || x.title : x.title };
  }
  return null;
}
function expandRange(p) {
  const r = p.todo ? null : rangeOf(p.ref, p.date);
  if (!r) return [p];
  const out = [], label = `${md(r.start)}〜${md(r.end)}`, now = Date.now(), realDone = p.ref.status === 'done' && !p.ref.auto_done;
  for (let i = 0; i <= r.days; i++) {
    const d = new Date(`${r.start}T00:00`); d.setDate(d.getDate() + i);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ ...p, id: `${p.id}:${date}`, date, title: r.title, range: label, t: date === p.date ? p.t : null, e: date === p.date ? p.e : null, done: realDone || d.getTime() + 86400000 <= now });
  }
  return out;
}

export async function loadAgenda() {
  const [{ list, prefs }, events, meetings, life] = await Promise.all([loadEvents(), rows('events'), getSetting('meetings', []), getSetting('lifePlan', null)]);
  const people = [...new Set([...(life?.people || []), ...meetings.map((m) => m.with)].filter(Boolean))];
  return { taska: list.map(fromTaska).flatMap(expandRange), events, meetings, prefs, people, lastSyncAt: prefs.lastSyncAt, stale: isStale(prefs) };
}

// 同じ予定か：Taska から登録した面談（calId）、同じタスク名、または「面談」で相手の名前が一致
function same(a, b) {
  if (a.src === 'meet' && b.src === 'taska') return a.ref.calId === b.ref.id || (b.cat === MEET && !!bare(a.ref.with) && normTitle(b.title).includes(bare(a.ref.with)));
  if (a.src === 'taska' && b.src === 'taska' && a.ref.kind === b.ref.kind) return false; // 同じ種類どうしは別の予定
  const n = normTitle(a.title);
  return !!n && n === normTitle(b.title);
}

export function agendaBetween(ag, from, to) {
  const inR = (x) => x.date >= from && x.date <= to;
  const meets = ag.meetings.filter(inR).map((m) => ({ src: 'meet', id: m.id, date: m.date, t: m.start || null, e: m.end || null, title: m.title ? `${m.with}・${m.title}` : `${m.with || ''} 面談`.trim(), cat: MEET, done: false, ref: m, with: m.with }));
  const evs = eventsBetween(ag.events, from, to).map((e) => ({ src: 'event', id: e.id, date: e.date, t: e.start_time || null, e: e.end_time || null, title: e.title, cat: classify({ title: e.title, calendar: '' }, ag.prefs).cat, done: false, ref: ag.events.find((x) => x.id === e.id) }));
  const tk = ag.taska.filter(inR).map((x) => ({ ...x })); // まとめる時に時刻などを書き足すので、元のデータは複製して使う
  // リマインダーを先に置き、同じ名前のカレンダーの予定から時刻だけ受け取る
  const plans = [];
  for (const x of [...meets, ...evs, ...tk.filter((y) => !y.todo).sort((a, b) => (b.ref.kind === 'reminder') - (a.ref.kind === 'reminder'))]) {
    const o = x.src === 'meet' ? null : plans.find((p) => p.date === x.date && !(p.merged || []).includes(x.ref.kind || x.src) && same(p, x));
    if (!o) { plans.push(x); continue; }
    o.done = o.done || x.done; (o.merged ||= []).push(x.ref.kind || x.src);
    if ((!o.t || o.midnight) && x.t && !x.midnight) { o.t = x.t; o.e = x.e; o.midnight = false; } // カレンダー側に具体的な時刻があればそちらを使う
    if (x.src === 'taska') o.taska = x.ref;
  }
  const t0 = today(), now = Date.now();
  // 終わりの実際の日時（日付＋時刻で比べる。深夜0時〜5時に開いても、同じ日の早朝の予定を「過ぎた」と判定しない）
  const realMin = (t) => { const m = /(\d{1,2}):(\d{2})/.exec(t || ''); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
  const endAt = (p) => {
    const s = realMin(p.t); let e = realMin(p.e) ?? s;
    if (e === null) return null;
    if (s !== null && e < s) e += 1440; // 23:00〜1:00 のように日をまたぐ
    return new Date(`${p.date}T00:00`).getTime() + e * 60000;
  };
  for (const p of plans) {
    const end = endAt(p);
    p.sort = p.t ? dayMin(p.t) : -1;
    p.state = p.done ? 'done' : end === null ? (p.date < t0 ? 'past' : 'plan') : end <= now ? 'past' : 'plan';
    p.color = p.cat === 'none' ? '#78BDE8' : p.cat === 'work' ? '#A6B3C5' : catOf(p.cat)[2]; // 本業の色は枠・時刻には暗いため明るくする
    p.meet = p.cat === MEET;
    if (p.meet && p.with === undefined) p.with = personOf(p.title, ag.people);
  }
  plans.sort((a, b) => a.date.localeCompare(b.date) || a.sort - b.sort);
  return { plans, todo: tk.filter((y) => y.todo).map((y) => y.ref) };
}
export const agendaOn = (ag, date) => agendaBetween(ag, date, date);
export const syncText = (iso) => { if (!iso) return 'まだ同期していません'; const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
