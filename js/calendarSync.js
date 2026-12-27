// 自己投資 — Appleカレンダー（Taska の実行記録）の取り込み
// 流れ：Taska → Appleカレンダー → （iPhone のショートカット「カレンダーの予定を検索」でコピー、または .ics ファイル）→ 自己投資
// ・Webアプリ（PWA）からは EventKit を直接使えないため、Apple 標準のショートカットで読み取った内容を貼り付けて取り込む。
// ・片方向。カレンダーや Taska の元データは一切変更しない（このファイルに書き込み処理はない）。
// ・保存先は rebuild ストアの表 cal_events（新しいストア・DB変更なし）。1つの予定＝1行。同じ予定は何度取り込んでも1行。
// ・取得できない項目（識別子・終了時刻など）は推測で埋めない。所要時間は終了が開始より後の時だけ計算する。
// ・カレンダーの記録は「参考」。事業作業・筋トレ・学習など各画面の実績の合計には足さない（二重計上しない）。
import * as db from './db.js';
import { rows, saveRow } from './rebuild.js';
import { today, addDays, weekStart, dayOf } from './util.js';

export const TABLE = 'cal_events';
// 色分け（本人決定 2026-12-27 C案）：人＝黄、移動＝青、遠出・期間＝紫、お金・買い物＝コーラル、その他＝灰。完了は緑の✓
export const CATS = [
  ['meet', '人・面談', '#F3B95F'], ['move', '移動', '#4F8DF5'], ['trip', '遠出・期間', '#A855F7'], ['money', 'お金・買い物', '#F28B82'],
  ['work', '本業', '#5F7590'], ['biz', '事業作業', '#62A8DC'], ['train', '筋トレ', '#78BDE8'], ['learn', '読書・学習', '#2DD4BF'],
  ['other', 'その他', '#94A3B8'], ['none', '未分類', '#94A3B8'],
];
// 色の自動分け（ルール・手動の分類が無い時）。人の名前（さん・様など）は何より先に「人・面談」
const PERSON_RE = /(さん|様|くん|ちゃん|先生)(?![a-zA-Z])/;
const AUTO_CATS = [
  ['move', /夜行バス|高速バス|バス|電車|新幹線|飛行機|フェリー|移動|通勤|タクシー|便/],
  ['money', /支払|払い|振込|振り込|購入|買い|入金|引き落と|返済|到着|届く|受け取|請求|家賃|発送/],
  ['trip', /旅行|帰省|遠征|出張|遠出|\d{1,2}\/\d{1,2}\s*[〜~～]|[〜~～]\s*\d{1,2}\/\d{1,2}|\d{1,2}\/\d{1,2}\s*まで/],
];
export const catOf = (id) => CATS.find((c) => c[0] === id) || CATS[CATS.length - 1];
// 初期の分類ルール（キーワードがタスク名に含まれていたら分類。本人が画面で自由に変更・削除できる）
const DEFAULT_RULES = [
  { kw: '本業', cat: 'work' }, { kw: '出勤', cat: 'work' }, { kw: 'シフト', cat: 'work' },
  { kw: '事業', cat: 'biz' }, { kw: 'メルカリ', cat: 'biz' }, { kw: '出品', cat: 'biz' }, { kw: '仕入', cat: 'biz' },
  { kw: '筋トレ', cat: 'train' }, { kw: 'ジム', cat: 'train' }, { kw: 'トレーニング', cat: 'train' },
  { kw: '読書', cat: 'learn' }, { kw: '勉強', cat: 'learn' }, { kw: '学習', cat: 'learn' }, { kw: 'Audible', cat: 'learn' },
  { kw: '面談', cat: 'meet' }, { kw: '打合', cat: 'meet' }, { kw: '打ち合', cat: 'meet' }, { kw: 'ミーティング', cat: 'meet' },
  { kw: '移動', cat: 'move' }, { kw: '通勤', cat: 'move' },
];
// カレンダーの種類：done＝完了タスクの記録（Taska）、plan＝予定、skip＝取り込まない
export const CAL_TYPES = [['done', '完了タスク（実績）'], ['plan', '予定'], ['skip', '取り込まない']];
// タスク名にこの印が入っていれば、どのカレンダーでも「実績」として扱う（印は設定で追加・変更できる）
const DEFAULT_MARKS = ['✓', '✔', '☑', '✅', '[x]', '【完了】'];

export async function getPrefs() {
  const p = await db.getSetting('calSync', null);
  return { lastSyncAt: null, lastSource: null, calendars: {}, rules: DEFAULT_RULES, doneMarks: DEFAULT_MARKS, history: [], ...(p || {}) };
}
export const savePrefs = (p) => db.setSetting('calSync', p);

