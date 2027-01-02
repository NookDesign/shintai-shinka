// 自己投資 — 恩返しする人（v0.36.0）：人物・記念日・思い出と感謝・恩返しの目標・お知らせの保存と計算（画面は views/people.js・views/notices.js）
// ・保存先は rebuild ストアの5つの表。people の id（person_id）で全部つなぐ。JSONバックアップと端末の同期に自動で含まれる。
// ・記念日は予定（events）へコピーしない。ホームと予定画面は agenda.js がここの occurrencesBetween を読んで表示するだけ。
// ・誕生日と出会った日の日付は people（基本情報）だけに持つ。記念日の一覧には自動で出し、anniversaries には通知などの設定だけを保存する。
// ・このリポジトリは公開のため、実在の人の情報をコード・初期データに書かない。
import * as db from './db.js';
import { rows, saveRow, removeRow } from './rebuild.js';
import { addDays, daysBetween } from './util.js';

export const T = { people: 'people', anniv: 'anniversaries', memory: 'person_memories', goal: 'gratitude_goals', notice: 'person_notices' };
export const TABLES = Object.values(T);

// 日本時間の今日（1日は5:00〜29:00なので、朝5時に切り替わる）。端末の時間帯が海外でも日本の日付になる
export const jpToday = (now = Date.now()) => new Date(now + (9 - 5) * 3600000).toISOString().slice(0, 10);

// ---------- 種類 ----------
// auto：基本情報のどの日付から自動で作るか。nth：年数の数え方
export const ANNIV_KINDS = [
  { id: 'birthday', label: '誕生日', ic: '🎂', auto: 'birth_date', nth: (n) => `${n}歳` },
  { id: 'wedding', label: '結婚記念日', ic: '💍', nth: (n) => `${n}周年` },
  { id: 'registry', label: '入籍日', ic: '💒', nth: (n) => `${n}周年` },
  { id: 'met', label: '出会った日', ic: '🤝', auto: 'met_date', nth: (n) => `${n}周年` },
  { id: 'opening', label: '開業日', ic: '🏢', nth: (n) => `${n}周年` },
  { id: 'other', label: 'その他', ic: '🌟', nth: () => '' },
];
export const kindOf = (id) => ANNIV_KINDS.find((k) => k.id === id) || ANNIV_KINDS[ANNIV_KINDS.length - 1];
export const OFFSETS = [[30, '30日前'], [7, '7日前'], [3, '3日前'], [0, '当日']];
export const offsetLabel = (n) => OFFSETS.find((o) => o[0] === n)?.[1] || `${n}日前`;
const ALL_OFFSETS = OFFSETS.map((o) => o[0]);
export const MEMORY_KINDS = [['thanks', '感謝していること'], ['taught', '教えてもらったこと'], ['words', '印象に残っている言葉'], ['together', '一緒に経験したこと'], ['advice', '相談した内容'], ['influence', '自分の人生に与えてくれた影響'], ['free', '自由メモ']];
export const GOAL_KINDS = [['repay', '恩返ししたいこと'], ['dream', '将来一緒に実現したいこと'], ['gift', 'プレゼントしたいもの']];
export const GOAL_STATUS = [['todo', '未着手'], ['doing', '進行中'], ['done', '達成']];
export const labelOf = (list, id) => list.find((x) => x[0] === id)?.[1] || '';

// ---------- 日付の計算 ----------
const leap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
// その年の記念日。2月29日は、うるう年でない年は2月28日にする（祝い忘れないよう前の日に寄せる。年齢も同じ日に上がる）
export function dateInYear(date, year) {
  const md = date.slice(5);
  return `${String(year).padStart(4, '0')}-${md === '02-29' && !leap(year) ? '02-28' : md}`;
}
// 年齢（満年齢）。生年月日が無い・未来なら null
export function ageOn(birth, on = jpToday()) {
  if (!birth || birth > on) return null;
  const y = Number(on.slice(0, 4));
  return y - Number(birth.slice(0, 4)) - (on < dateInYear(birth, y) ? 1 : 0);
}
// 1つの記念日が from〜to に来る日付。一度限りは元の日付だけ。元の日付より前の年には出さない
export function datesBetween(a, from, to) {
  if (!a.date) return [];
  if (!a.repeat) return a.date >= from && a.date <= to ? [a.date] : [];
  const out = [];
  for (let y = Math.max(Number(from.slice(0, 4)), Number(a.date.slice(0, 4))); y <= Number(to.slice(0, 4)); y++) {
    const d = dateInYear(a.date, y);
    if (d >= from && d <= to && d >= a.date) out.push(d);
  }
  return out;
}
// 次に来る日（今日を含む）。もう来ないなら null
export const nextDate = (a, t = jpToday()) => (a.repeat ? datesBetween(a, t, addDays(t > a.date ? t : a.date, 366))[0] || null : a.date >= t ? a.date : null);
export const untilText = (date, t = jpToday()) => { const n = daysBetween(t, date); return n === 0 ? '今日' : n > 0 ? `あと${n}日` : `${-n}日過ぎ`; };
// 「27歳」「3周年」。1年目より前（当日そのもの）は空
export const nthText = (a, date) => { const n = Number(date.slice(0, 4)) - Number(a.date.slice(0, 4)); return n > 0 ? kindOf(a.kind).nth(n) : ''; };
// 予定・お知らせの見出し：「〇〇さんの誕生日」。名称に名前が入っていればそのまま
export const annivTitle = (a, person) => (a.title.includes(person.name) ? a.title : `${person.name}の${a.title}`);