// ---------- 日付の読み取り ----------
const pad = (n) => String(n).padStart(2, '0');
// 取り込んだ1件が属する日付（5:00〜29:00 区切り）。保存する date は届いた暦の日付のままで、画面に出す時だけ直す。
// リマインダーの 0:00 は「その日のうち」の意味で入る時刻なので動かさない（本人ルール、js/agenda.js と同じ）
const dayDate = (r) => (r.all_day || r.start.length <= 10 || (r.kind === 'reminder' && r.start.slice(11, 16) === '00:00') ? r.date : dayOf(r.start));
const DAY_END = 29 * 3600000; // その日の 0:00 から、1日の終わり（29:00）まで
const localStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
// 戻り値 { at: 'YYYY-MM-DDTHH:MM'（端末の時刻）| 'YYYY-MM-DD'（日付だけ）, dateOnly }
// ショートカットは近い日付を「今日 23:59」「昨日 0:18」「月曜日 20:21」のように相対表記で書き出すため、送った時刻（base）を基準に日付へ直す。
// dir：曜日だけの時の向き（-1＝過去の直近、1＝今後の直近、0＝近い方）
const REL = { 今日: 0, 本日: 0, today: 0, 明日: 1, tomorrow: 1, 昨日: -1, yesterday: -1, 明後日: 2, あさって: 2, 一昨日: -2, おととい: -2 };
const WD = { 日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6, sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
function relativeDate(s, base, dir) {
  const m = s.match(/^(今日|本日|明日|昨日|明後日|あさって|一昨日|おととい|today|tomorrow|yesterday|([日月火水木金土])曜日?|(sunday|monday|tuesday|wednesday|thursday|friday|saturday))(?:\s*(?:at|、|,)?\s*)(.*)$/i);
  if (!m) return null;
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  const k = m[1].toLowerCase();
  if (k in REL || m[1] in REL) d.setDate(d.getDate() + (REL[m[1]] ?? REL[k]));
  else {
    const w = WD[m[2] || k]; let diff = w - d.getDay();
    if (dir < 0) { if (diff > 0) diff -= 7; } else if (dir > 0) { if (diff < 0) diff += 7; } else if (diff > 3) diff -= 7; else if (diff < -3) diff += 7;
    d.setDate(d.getDate() + diff);
  }
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const rest = m[4].trim();
  if (!rest) return { at: date, dateOnly: true };
  const t = parseWhen(`${date.replace(/-/g, '/')} ${rest}`);
  return t && !t.dateOnly ? t : { at: date, dateOnly: true };
}
export function parseWhen(v, base = new Date(), dir = 0) {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().replace(/\u202f|\u00a0/g, ' ');
  const rel = relativeDate(s, base, dir);
  if (rel) return rel;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return { at: s, dateOnly: true };
  // ISO 8601（タイムゾーン付きは端末の時刻に直す）
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}/.test(s)) {
    if (/(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const d = new Date(s.replace(' ', 'T')); if (!isNaN(d)) return { at: localStr(d), dateOnly: false }; }
    m = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})/);
    return { at: `${m[1]}-${m[2]}-${m[3]}T${pad(m[4])}:${m[5]}`, dateOnly: false };
  }
  // 2026/12/21 7:05、2026年12月21日 7:05、2026年12月21日 午後7:05
  m = s.replace(/[（(][日月火水木金土][)）]/g, ' ').replace(/(\d{1,2})時(\d{1,2})分?/, '$1:$2').replace(/(\d{1,2})時/, '$1:00')
    .match(/^(\d{4})[/年.-]\s*(\d{1,2})[/月.-]\s*(\d{1,2})日?(?:\s*(?:(午前|午後)\s*)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?)?/i);
  if (m) {
    const date = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
    if (m[5] === undefined) return { at: date, dateOnly: true };
    let hh = Number(m[5]);
    const ap = (m[4] || m[7] || '').toUpperCase();
    if ((ap === '午後' || ap === 'PM') && hh < 12) hh += 12;
    if ((ap === '午前' || ap === 'AM') && hh === 12) hh = 0;
    return { at: `${date}T${pad(hh)}:${m[6]}`, dateOnly: false };
  }
  // 年なし：12月22日 23:59、12/22 23:59（年は基準日にいちばん近いものを使う）
  m = s.replace(/[（(][日月火水木金土][)）]/g, ' ').replace(/(\d{1,2})時(\d{1,2})分?/, '$1:$2').replace(/(\d{1,2})時/, '$1:00')
    .match(/^(\d{1,2})[/月]\s*(\d{1,2})日?(?:\s*(?:(午前|午後)\s*)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)?)?$/i);
  if (m && Number(m[1]) >= 1 && Number(m[1]) <= 12) {
    const by = base.getFullYear();
    const cand = [by - 1, by, by + 1].map((y) => new Date(y, Number(m[1]) - 1, Number(m[2])));
    const best = cand.reduce((a, c) => (Math.abs(c - base) < Math.abs(a - base) ? c : a));
    const date = `${best.getFullYear()}-${pad(m[1])}-${pad(m[2])}`;
    if (m[4] === undefined) return { at: date, dateOnly: true };
    let hh = Number(m[4]); const ap = (m[3] || m[6] || '').toUpperCase();
    if ((ap === '午後' || ap === 'PM') && hh < 12) hh += 12;
    if ((ap === '午前' || ap === 'AM') && hh === 12) hh = 0;
    return { at: `${date}T${pad(hh)}:${m[5]}`, dateOnly: false };
  }
  // 英語表記など（Dec 21, 2026 at 7:05 AM）
  const d = new Date(s.replace(/\bat\b/, ''));
  if (!isNaN(d)) return { at: localStr(d), dateOnly: false };
  return null;
}
const toDate = (at) => (at.length === 10 ? new Date(`${at}T00:00`) : new Date(at));
const truthy = (v) => v === true || v === 1 || /^(true|yes|はい|1|オン)$/i.test(String(v ?? '').trim());

// ---------- 取り込み内容の読み取り ----------
// ショートカットの出力：辞書のJSON（配列、1行に1つ、または続けて並んだもの）。キーは英語・日本語どちらでも可
const KEYS = {
  title: ['title', 'タイトル', 'name', 'タスク名', 'summary'], start: ['start', '開始日', '開始', 'startDate', '開始日時'],
  end: ['end', '終了日', '終了', 'endDate', '終了日時'], allDay: ['allDay', '終日', 'isAllDay'], calendar: ['calendar', 'カレンダー'],
  location: ['location', '場所'], notes: ['notes', 'メモ', 'note', 'description'], uid: ['uid', 'id', 'identifier', '識別子'], url: ['url', 'URL'],
  // リマインダー（Taska はリマインダーに保存する）：期限・完了したか・完了日時・リスト名
  due: ['due', '期限日', '期限', 'dueDate'], completed: ['completed', '完了', 'isCompleted', '完了しています', '完了済み'], completedAt: ['completedAt', '完了日', 'completionDate', '完了日時'], list: ['list', 'リスト'], kind: ['kind', '種類'],
};
const pick = (o, k) => { for (const n of KEYS[k]) if (o[n] !== undefined && o[n] !== null && String(o[n]).trim() !== '') return o[n]; return null; };

function jsonObjects(text) {
  const t = text.trim();
  try { const j = JSON.parse(t); return Array.isArray(j) ? j.flat(2) : (Array.isArray(j?.events) ? j.events : [j]); } catch (_) { /* 続けて並んだ形を1つずつ読む */ }
  const out = []; let depth = 0, start = -1, inStr = false, escp = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (escp) escp = false; else if (ch === '\\') escp = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') { if (depth++ === 0) start = i; }
    else if (ch === '}' && depth > 0 && --depth === 0) { try { out.push(JSON.parse(t.slice(start, i + 1))); } catch (_) { /* 壊れた1件は飛ばす */ } }
  }
  return out;
}