// ---------- 読み込み ----------
// 記念日の一覧（保存した記念日＋基本情報の誕生日・出会った日）。auto が付いたものは日付を基本情報から読む
const autoId = (personId, kind) => `${personId}-${kind}`;
function buildAnnivs(people, saved) {
  const byId = new Map(saved.map((a) => [a.id, a])), ids = new Set(people.map((p) => p.id)), out = [];
  for (const p of people) for (const k of ANNIV_KINDS) {
    if (!k.auto || !p[k.auto]) continue;
    const id = autoId(p.id, k.id), s = byId.get(id);
    out.push({ detail: '', memo: '', repeat: true, notify: true, offsets: ALL_OFFSETS, created_at: p.created_at, ...(s || {}), id, person_id: p.id, kind: k.id, title: k.label, date: p[k.auto], auto: k.auto });
  }
  for (const a of saved) if (!a.auto && ids.has(a.person_id)) out.push(a);
  return out;
}
export async function loadPeople() {
  const [people, saved] = await Promise.all([rows(T.people), rows(T.anniv)]);
  people.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return { people, annivs: buildAnnivs(people, saved) };
}
export async function loadPerson(id) {
  const { people, annivs } = await loadPeople();
  const person = people.find((p) => p.id === id);
  if (!person) return null;
  const [mem, goals] = await Promise.all([rows(T.memory), rows(T.goal)]);
  return {
    person, annivs: annivs.filter((a) => a.person_id === id),
    memories: mem.filter((m) => m.person_id === id).sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at))),
    goals: goals.filter((g) => g.person_id === id).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at))),
  };
}
// ホーム・予定画面が使う、期間内の記念日。data は loadPeople() の結果
export function occurrencesBetween(data, from, to) {
  const P = new Map(data.people.map((p) => [p.id, p]));
  return data.annivs.flatMap((a) => datesBetween(a, from, to).map((date) => ({ date, anniv: a, person: P.get(a.person_id), title: annivTitle(a, P.get(a.person_id)), ic: kindOf(a.kind).ic, nth: nthText(a, date) })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title, 'ja'));
}

// ---------- 保存 ----------
const isDate = (s) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false; const d = new Date(`${s}T00:00:00Z`); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const clean = (v) => String(v ?? '').trim() || null;
const fail = (m) => { throw Object.assign(new Error(m), { form: true }); }; // form：そのまま入力画面に出してよい文

// v：{ name, birth_date, phone, email, job, family, relation, met_date }
export async function savePerson(v, old = null) {
  const r = { ...(old ? (await rows(T.people)).find((p) => p.id === old.id) || old : {}) }; // 画面を開いている間に他の端末から届いた変更を消さないよう、保存の直前に読み直す
  for (const k of ['name', 'birth_date', 'phone', 'email', 'job', 'family', 'relation', 'met_date']) if (k in v) r[k] = clean(v[k]);
  if (!r.name) fail('名前を入力してください');
  for (const [k, l] of [['birth_date', '生年月日'], ['met_date', '出会った日']]) if (r[k]) { if (!isDate(r[k])) fail(`${l}を確認してください`); if (r[k] > jpToday()) fail(`${l}に未来の日付は登録できません`); }
  if (r.phone && !/^[0-9０-９+＋()（）\-−ー‐\s]+$/.test(r.phone)) fail('電話番号は数字とハイフンで入力してください');
  if (r.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(r.email)) fail('メールアドレスの形を確認してください');
  return saveRow(T.people, r);
}
// 人物と、つながる記録を全部まとめて消す（途中で止まって一部だけ残ることがないよう1回の処理で行う）
export async function deletePerson(id) {
  const idb = await db.openDB();
  await new Promise((resolve, reject) => {
    const tr = idb.transaction('rebuild', 'readwrite'), st = tr.objectStore('rebuild');
    st.delete(`${T.people}:${id}`);
    for (const t of TABLES) if (t !== T.people) {
      const q = st.index('table').openCursor(t);
      q.onsuccess = () => { const c = q.result; if (!c) return; if (c.value.row.person_id === id) c.delete(); c.continue(); };
    }
    tr.oncomplete = resolve; tr.onerror = () => reject(tr.error); tr.onabort = () => reject(tr.error);
  });
  window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild', table: T.people } }));
}
// v：{ kind, title, date, detail, repeat, notify, offsets:[30,7,3,0], memo }。old：loadPeople/loadPerson の記念日
// 誕生日・出会った日を名称を変えずに新しく足した時は、本人の日として基本情報に保存する
export async function saveAnniv(person, v, old = null) {
  const offsets = ALL_OFFSETS.filter((n) => (v.offsets || []).includes(n));
  const opt = { detail: clean(v.detail), memo: clean(v.memo), repeat: !!v.repeat, notify: !!v.notify, offsets: offsets.length ? offsets : ALL_OFFSETS };
  if (v.notify && !offsets.length) fail('お知らせのタイミングを1つ以上選んでください');
  if (old?.auto) return saveRow(T.anniv, { id: old.id, person_id: old.person_id, kind: old.kind, auto: old.auto, created_at: old.created_at, ...opt }); // 日付は基本情報で変える
  const k = kindOf(v.kind), title = clean(v.title) || (k.id === 'other' ? null : k.label);
  if (!title) fail('記念日の名称を入力してください');
  if (!isDate(v.date)) fail('日付を入力してください');
  const { annivs } = await loadPeople();
  const mine = annivs.filter((a) => a.person_id === person.id && a.id !== old?.id);
  if (k.auto && title === k.label) {
    if (person[k.auto]) fail(`本人の${k.label}は登録済みです。ご家族などの${k.label}は、名称を変えて登録してください`);
    await savePerson({ [k.auto]: v.date }, person);
    if (old) await removeRow(T.anniv, old, { hard: true });
    return saveRow(T.anniv, { id: autoId(person.id, k.id), person_id: person.id, kind: k.id, auto: k.auto, ...opt });
  }
  if (mine.some((a) => a.title === title && a.date === v.date)) fail('同じ記念日が登録されています');
  return saveRow(T.anniv, { ...(old || {}), person_id: person.id, kind: k.id, title, date: v.date, ...opt });
}
// 誕生日・出会った日（auto）は基本情報の日付を消すことで外す
export async function deleteAnniv(person, a) {
  if (a.auto) await savePerson({ [a.auto]: null }, person);
  await removeRow(T.anniv, a, { hard: true });
}
// v：{ date, kind, body }
export async function saveMemory(person, v, old = null) {
  if (!isDate(v.date)) fail('日付を入力してください');
  if (v.date > jpToday()) fail('未来の日付は記録できません');
  if (!clean(v.body)) fail('内容を入力してください');
  return saveRow(T.memory, { ...(old || {}), person_id: person.id, date: v.date, kind: labelOf(MEMORY_KINDS, v.kind) ? v.kind : 'free', body: clean(v.body) });
}
export const deleteMemory = (m) => removeRow(T.memory, m, { hard: true });
// v：{ kind, title, action, planned_on, status, done_on, result }
export async function saveGoal(person, v, old = null) {
  const status = labelOf(GOAL_STATUS, v.status) ? v.status : 'todo';
  if (!clean(v.title)) fail('内容を入力してください');
  if (v.planned_on && !isDate(v.planned_on)) fail('実行予定日を確認してください');
  if (status === 'done') { if (!isDate(v.done_on)) fail('実際に恩返しした日を入力してください'); if (v.done_on > jpToday()) fail('実際に恩返しした日に未来の日付は登録できません'); }
  return saveRow(T.goal, { ...(old || {}), person_id: person.id, kind: labelOf(GOAL_KINDS, v.kind) ? v.kind : 'repay', title: clean(v.title), action: clean(v.action), planned_on: v.planned_on || null,
    status, done_on: status === 'done' ? v.done_on : null, result: clean(v.result) });
}
export const deleteGoal = (g) => removeRow(T.goal, g, { hard: true });