// .ics（iCalendar）。繰り返し予定（RRULE）は展開せず、最初の回だけを取り込む
function icsEvents(text) {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = []; let cur = null, calName = null;
  const unesc = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');
  const icsTime = (params, v) => {
    if (/VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(v)) return `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`;
    const m = v.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
    if (!m) return v;
    return m[7] ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00Z` : `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`;
  };
  for (const ln of lines) {
    const i = ln.indexOf(':'); if (i < 0) continue;
    const [name, ...ps] = ln.slice(0, i).split(';'); const params = ps.join(';'); const v = ln.slice(i + 1);
    const N = name.toUpperCase();
    if (N === 'X-WR-CALNAME') calName = unesc(v);
    else if (N === 'BEGIN' && v === 'VEVENT') cur = { _ics: true };
    else if (N === 'END' && v === 'VEVENT' && cur) { out.push(cur); cur = null; }
    else if (cur) {
      if (N === 'SUMMARY') cur.title = unesc(v);
      else if (N === 'DTSTART') { cur.start = icsTime(params, v); if (/VALUE=DATE(?!-)/.test(params) || /^\d{8}$/.test(v)) cur.allDay = true; }
      else if (N === 'DTEND') cur.end = icsTime(params, v);
      else if (N === 'LOCATION') cur.location = unesc(v);
      else if (N === 'DESCRIPTION') cur.notes = unesc(v);
      else if (N === 'UID') cur.uid = v;
      else if (N === 'RECURRENCE-ID') cur.rid = v;
      else if (N === 'STATUS' && v === 'CANCELLED') cur.cancelled = true;
      else if (N === 'URL') cur.url = v;
    }
  }
  return out.filter((e) => !e.cancelled).map((e) => ({ ...e, calendar: e.calendar || calName, uid: e.uid ? `${e.uid}${e.rid ? `@${e.rid}` : ''}` : null }));
}

// テキスト（またはファイルの中身）→ 正規化した予定の配列。読めなかった件数も返す
export function parseInput(text, fallbackCalendar = null, base = new Date()) {
  const isIcs = /BEGIN:VCALENDAR|BEGIN:VEVENT/.test(text);
  const raw = isIcs ? icsEvents(text) : jsonObjects(text);
  const items = [], samples = []; let skipped = 0, empty = 0, remLike = 0, remOpen = 0; const undated = [];
  const sigs = new Map(); // 届いた辞書のキーの組み合わせ（診断用）
  for (const o of raw) {
    if (!o || typeof o !== 'object') { skipped++; continue; }
    const ks = Object.keys(o); const sig = ks.join(',') || '（キーなし）'; sigs.set(sig, (sigs.get(sig) || 0) + 1);
    if (!ks.some((k) => o[k] !== null && o[k] !== undefined && String(o[k]).trim() !== '')) empty++;
    if (ks.some((k) => /^(due|completed|completedAt|list|期限|完了|リスト)$/i.test(k))) remLike++;
    // リマインダー：完了したものは完了日時を実行日時に、未完了は期限日を予定日に。期限も完了日も無いものは日付が無いので取り込まない
    if (String(pick(o, 'kind') || '').toLowerCase() === 'reminder' || pick(o, 'completed') !== null || pick(o, 'due') !== null || pick(o, 'list') !== null) {
      const title = pick(o, 'title'); const done = truthy(pick(o, 'completed'));
      let due = parseWhen(pick(o, 'due'), base, done ? -1 : 1); const cAt = done ? parseWhen(pick(o, 'completedAt'), base, -1) : null;
      // 本人ルール（2026-12-22）：期限が書いていない未完了タスクは「受け取った日（当日）まで」として扱う
      let assumed = false;
      if (!done && !due && title) { due = { at: dayOf(base), dateOnly: true }; assumed = true; if (undated.length < 40) undated.push(String(title).trim()); }
      const w = cAt || due;
      if (!title || !w) { skipped++; if (samples.length < 2) samples.push(JSON.stringify(o).slice(0, 200)); continue; }
      if (!done) remOpen++;
      const allDay = w.dateOnly;
      items.push({
        uid: null, kind: 'reminder', title: String(title).trim(), calendar: String(pick(o, 'list') || fallbackCalendar || 'リマインダー').trim(), all_day: allDay,
        start: w.at, end: null, date: w.at.slice(0, 10), time: allDay ? null : w.at.slice(11, 16), minutes: null,
        done, due: due ? due.at : null, completed_at: cAt ? cAt.at : null, due_assumed: assumed || undefined,
        location: null, notes: pick(o, 'notes') ? String(pick(o, 'notes')).trim() : null, url: pick(o, 'url') ? String(pick(o, 'url')) : null,
      });
      continue;
    }
    const title = pick(o, 'title'); const s = parseWhen(pick(o, 'start'), base, 0);
    if (!title || !s) { skipped++; if (samples.length < 2) samples.push(JSON.stringify(o).slice(0, 200)); continue; }
    const allDay = truthy(pick(o, 'allDay')) || s.dateOnly;
    let e = parseWhen(pick(o, 'end'), base, 0);
    if (e && allDay && e.at.length > 10) e = { at: e.at.slice(0, 10), dateOnly: true };
    const startAt = allDay ? s.at.slice(0, 10) : s.at;
    // 所要時間：終日でなく、終了が開始より後の時だけ（同じ時刻＝実行時刻だけの記録は時間を出さない）
    let minutes = null;
    if (!allDay && e && e.at.length > 10) { const diff = Math.round((toDate(e.at) - toDate(startAt)) / 60000); if (diff > 0 && diff <= 24 * 60) minutes = diff; }
    const calendar = String(pick(o, 'calendar') || fallbackCalendar || '（カレンダー名なし）').trim();
    const uid = pick(o, 'uid');
    items.push({
      uid: uid ? String(uid) : null, title: String(title).trim(), calendar, all_day: allDay,
      start: startAt, end: e ? e.at : null, date: startAt.slice(0, 10), time: allDay ? null : startAt.slice(11, 16), minutes,
      location: pick(o, 'location') ? String(pick(o, 'location')).trim() : null, notes: pick(o, 'notes') ? String(pick(o, 'notes')).trim() : null,
      url: pick(o, 'url') ? String(pick(o, 'url')) : null,
    });
  }
  return { items, skipped, samples, format: isIcs ? 'ics' : 'shortcut', total: raw.length, empty, remLike, remOpen, undated, sigs: [...sigs].slice(0, 4).map(([k, n]) => `${n}件：${k}`) };
}

// 重複を防ぐキー：識別子があればそれ、なければ「カレンダー＋開始日時＋タスク名」
// リマインダーは「リスト＋タスク名＋期限」（完了しても同じ1件のまま、予定→実績に変わる）
const keyOf = (x) => (x.uid ? `u:${x.uid}` : x.kind === 'reminder' ? `r:${x.calendar}|${x.title}|${x.due || x.completed_at}` : `k:${x.calendar}|${x.start}|${x.title}`);
const FIELDS = ['title', 'calendar', 'all_day', 'start', 'end', 'date', 'time', 'minutes', 'location', 'notes', 'url', 'kind', 'done', 'due', 'completed_at'];

// 取り込みの下見（まだ保存しない）
export async function preview(parsed, base = new Date()) {
  const cur = await rows(TABLE, { includeDeleted: true });
  const byId = new Map(cur.map((r) => [r.id, r]));
  const seen = new Set(); let add = 0, upd = 0, same = 0, dup = 0;
  for (const x of parsed.items) {
    const id = keyOf(x);
    if (seen.has(id)) { dup++; continue; }
    seen.add(id);
    const old = byId.get(id);
    if (!old || old.removed_at) add++; else if (FIELDS.some((f) => (old[f] ?? null) !== (x[f] ?? null))) upd++; else same++;
  }
  const { from, to } = rangeOf(parsed.items);
  const cals = [...new Set(parsed.items.map((x) => x.calendar))];
  const removed = cur.filter((r) => isGone(r, parsed, seen, base)).length;
  return { add, upd, same, dup, removed, from, to, calendars: cals, total: parsed.items.length };
}
// 削除の判定：今回送られてきた範囲で、前回あったのに今回無いものを「削除済み」にする（記録は消さない）
// ・リマインダー：ショートカットはリスト全体を送るので、そのリストにあって今回無いものはすべて対象
// ・カレンダー：カレンダーごとに、今回の最初の日〜送った日（base）まで（「過去◯日」の検索で、その日以降の予定は来ないため）
function isGone(r, parsed, seen, base) {
  if (r.removed_at || seen.has(r.id)) return false;
  const mine = parsed.items.filter((x) => x.calendar === r.calendar && (x.kind === 'reminder') === (r.kind === 'reminder'));
  if (!mine.length) return false;
  if (r.kind === 'reminder') return true;
  const from = mine.reduce((a, x) => (x.date < a ? x.date : a), mine[0].date);
  const last = mine.reduce((a, x) => (x.date > a ? x.date : a), mine[0].date);
  const bd = `${base.getFullYear()}-${pad(base.getMonth() + 1)}-${pad(base.getDate())}`;
  const to = last > bd ? last : bd;
  if (r.date < from || r.date > to) return false;
  // 送られてきた中に送信時刻より後の予定があれば、ショートカットは未来も検索している → 最後の日までの未来の予定も削除判定の対象
  const coversFuture = mine.some((x) => x.start > localStr(base));
  return coversFuture || r.date < bd || r.start <= localStr(base);
}
const rangeOf = (items) => (items.length ? { from: items.reduce((a, x) => (x.date < a ? x.date : a), items[0].date), to: items.reduce((a, x) => (x.date > a ? x.date : a), items[0].date) } : { from: null, to: null });

// 保存。取り込んだ期間（最初〜最後の日）で、同じカレンダーにあったのに今回見つからない予定は「カレンダーから削除」の印を付ける（消さない）
export async function importParsed(parsed, source, base = new Date()) {
  const now = new Date().toISOString();
  const cur = await rows(TABLE, { includeDeleted: true });
  const byId = new Map(cur.map((r) => [r.id, r]));
  const put = new Map();
  for (const x of parsed.items) {
    const id = keyOf(x);
    if (put.has(id)) continue;
    const old = byId.get(id);
    const row = { ...(old || { id, first_seen_at: now, cat_manual: null, created_at: now }), ...x, id, src: source, last_seen_at: now, removed_at: null, deleted_at: null };
    if (!old || old.removed_at || FIELDS.some((f) => (old[f] ?? null) !== (x[f] ?? null))) row.updated_at = now;
    put.set(id, row);
  }
  const { from, to } = rangeOf(parsed.items);
  const cals = new Set(parsed.items.map((x) => x.calendar));
  let removed = 0;
  const seenIds = new Set(put.keys());
  for (const r of cur) if (isGone(r, parsed, seenIds, base)) { put.set(r.id, { ...r, removed_at: now, updated_at: now }); removed++; }
  const idb = await db.openDB();
  await new Promise((resolve, reject) => {
    const tr = idb.transaction('rebuild', 'readwrite'); const st = tr.objectStore('rebuild');
    for (const r of put.values()) st.put({ key: `${TABLE}:${r.id}`, table: TABLE, row: r });
    tr.oncomplete = resolve; tr.onerror = () => reject(tr.error); tr.onabort = () => reject(tr.error);
  });
  const p = await getPrefs();
  // 新しく見つかったカレンダー：名前に Taska があれば「完了タスク」、それ以外は「予定」。終了時刻は初期設定では作業時間に使わない
  for (const c of cals) if (!p.calendars[c]) p.calendars[c] = { type: /taska/i.test(c) ? 'done' : 'plan', useDuration: false, cat: null, added_at: now };
  p.lastSyncAt = now; p.lastSource = source;
  p.history = [{ at: now, source, total: parsed.items.length, from, to, removed }, ...(p.history || [])].slice(0, 30);
  await savePrefs(p);
  window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild', table: TABLE } }));
  return { saved: put.size - removed, removed, from, to };
}

// 本人が1件ずつ直した分類・状態（再取り込みでも消えない）
export async function setManual(row, patch) {
  const cur = (await rows(TABLE, { includeDeleted: true })).find((r) => r.id === row.id); // 画面用に合成した値は保存しない
  if (!cur) return null;
  return saveRow(TABLE, { ...cur, ...patch });
}

// ---------- 分類と状態 ----------
export function classify(row, prefs) {
  if (row.cat_manual) return { cat: row.cat_manual, by: '手動' };
  const cal = prefs.calendars[row.calendar];
  if (PERSON_RE.test(row.title || '')) return { cat: 'meet', by: '人の名前' };
  for (const r of prefs.rules || []) if (r.kw && row.title.toLowerCase().includes(String(r.kw).toLowerCase())) return { cat: r.cat, by: `「${r.kw}」` };
  for (const [cat, re] of AUTO_CATS) if (re.test(row.title || '')) return { cat, by: '自動' };
  if (cal?.cat) return { cat: cal.cat, by: 'カレンダー' };
  return { cat: 'none', by: '' };
}
// 実績（完了したタスク）か予定か。未来の予定は必ず「予定」。完了記録のカレンダー（または ✓ の印）の過去分だけ「実績」
export function statusOf(row, prefs, now = new Date()) {
  // リマインダーは「完了したか」がそのまま分かる（完了＝実績、未完了＝予定。期限を過ぎた未完了は「予定・時刻経過」）
  const dueT = row.all_day ? new Date(toDate(row.start).getTime() + DAY_END) : toDate(row.start); // 終日は、その日が終わるまで「予定」
  // 本人ルール（2026-12-23）：自動で読み取った項目は、時刻（期限）を過ぎたら「完了」で終わらせる（autoDone で見分け、手動で「完了していない」に戻せる）
  if (row.kind === 'reminder') return row.status_manual || (row.done ? 'done' : dueT > now ? 'plan' : 'done');
  const startT = row.all_day ? dueT : toDate(row.end && row.end.length > 10 && row.end > row.start ? row.end : row.start); // 終わりの時刻を過ぎるまでは「予定」
  if (startT > now) return 'plan';
  if (row.status_manual) return row.status_manual;
  const type = prefs.calendars[row.calendar]?.type || 'plan';
  const marked = (prefs.doneMarks || []).some((m) => m && row.title.includes(m)) || TASKA_DONE_NOTE.test(row.notes || '');
  if (type === 'done' || marked) return 'done';
  return 'done'; // 予定のまま時刻が過ぎたもの：本人ルールで完了扱い（autoDone）
}
// 時刻を過ぎたので自動で完了にしたもの（Taska・カレンダーで完了が確認できていない）
export function autoDone(row, prefs, now = new Date()) {
  if (row.status_manual) return false;
  const dueT = row.all_day ? new Date(toDate(row.start).getTime() + DAY_END) : toDate(row.start);
  if (row.kind === 'reminder') return dueT <= now && !row.done;
  const endT = row.all_day ? dueT : toDate(row.end && row.end.length > 10 && row.end > row.start ? row.end : row.start);
  if (endT > now) return false;
  const type = prefs.calendars[row.calendar]?.type || 'plan';
  const marked = (prefs.doneMarks || []).some((m) => m && row.title.includes(m)) || TASKA_DONE_NOTE.test(row.notes || '');
  return !(type === 'done' || marked);
}
// 作業時間として使う分数：そのカレンダーで「終了時刻を作業時間に使う」をオンにした時だけ（Taska の終了時刻は実際の作業時間とは限らない）
// Taska はタスクを完了すると、カレンダーに「メモ：Taska タスク完了」の1分間の予定を作る（完了の記録）
const TASKA_DONE_NOTE = /Taska\s*タスク完了/;
const LOG_DAYS = 7; // 期限切れの未完了リマインダーに当てる完了記録：期限の何日後まで
export const normTitle = (t) => String(t || '').normalize('NFKC').replace(/^[\s\p{Extended_Pictographic}\uFE0F\u200D✓✔☑]+/u, '').replace(/\s+/g, '');
export const isTaskaDoneLog = (row) => row.kind !== 'reminder' && TASKA_DONE_NOTE.test(row.notes || '');
export const effMinutes = (row, prefs) => (prefs.calendars[row.calendar]?.useDuration && row.minutes ? row.minutes : null);
export const STATUS_LABEL = { done: '実績', plan: '予定', past: '予定（完了していない）' };

// 画面で使う一覧（取り込まないカレンダー・カレンダーから削除済みを除く）
export async function loadEvents() {
  const [all, prefs] = await Promise.all([rows(TABLE), getPrefs()]);
  const now = new Date();
  let list = all.filter((r) => !r.removed_at && prefs.calendars[r.calendar]?.type !== 'skip')
    .map((r) => ({ ...r, date: dayDate(r), ...classify(r, prefs), status: statusOf(r, prefs, now), auto_done: autoDone(r, prefs, now), effMin: effMinutes(r, prefs) }));
  list = mergeTaskaLogs(list, now).sort((a, b) => b.start.localeCompare(a.start));
  return { list, prefs, removedCount: all.filter((r) => r.removed_at).length };
}

// 同じタスクの「リマインダー」と「カレンダーの完了記録」を1件にまとめる（二重に数えない）。
// 同じタスク名で、完了記録の日時がリマインダーの完了日時（未完了なら期限）の前後3日以内なら同じタスクとみなし、
// リマインダー側を実績（完了日時＝完了記録の時刻）にして、完了記録の方は一覧から外す。
function mergeTaskaLogs(list, now = new Date()) {
  const logs = list.filter(isTaskaDoneLog);
  if (!logs.length) return list;
  const used = new Set(), T = (x) => toDate(x).getTime(), DAY = 86400000;
  // Taska の完了記録はタイトルの頭に「🎯 」が付くので、記号・絵文字・空白を除き、全角・半角の違い（（）と()など）もそろえて比べる
  const norm = normTitle;
  const pickLog = (r, ok) => {
    let best = null, bd = Infinity;
    for (const l of logs) { if (used.has(l.id) || norm(l.title) !== norm(r.title) || !ok(l)) continue; const d = Math.abs(T(l.start) - T(r.completed_at || r.due || r.start)); if (d < bd) { best = l; bd = d; } }
    if (best) used.add(best.id);
    return best;
  };
  const rems = list.filter((x) => x.kind === 'reminder' && !x.status_manual);
  const res = new Map();
  // ① 完了済みのリマインダー：完了日時の前後15分以内の完了記録を同じものとして1件に
  for (const r of rems.filter((x) => x.done && x.completed_at)) { const l = pickLog(r, (l) => Math.abs(T(l.start) - T(r.completed_at)) <= 15 * 60000); if (l) res.set(r.id, { ...r, log_id: l.id }); }
  // ② 期限を過ぎた未完了のリマインダー：期限の前日〜7日後の完了記録があれば実績に（期限前の未完了・これからの予定には使わない）。
  //    同じ名前の次のリマインダー（繰り返しタスクなど）の期限より後の記録は、そちらの分なので使わない
  // ②' 期限なし（当日扱い）の未完了タスク：同じ日の完了記録だけを当てる（前日の記録は前日の分）
  for (const r of rems.filter((x) => !x.done && x.due_assumed)) { const l = pickLog(r, (l) => l.date === r.due.slice(0, 10)); if (l) res.set(r.id, { ...r, status: 'done', auto_done: false, start: l.start, date: l.date, time: l.time, completed_at: l.start, by_log: true, log_id: l.id }); }
  const open = rems.filter((x) => !x.done && !x.due_assumed && x.due && T(x.due) <= now.getTime()).sort((a, b) => T(a.due) - T(b.due));
  for (const r of open) {
    const next = rems.filter((x) => x !== r && x.due && norm(x.title) === norm(r.title) && T(x.due) > T(r.due)).reduce((a, x) => Math.min(a, T(x.due)), Infinity);
    const l = pickLog(r, (l) => T(l.start) >= T(r.due) - DAY && T(l.start) <= Math.min(T(r.due) + LOG_DAYS * DAY, next));
    if (l) res.set(r.id, { ...r, status: 'done', auto_done: false, start: l.start, date: l.date, time: l.time, completed_at: l.start, by_log: true, log_id: l.id });
  }
  for (const r of open) if (!res.has(r.id)) { const c = logs.filter((l) => norm(l.title) === norm(r.title)).map((l) => l.start); if (c.length) res.set(r.id, { ...r, log_candidates: c }); }
  const out = list.filter((x) => !isTaskaDoneLog(x)).map((r) => res.get(r.id) || r);
  return [...out, ...logs.filter((l) => !used.has(l.id)).map((l) => ({ ...l, status: 'done' }))];
}

// 期間の集計（件数・時間はカテゴリ別、実績と予定を分ける。時間は所要時間が分かるものだけ）
export function summarize(list, from, to) {
  const xs = list.filter((x) => x.date >= from && x.date <= to);
  const z = () => ({ n: 0, min: 0, timed: 0 });
  const out = { done: z(), plan: z(), byCat: {} };
  for (const x of xs) {
    const k = x.status === 'done' ? 'done' : 'plan';
    const c = (out.byCat[x.cat] ||= { done: z(), plan: z() });
    for (const o of [out[k], c[k]]) { o.n++; if (x.effMin) { o.min += x.effMin; o.timed++; } }
  }
  return { ...out, items: xs };
}
export const periodOf = (kind, base = today()) => {
  if (kind === 'day') return { from: base, to: base };
  if (kind === 'week') { const f = weekStart(base); return { from: f, to: addDays(f, 6) }; }
  if (kind === 'month') { const [y, m] = base.split('-').map(Number); return { from: `${base.slice(0, 7)}-01`, to: `${base.slice(0, 7)}-${pad(new Date(y, m, 0).getDate())}` }; }
  return { from: `${base.slice(0, 4)}-01-01`, to: `${base.slice(0, 4)}-12-31` };
};
export const isStale = (prefs) => !prefs.lastSyncAt || Date.now() - new Date(prefs.lastSyncAt).getTime() > 24 * 3600 * 1000;

// ---------- 受信API（Cloudflare Workers 無料枠、server/calendar-inbox/worker.js）からの自動受信 ----------
// 設定は settings calSync.inbox { url, token }。合言葉（token）はこの端末とショートカット・受信APIにだけ置く。
export const newToken = () => Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => b.toString(16).padStart(2, '0')).join('');
const apiBase = (u) => String(u || '').trim().replace(/\/+$/, '');
async function api(inbox, method, path, body) {
  const r = await fetch(apiBase(inbox.url) + path, { method, cache: 'no-store', headers: { Authorization: `Bearer ${inbox.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch (_) { /* 応答が JSON でない */ }
  if (!r.ok || !j?.ok) throw new Error(r.status === 401 ? '合言葉が一致しません' : r.status === 500 && j?.error === 'not_configured' ? '受信APIの設定（KV・合言葉）が終わっていません' : `受信APIに接続できません（${r.status}）`);
  return j;
}
export async function testInbox(inbox) { await api(inbox, 'GET', '/ping'); return true; }

// 受信1回ごとの診断（何が何件届いて、何件読めたか）。設定 calSyncDiag に直近12回分を残す（中身はタイトルと日付の例だけ）
function diagOf(b, parsed) {
  const rem = parsed.items.filter((x) => x.kind === 'reminder'), ev = parsed.items.filter((x) => x.kind !== 'reminder');
  const t = today();
  const lines = String(b.text).split('\n').filter((l) => l.trim());
  return {
    at: b.at, bytes: String(b.text).length, lines: lines.length, reminders: rem.length, events: ev.length, skipped: parsed.skipped,
    lists: [...new Set(rem.map((x) => x.calendar))], cals: [...new Set(ev.map((x) => x.calendar))],
    listStats: Object.entries(rem.reduce((a, x) => { const o = (a[x.calendar] ||= { n: 0, latest: '' }); o.n++; if (!x.due_assumed && x.date > o.latest) o.latest = x.date; return a; }, {})).slice(0, 8).map(([k, v]) => `${k}：${v.n}件（最新 ${v.latest || 'なし'}）`),
    remFutureN: rem.filter((x) => x.date >= t).length,
    remFuture: rem.filter((x) => x.date >= t).map((x) => `${x.date} ${x.time || '終日'} ${x.title}${x.done ? '（完了）' : ''}`).slice(0, 5),
    remLatest: rem.filter((x) => !x.due_assumed).sort((a, c) => c.start.localeCompare(a.start)).slice(0, 2).map((x) => `${x.date} ${x.title}`),
    latestDate: rem.filter((x) => !x.due_assumed).map((x) => x.date).sort().pop() || null,
    skipSample: parsed.samples?.[0] || null, head: lines[0] ? lines[0].slice(0, 160) : '',
    tail: lines.slice(-4).map((l) => l.slice(0, 160)), // 届いた最後の4行（検索結果の並びの終わり＝新しいタスクの確認用）
    total: parsed.total, empty: parsed.empty, remLike: parsed.remLike, remOpen: parsed.remOpen, undated: parsed.undated, sigs: parsed.sigs,
  };
}
// 診断から「何が原因か」を1文で出す（推測ではなく、届いた中身だけで判定）
export function diagVerdict(d) {
  if (!d) return { ok: false, text: 'まだ受信していません。ショートカットを1回実行してから、このアプリを開いてください。' };
  if (!d.total && !d.reminders && !d.events) return { ok: false, text: `届いた内容から項目を1件も読めませんでした（${d.lines || 0}行）。送信の「本文」に「テキスト」が入っているか確認が必要です。` };
  if (d.empty) return { ok: false, text: `届いた${d.total}件のうち${d.empty}件は中身が空の辞書でした。辞書の値（タイトル・期限など）に、繰り返しの中の「繰り返し項目」が入っていません。` };
  if (!d.reminders && !d.remLike) return { ok: false, text: `届いたのはカレンダー${d.events}件だけで、リマインダー（Taskaのタスク）は1件も入っていません。ショートカットの送信内容に、リマインダー側の結果が含まれていません。` };
  if (!d.reminders && d.remLike) return { ok: false, text: `リマインダーらしい項目は${d.remLike}件届きましたが、タイトルか期限が空で読めませんでした。` };
  if (!d.remFuture?.length) {
    if (d.undated?.length) return { ok: false, text: `リマインダー${d.reminders}件は届きましたが、未完了のタスク（${d.undated.slice(0, 6).join('、')}${d.undated.length > 6 ? ' など' : ''}）は期限日が空で届いています。Taskaがリマインダーに期限日を入れていないため、日付が分かりません。` };
    if (d.remOpen === 0) return { ok: false, text: `リマインダー${d.reminders}件は届きましたが、すべて完了済みです。未完了のタスクが1件も含まれていません。` };
    if (d.remOpen > 0) return { ok: false, text: `リマインダー${d.reminders}件は届きましたが、未完了の${d.remOpen}件はどれも期限が今日より前です。` };
    return { ok: false, text: `リマインダー${d.reminders}件は届きましたが、今日以降のタスクが0件です。` };
  }
  const gap = d.latestDate ? Math.round((new Date(dayOf(d.at || Date.now())) - new Date(d.latestDate)) / 86400000) : null;
  const old = gap !== null && gap > 7 ? `ただし、期限・完了日のあるタスクは${d.latestDate.slice(5).replace('-', '/')}が最後です。それより後のタスクは、ショートカットの検索結果に入っていません。` : '';
  return { ok: !old, text: `リマインダー${d.reminders}件（今日以降${d.remFutureN ?? d.remFuture.length}件${d.undated?.length ? `、うち期限なし${d.undated.length}件は当日扱い` : ''}）とカレンダー${d.events}件を受け取りました。${old}` };
}
export async function saveDiag(d) { const old = (await db.getSetting('calSyncDiag', [])) || []; await db.setSetting('calSyncDiag', [d, ...old].slice(0, 12)); }
export { diagOf };
let pulling = null;
// 受信APIに届いている予定を取り込み、取り込めた分を受信API から消す。戻り値 { batches, saved, removed } または null（未設定）
export function pullInbox({ force = false } = {}) {
  if (pulling) return pulling;
  pulling = (async () => {
    const p = await getPrefs();
    const inbox = p.inbox;
    if (!inbox?.url || !inbox?.token) return null;
    if (!force && p.inboxStatus?.at && Date.now() - new Date(p.inboxStatus.at).getTime() < 60 * 1000) return null; // 1分以内の連続確認はしない
    const st = { at: new Date().toISOString(), ok: true, message: '', batches: 0, saved: 0, removed: 0 };
    const diag = [];
    // 複数の端末（iPhone・iPad）で受け取れるように：受け取った回はこの端末で「取り込み済み」として覚え、受信APIからは消さない。
    // 送られてくるのは毎回「全件」なので、種類（リマインダー／カレンダー）ごとに一番新しい回だけ受信APIに残し、それより古い回は消す。
    const seen = new Set(p.inboxSeen || []);
    try {
      for (let round = 0; round < 5; round++) {
        const j = await api(inbox, 'GET', '/pull');
        if (!j.batches.length) break;
        const rows = j.batches.slice().sort((a, c) => String(a.id).localeCompare(String(c.id))).map((b) => {
          const parsed = parseInput(b.text, null, b.at ? new Date(b.at) : new Date());
          const nr = parsed.items.filter((x) => x.kind === 'reminder').length, ne = parsed.items.length - nr;
          return { b, parsed, kind: !parsed.items.length ? 'empty' : nr && ne ? 'mix' : nr ? 'rem' : 'cal' };
        });
        for (const { b, parsed } of rows) {
          if (seen.has(b.id)) continue;
          diag.push(diagOf(b, parsed));
          st.skipped = (st.skipped || 0) + parsed.skipped;
          if (parsed.samples?.length && !st.skipSample) st.skipSample = parsed.samples[0];
          if (parsed.items.length) { const r = await importParsed(parsed, 'api', b.at ? new Date(b.at) : new Date()); st.saved += r.saved; st.removed += r.removed; }
          st.items = (st.items || 0) + parsed.items.length;
          if (!parsed.items.length) st.sample = String(b.text).slice(0, 300); // 読み取れなかった時の確認用（先頭だけ）
          st.batches++; seen.add(b.id);
        }
        const newest = {};
        for (const r of rows) if (r.kind !== 'empty') newest[r.kind] = r.b.id;
        const old = rows.filter((r) => newest[r.kind] !== r.b.id).map((r) => r.b.id);
        if (old.length) await api(inbox, 'POST', '/ack', { ids: old });
        if (!j.more || !old.length) break;
      }
      st.message = !st.batches ? '新しいデータはありません'
        : st.items ? `${st.batches}回分を受信し、予定 ${st.items}件を読み取りました${st.skipped ? `（日付が読めず除外 ${st.skipped}件）` : ''}${st.removed ? `（削除の反映 ${st.removed}件）` : ''}`
        : `${st.batches}回分を受信しましたが、読み取れる予定がありませんでした`;
      if (st.batches && !st.items) st.ok = false;
    } catch (e) { st.ok = false; st.message = e.message || '受信に失敗しました'; }
    if (diag.length) { const old = (await db.getSetting('calSyncDiag', [])) || []; await db.setSetting('calSyncDiag', [...diag.reverse(), ...old].slice(0, 12)); }
    const q = await getPrefs(); q.inboxStatus = st; q.inboxSeen = [...seen].slice(-200); if (st.ok) q.lastCheckAt = st.at; await savePrefs(q);
    if (st.batches) window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild', table: TABLE } }));
    return st;
  })().finally(() => { pulling = null; });
  return pulling;
}