// ---------- アプリ内のお知らせ ----------
// 番号は「記念日｜その年の日付｜タイミング」で決まるので、何度動かしても・別の端末で作っても同じ1件になる。
// しばらく開かなかった時は、過ぎたタイミングを全部は出さず、いちばん新しい1件だけ作る。当日に開けなかった分は7日後まで知らせる。
const LATE_DAYS = 7;
const noticeId = (a, date, off) => `${a.id}|${date}|${off}`;
export function dueNotices(data, t = jpToday()) {
  const out = [];
  for (const o of occurrencesBetween({ people: data.people, annivs: data.annivs.filter((a) => a.notify) }, addDays(t, -LATE_DAYS), addDays(t, 30))) {
    const a = o.anniv, left = daysBetween(t, o.date);
    if (left < 0 && o.date < jpToday(Date.parse(a.created_at))) continue; // 登録する前に過ぎた日は知らせない
    const due = a.offsets.filter((n) => left <= n);
    if (!due.length) continue;
    const off = Math.min(...due), on = addDays(o.date, -off);
    out.push({ id: noticeId(a, o.date, off), person_id: a.person_id, anniversary_id: a.id, occ_date: o.date, offset: off, notify_on: on, title: o.title, ic: o.ic, kind: a.kind, read_at: null });
  }
  return out;
}
let chain = Promise.resolve();
// 今日までに出すべきお知らせを作り、日付の変更・削除・通知オフで要らなくなった未確認を片づける（確認済みは履歴として残す）。戻り値：未確認の件数
export function refreshNotices() {
  const run = async () => {
    const [data, list] = await Promise.all([loadPeople(), rows(T.notice)]);
    const have = new Map(list.map((n) => [n.id, n])), A = new Map(data.annivs.map((a) => [a.id, a]));
    const puts = dueNotices(data).filter((n) => !have.has(n.id));
    const dels = list.filter((n) => { const a = A.get(n.anniversary_id); return !n.read_at && !(a && a.notify && a.offsets.includes(n.offset) && datesBetween(a, n.occ_date, n.occ_date).length); });
    // 名前や名称を直した時は、未確認のお知らせの見出しも合わせる
    const P = new Map(data.people.map((p) => [p.id, p])), gone = new Set(dels.map((n) => n.id));
    for (const n of list) { if (n.read_at || gone.has(n.id)) continue; const title = annivTitle(A.get(n.anniversary_id), P.get(n.person_id)); if (title !== n.title) puts.push({ ...n, title }); }
    if (puts.length || dels.length) {
      const idb = await db.openDB();
      await new Promise((resolve, reject) => {
        const tr = idb.transaction('rebuild', 'readwrite'), st = tr.objectStore('rebuild');
        // 作成・更新時刻はお知らせの日付にそろえる（端末ごとに違う時刻を入れると、同期で「両方で変更」になり確認済みが戻るため）
        for (const n of puts) { const at = n.created_at || `${n.notify_on}T00:00:00.000Z`; st.put({ key: `${T.notice}:${n.id}`, table: T.notice, row: { ...n, created_at: at, updated_at: n.updated_at || at } }); }
        for (const n of dels) st.delete(`${T.notice}:${n.id}`);
        tr.oncomplete = resolve; tr.onerror = () => reject(tr.error); tr.onabort = () => reject(tr.error);
      });
    }
    return list.filter((n) => !n.read_at && !gone.has(n.id)).length + puts.filter((n) => !have.has(n.id)).length;
  };
  return (chain = chain.then(run, run));
}
// お知らせの一覧（新しい順）
export async function loadNotices() {
  return (await rows(T.notice)).sort((a, b) => b.notify_on.localeCompare(a.notify_on) || a.occ_date.localeCompare(b.occ_date));
}
// 確認済みにする。同じ記念日・同じ年の、それより前のお知らせも一緒に確認済みにする。記念日そのものは変えない
export async function markRead(n) {
  const at = new Date().toISOString();
  for (const x of await rows(T.notice)) if (!x.read_at && x.anniversary_id === n.anniversary_id && x.occ_date === n.occ_date && x.offset >= n.offset) await saveRow(T.notice, { ...x, read_at: at });
}
export async function markUnread(n) { await saveRow(T.notice, { ...n, read_at: null }); }
export async function markAllRead() { const at = new Date().toISOString(); for (const x of await rows(T.notice)) if (!x.read_at) await saveRow(T.notice, { ...x, read_at: at }); }
// お知らせの本文。残り日数は見ている日で数え直す
export function noticeText(n, t = jpToday()) {
  const left = daysBetween(t, n.occ_date), cheer = n.kind !== 'other'; // 「その他」はお祝いとは限らない
  if (left < -LATE_DAYS) return `${-left}日過ぎました。`;
  if (left < 0) return `${-left}日過ぎました。${cheer ? '今からでも、ひとこと伝えましょう。' : ''}`;
  if (left === 0) return cheer ? '今日が記念日です。お祝いと感謝を伝えましょう。' : '今日が大切な日です。';
  if (left <= 3) return cheer ? 'お祝いの準備を確認しましょう。' : '準備を確認しましょう。';
  if (left <= 7) return '記念日が近づいています。';
  return '記念日の準備を始めましょう。';
}
