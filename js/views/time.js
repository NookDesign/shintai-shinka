// 人生再構築 — 時間管理（今日・生活スケジュール・タスク・予定・習慣）
// 生活スケジュール（本業・事業作業・面談・睡眠と筋トレの連携）は既存の schedule.js をそのまま表示する。
// タスク・予定・習慣は REBUILD と同じ表（tasks / events / habits / habit_logs）に保存する（二重管理しない）。
import { rows, saveRow, removeRow } from '../rebuild.js';
import { h, esc, today, addDays, jpDate, toast, modal, confirmDialog, parseDate } from '../util.js';

const TABS = [['life', '生活スケジュール'], ['today', '今日'], ['tasks', 'タスク'], ['events', '予定'], ['habits', '習慣'], ['log', '時間の記録'], ['cal', 'カレンダー連携']];
const PRIORITY = { 1: '高', 2: '中', 3: '低' };
const REPEAT_LABEL = { daily: '毎日', weekdays: '平日', weekly: '毎週', biweekly: '隔週', monthly: '毎月', days: 'N日ごと', weeks: 'N週ごと' };
const DOW = ['月', '火', '水', '木', '金', '土', '日'];
const weekdayBit = (d) => 1 << ((parseDate(d).getDay() + 6) % 7); // 月=bit0 … 日=bit6（REBUILD と同じ）
const parseRepeat = (r) => { if (!r) return null; try { return typeof r === 'string' ? JSON.parse(r) : r; } catch (_) { return null; } };
const timeLabel = (t) => { if (!t) return ''; const hh = Number(t.slice(0, 2)); return hh >= 24 ? `翌${hh - 24}:${t.slice(3)}` : t; };
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

// ---------- 繰り返し（REBUILD shared/day.ts と同じ規則） ----------
function nextDate(from, r) {
  switch (r.freq) {
    case 'daily': return addDays(from, 1);
    case 'weekdays': { let d = addDays(from, 1); while ([0, 6].includes(parseDate(d).getDay())) d = addDays(d, 1); return d; }
    case 'weekly': return addDays(from, 7);
    case 'biweekly': return addDays(from, 14);
    case 'days': return addDays(from, Math.max(1, r.n ?? 1));
    case 'weeks': return addDays(from, 7 * Math.max(1, r.n ?? 1));
    case 'monthly': { const [y, m, day] = from.split('-').map(Number); const last = new Date(y, m + 1, 0).getDate(); const d = new Date(y, m, Math.min(day, last)); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
    default: return addDays(from, 1);
  }
}
export function occurrences(start, r, from, to) {
  if (!r) return start >= from && start <= to ? [start] : [];
  const out = [];
  if (r.freq === 'monthly') {
    const [y, m, day] = start.split('-').map(Number);
    for (let k = 0; k < 600 && out.length < 400; k++) {
      const last = new Date(y, m + k, 0).getDate(), dd = new Date(y, m - 1 + k, Math.min(day, last));
      const d = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}-${String(dd.getDate()).padStart(2, '0')}`;
      if (d > to || (r.until && d > r.until)) break;
      if (d >= from) out.push(d);
    }
    return out;
  }
  let d = start;
  if (r.freq === 'weekdays' && [0, 6].includes(parseDate(d).getDay())) d = nextDate(d, r);
  for (let i = 0; i < 5000 && d <= to && (!r.until || d <= r.until) && out.length < 400; i++) { if (d >= from) out.push(d); d = nextDate(d, r); }
  return out;
}

export async function load() {
  const [tasks, events, habits, logs] = await Promise.all([rows('tasks'), rows('events'), rows('habits'), rows('habit_logs')]);
  return { tasks, events, habits: habits.filter((x) => !x.archived_at).sort((a, b) => (a.sort || 0) - (b.sort || 0)), logs };
}
export function eventsBetween(events, from, to) {
  return events.flatMap((e) => occurrences(e.date, parseRepeat(e.repeat), from, to).map((d) => ({ ...e, seriesDate: e.date, date: d })))
    .sort((a, b) => a.date.localeCompare(b.date) || String(a.start_time || '99').localeCompare(String(b.start_time || '99')));
}
export const habitScheduled = (hb, d) => (hb.weekdays & weekdayBit(d)) !== 0 && hb.started_on <= d;

export async function renderTime(c, params = {}) {
  const tab = params.tab || 'life'; // 既存のリンク（#schedule、#schedule?w=…）は生活スケジュールを開く
  c.appendChild(h(`<div class="page-head"><div><h1>時間管理</h1><p>予定・タスク・習慣と、本業・事業・筋トレ・睡眠の1日の流れ</p></div></div>`));
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#schedule?tab=${b.dataset.t}`; }; });
  c.appendChild(seg);
  const body = h('<div></div>');
  c.appendChild(body);
  if (tab === 'life') {
    const { renderSchedule } = await import('./schedule.js');
    await renderSchedule(body, params);
    body.querySelector('.page-head')?.remove(); // 見出しは「時間管理」に統一（説明はタブ名で分かる）
    return;
  }
  const d = await load();
  // Taska（リマインダー・カレンダー連携で取り込んだ項目）。表示だけで、このアプリのタスク・予定には保存しない（二重管理しない）
  if (['today', 'tasks', 'events'].includes(tab)) {
    try { const [{ loadEvents }, cs] = await Promise.all([import('../calendarSync.js'), import('./calSync.js')]); d.cal = (await loadEvents()).list; d.taskaRow = cs.taskaRow; } catch (_) { d.cal = []; }
  }
  if (tab === 'today') todayTab(body, d);
  else if (tab === 'tasks') tasksTab(body, d, params);
  else if (tab === 'events') eventsTab(body, d);
  else if (tab === 'habits') habitsTab(body, d);
  else if (tab === 'log') await logTab(body, params);
  else if (tab === 'cal') { const { calTab } = await import('./calSync.js'); await calTab(body, params); }
}

// ---------- 今日 ----------
function todayTab(body, d) {
  const t = today();
  const g = h('<div class="grid g2"></div>');
  const ev = eventsBetween(d.events, t, t);
  const evCard = h(`<div class="card"><h2><span>今日の予定</span><button class="btn btn-sm" data-a="ev">＋ 予定</button></h2>${ev.length ? ev.map((e) => `<div class="kv"><span>${esc(e.title)}</span><span>${e.start_time ? `${timeLabel(e.start_time)}${e.end_time ? `〜${timeLabel(e.end_time)}` : ''}` : '終日'}</span></div>`).join('') : '<p class="muted small">今日の予定はありません。</p>'}</div>`);
  evCard.querySelector('[data-a=ev]').onclick = () => eventForm(null, t);
  const tk = (d.cal || []).filter((x) => x.date === t).sort((a, b) => String(a.time || '').localeCompare(String(b.time || '')));
  if (tk.length) { evCard.appendChild(h(`<div class="small muted" style="margin-top:10px">Taska（${tk.filter((x) => x.status === 'done').length}/${tk.length} 完了）</div>`)); tk.forEach((x) => evCard.appendChild(d.taskaRow(x))); if (!ev.length) evCard.querySelector('p.muted')?.remove(); }
  g.appendChild(evCard);
  const due = d.tasks.filter((x) => x.status !== 'done' && x.due_date && x.due_date <= t).sort((a, b) => a.due_date.localeCompare(b.due_date) || a.priority - b.priority);
  const top = d.tasks.filter((x) => x.status !== 'done' && !x.due_date && x.priority === 1);
  const tkCard = h(`<div class="card"><h2><span>今日やること</span><button class="btn btn-sm" data-a="tk">＋ タスク</button></h2><div class="list"></div></div>`);
  const list = tkCard.querySelector('.list');
  [...due, ...top].forEach((x) => list.appendChild(taskRow(x, t)));
  // Taska の未完了で、期限が今日まで（期限切れを含む直近14日）
  const tkDue = (d.cal || []).filter((x) => x.kind === 'reminder' && x.status !== 'done' && x.date <= t && x.date >= addDays(t, -14)).sort((a, b) => a.start.localeCompare(b.start));
  tkDue.forEach((x) => list.appendChild(d.taskaRow(x, { showDate: x.date !== t })));
  if (!due.length && !top.length && !tkDue.length) list.innerHTML = '<p class="muted small">期限が今日まで、または優先度「高」のタスクはありません。</p>';
  tkCard.querySelector('[data-a=tk]').onclick = () => taskForm(null);
  g.appendChild(tkCard);
  const sched = d.habits.filter((hb) => habitScheduled(hb, t));
  const hbCard = h(`<div class="card"><h2><span>今日の習慣</span><span class="small muted">${sched.filter((hb) => d.logs.some((l) => l.habit_id === hb.id && l.date === t && l.status === 'done')).length}/${sched.length}</span></h2><div class="list"></div></div>`);
  sched.forEach((hb) => hbCard.querySelector('.list').appendChild(habitCheck(hb, t, d.logs)));
  if (!sched.length) hbCard.querySelector('.list').innerHTML = '<p class="muted small">今日予定の習慣はありません。「習慣」タブで追加できます。</p>';
  g.appendChild(hbCard);
  g.appendChild(h(`<div class="card"><h2><span>本業・事業・筋トレ・睡眠</span></h2><p class="muted small">1日の流れ（本業・事業作業・面談・睡眠と筋トレの連携）は「生活スケジュール」タブで確認・記録できます。</p><a class="btn btn-sm" href="#schedule?tab=life">生活スケジュールを開く</a></div>`));
  body.appendChild(g);
}

export function habitCheck(hb, day, logs) {
  const log = logs.find((l) => l.habit_id === hb.id && l.date === day);
  const done = log?.status === 'done';
  const el = h(`<div class="kv" style="cursor:pointer"><span>${done ? '✅' : '⬜️'} ${esc(hb.name)}</span><span class="small muted">${done ? '完了' : log?.status === 'skip' ? 'お休み' : '未完了'}</span></div>`);
  el.onclick = async () => {
    if (done) await removeRow('habit_logs', log, { hard: true });
    else await saveRow('habit_logs', { ...(log || {}), habit_id: hb.id, date: day, status: 'done', source: 'manual', minutes: log?.minutes ?? null });
    rerender();
  };
  return el;
}

// ---------- タスク ----------
export function taskRow(x, t = today()) {
  const late = x.due_date && x.due_date < t && x.status !== 'done';
  const rep = parseRepeat(x.repeat);
  const el = h(`<div class="kv" style="align-items:center"><span style="display:flex;gap:10px;align-items:flex-start"><button class="btn btn-sm btn-ghost" data-a="done" aria-label="完了">${x.status === 'done' ? '✅' : '⬜️'}</button>
    <span data-a="edit" style="cursor:pointer">${esc(x.title)}<br><span class="small ${late ? 'red' : 'muted'}">${x.due_date ? `${late ? '期限切れ ' : ''}${jpDate(x.due_date)}${x.due_time ? ' ' + timeLabel(x.due_time) : ''}` : '期限なし'}${rep ? `・${REPEAT_LABEL[rep.freq] || '繰り返し'}` : ''}${x.status === 'done' && x.done_on ? `・完了 ${jpDate(x.done_on)}` : ''}</span></span></span>
    <span class="small">${PRIORITY[x.priority] ? `優先度 ${PRIORITY[x.priority]}` : ''}</span></div>`);
  el.querySelector('[data-a=done]').onclick = () => toggleTask(x);
  el.querySelector('[data-a=edit]').onclick = () => taskForm(x);
  return el;
}

async function toggleTask(x) {
  const t = today();
  if (x.status === 'done') { await saveRow('tasks', { ...x, status: 'todo', done_on: null }); rerender(); return; }
  await saveRow('tasks', { ...x, status: 'done', done_on: t });
  // 繰り返すタスクは、完了したときに次の1件を作る（同じ日付の分が既にあれば作らない）
  const rep = parseRepeat(x.repeat);
  if (rep && x.due_date) {
    let next = nextDate(x.due_date, rep);
    while (next <= t && rep.freq !== 'monthly' && !rep.after_done) next = nextDate(next, rep);
    if (!rep.until || next <= rep.until) {
      const all = await rows('tasks');
      if (!all.some((y) => y.title === x.title && y.due_date === next && String(y.repeat) === String(x.repeat))) {
        const { id, created_at, updated_at, done_on, ...rest } = x;
        await saveRow('tasks', { ...rest, status: 'todo', done_on: null, due_date: next, source: 'recurring' });
      }
    }
  }
  toast('完了にしました'); rerender();
}

function tasksTab(body, d, params) {
  const show = params.show || 'todo';
  const card = h(`<div class="card"><h2><span>タスク</span><button class="btn btn-sm btn-primary" data-a="new">＋ タスクを追加</button></h2>
    <div class="seg" style="margin-bottom:10px"><button data-s="todo" class="${show === 'todo' ? 'active' : ''}">未完了</button><button data-s="done" class="${show === 'done' ? 'active' : ''}">完了済み</button></div><div class="list"></div></div>`);
  card.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => { location.hash = `#schedule?tab=tasks&show=${b.dataset.s}`; }; });
  card.querySelector('[data-a=new]').onclick = () => taskForm(null);
  const list = card.querySelector('.list');
  const items = d.tasks.filter((x) => (show === 'done' ? x.status === 'done' : x.status !== 'done'))
    .sort(show === 'done' ? (a, b) => String(b.done_on).localeCompare(String(a.done_on)) : (a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || a.priority - b.priority);
  items.slice(0, 200).forEach((x) => list.appendChild(taskRow(x)));
  if (!items.length) list.innerHTML = `<p class="muted small">${show === 'done' ? '完了したタスクはありません。' : '未完了のタスクはありません。'}</p>`;
  body.appendChild(card);
  // Taska のタスク（リマインダー）。未完了＝期限の早い順、完了済み＝完了日時の新しい順
  const rem = (d.cal || []).filter((x) => x.kind === 'reminder' && (show === 'done' ? x.status === 'done' : x.status !== 'done'));
  if (rem.length) {
    rem.sort(show === 'done' ? (a, b) => b.start.localeCompare(a.start) : (a, b) => a.start.localeCompare(b.start));
    const tc = h(`<div class="card section-gap"><h2><span>Taskaのタスク（${show === 'done' ? '完了済み' : '未完了'}）</span><span class="small muted">${rem.length}件</span></h2><div class="list"></div>
      <p class="small muted" style="margin:8px 0 0">リマインダー経由で取り込んだ表示です。完了・編集はTaskaで行うと、次の同期で反映されます。</p></div>`);
    rem.slice(0, 200).forEach((x) => tc.querySelector('.list').appendChild(d.taskaRow(x, { showDate: true })));
    body.appendChild(tc);
  }
}

function repeatFields(rep) {
  return `<div class="field"><label>繰り返し</label><select name="rep"><option value="">しない</option>${Object.entries(REPEAT_LABEL).filter(([k]) => !['days', 'weeks'].includes(k)).map(([k, l]) => `<option value="${k}" ${rep?.freq === k ? 'selected' : ''}>${l}</option>`).join('')}${rep && ['days', 'weeks'].includes(rep.freq) ? `<option value="${rep.freq}" selected>${rep.n}${rep.freq === 'days' ? '日' : '週'}ごと</option>` : ''}</select></div>`;
}
const readRepeat = (body, old) => { const v = body.querySelector('[name=rep]').value; if (!v) return null; if (old && old.freq === v) return JSON.stringify(old); return JSON.stringify({ freq: v }); };
const timeOk = (t) => !t || /^([01]\d|2[0-8]):[0-5]\d$/.test(t);
// 0:00〜4:59 は前日の 24:00〜28:59 として保存（REBUILD の「1日は5時から」）
const toDayTime = (t) => { if (!t) return null; const hh = Number(t.slice(0, 2)); return hh < 5 ? `${String(hh + 24).padStart(2, '0')}${t.slice(2)}` : t; };
const toInputTime = (t) => { if (!t) return ''; const hh = Number(t.slice(0, 2)); return hh >= 24 ? `${String(hh - 24).padStart(2, '0')}${t.slice(2)}` : t; };

export async function taskForm(x) {
  const t = x || { title: '', priority: 2, due_date: '', due_time: '', memo: '', repeat: null };
  const rep = parseRepeat(t.repeat);
  const body = h(`<div><div class="field"><label>タスク</label><input name="title" value="${esc(t.title)}" maxlength="100"></div>
    <div class="row"><div class="field" style="flex:1"><label>期限（任意）</label><input name="due" type="date" value="${esc(t.due_date || '')}"></div><div class="field" style="flex:1"><label>時刻（任意）</label><input name="time" type="time" value="${esc(toInputTime(t.due_time))}"></div></div>
    <div class="row"><div class="field" style="flex:1"><label>優先度</label><select name="pr">${[1, 2, 3].map((p) => `<option value="${p}" ${t.priority === p ? 'selected' : ''}>${PRIORITY[p]}</option>`).join('')}</select></div><div style="flex:1">${repeatFields(rep)}</div></div>
    <div class="field"><label>メモ（任意）</label><textarea name="memo" rows="2">${esc(t.memo || '')}</textarea></div><p class="small red form-err" style="display:none"></p></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (x) actions.push({ label: '削除', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value.trim();
    const e = body.querySelector('.form-err'); const err = (s) => { e.textContent = s; e.style.display = ''; return false; };
    if (!v('title')) return err('タスクを入れてください');
    const repeat = readRepeat(body, rep);
    if (repeat && !v('due')) return err('繰り返すときは期限の日付も入れてください');
    await saveRow('tasks', { ...(x || { domain_code: null, category_id: null, goal_id: null, milestone_id: null, status: 'todo', done_on: null, deleted_at: null, source: 'manual' }),
      title: v('title'), due_date: v('due') || null, due_time: toDayTime(v('time')), priority: Number(v('pr')), repeat, memo: v('memo') || null });
    return true;
  } });
  const r = await modal({ title: x ? 'タスクを編集' : 'タスクを追加', body, actions });
  if (r === 'del') { if (!(await confirmDialog('タスクを削除', `「${x.title}」を削除します。`))) return; await removeRow('tasks', x); }
  if (r) { toast(r === 'del' ? '削除しました' : '保存しました'); rerender(); }
}

// ---------- 予定 ----------
function eventsTab(body, d) {
  const t = today(), to = addDays(t, 27);
  const ev = eventsBetween(d.events, t, to);
  const card = h(`<div class="card"><h2><span>これから4週間の予定</span><button class="btn btn-sm btn-primary" data-a="new">＋ 予定を追加</button></h2><div class="list"></div></div>`);
  const list = card.querySelector('.list');
  let last = '';
  for (const e of ev) {
    if (e.date !== last) { list.appendChild(h(`<div class="small muted" style="margin:10px 0 2px">${jpDate(e.date)}${e.date === t ? '・今日' : ''}</div>`)); last = e.date; }
    const rep = parseRepeat(e.repeat);
    const row = h(`<div class="kv" style="cursor:pointer"><span>${esc(e.title)}${rep ? `<br><span class="small muted">${REPEAT_LABEL[rep.freq] || '繰り返し'}</span>` : ''}</span><span>${e.start_time ? `${timeLabel(e.start_time)}${e.end_time ? `〜${timeLabel(e.end_time)}` : ''}` : '終日'}</span></div>`);
    row.onclick = () => eventForm(d.events.find((x) => x.id === e.id), null);
    list.appendChild(row);
  }
  if (!ev.length) list.innerHTML = '<p class="muted small">これから4週間の予定はありません。</p>';
  card.querySelector('[data-a=new]').onclick = () => eventForm(null, t);
  body.appendChild(card);
  // Taska のこれからの予定（未完了・今日〜4週間）
  const fut = (d.cal || []).filter((x) => x.status !== 'done' && x.date >= t && x.date <= to).sort((a, b) => a.start.localeCompare(b.start));
  if (fut.length) {
    const tc = h(`<div class="card section-gap"><h2><span>Taskaのこれからの予定</span><span class="small muted">${fut.length}件</span></h2><div class="list"></div></div>`);
    let ld = '';
    for (const x of fut) { if (x.date !== ld) { tc.querySelector('.list').appendChild(h(`<div class="small muted" style="margin:10px 0 2px">${jpDate(x.date)}${x.date === t ? '・今日' : ''}</div>`)); ld = x.date; } tc.querySelector('.list').appendChild(d.taskaRow(x)); }
    body.appendChild(tc);
  }
  body.appendChild(h('<p class="small muted">面談は「生活スケジュール」で記録すると、睡眠・筋トレの予定と自動で連携します。</p>'));
}

async function eventForm(x, date) {
  const e = x || { title: '', date: date || today(), start_time: '', end_time: '', memo: '', repeat: null };
  const rep = parseRepeat(e.repeat);
  const body = h(`<div><div class="field"><label>予定</label><input name="title" value="${esc(e.title)}" maxlength="100"></div>
    <div class="field"><label>日付${rep ? '（繰り返しの開始日）' : ''}</label><input name="date" type="date" value="${esc(e.date)}"></div>
    <div class="row"><div class="field" style="flex:1"><label>開始（任意）</label><input name="st" type="time" value="${esc(toInputTime(e.start_time))}"></div><div class="field" style="flex:1"><label>終了（任意）</label><input name="et" type="time" value="${esc(toInputTime(e.end_time))}"></div></div>
    ${repeatFields(rep)}
    <div class="field"><label>メモ（任意）</label><textarea name="memo" rows="2">${esc(e.memo || '')}</textarea></div><p class="small muted">0:00〜4:59 は前の日の続き（深夜）として記録します。</p><p class="small red form-err" style="display:none"></p></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (x) actions.push({ label: '削除', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value.trim();
    const er = body.querySelector('.form-err'); const err = (s) => { er.textContent = s; er.style.display = ''; return false; };
    const st = toDayTime(v('st')), et = toDayTime(v('et'));
    if (!v('title')) return err('予定の名前を入れてください');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('date'))) return err('日付を入れてください');
    if (!timeOk(st) || !timeOk(et)) return err('時刻が正しくありません');
    if (et && !st) return err('終了だけを入れるときは開始も入れてください');
    if (et && et < st) return err('終了は開始より後にしてください');
    await saveRow('events', { ...(x || { task_id: null, deleted_at: null }), title: v('title'), date: v('date'), start_time: st, end_time: et, repeat: readRepeat(body, rep), memo: v('memo') || null });
    return true;
  } });
  const r = await modal({ title: x ? '予定を編集' : '予定を追加', body, actions });
  if (r === 'del') { if (!(await confirmDialog('予定を削除', `「${x.title}」を削除します。${rep ? '繰り返しの予定はすべての回が消えます。' : ''}`))) return; await removeRow('events', x); }
  if (r) { toast(r === 'del' ? '削除しました' : '保存しました'); rerender(); }
}

// ---------- 習慣 ----------
function habitsTab(body, d) {
  const t = today(), days = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
  const card = h(`<div class="card"><h2><span>習慣（直近7日）</span><button class="btn btn-sm btn-primary" data-a="new">＋ 習慣を追加</button></h2><div class="list"></div>
    <p class="small muted" style="margin:8px 0 0">マスを押すと完了／取り消し。— はその曜日は予定なしの日です。</p></div>`);
  const list = card.querySelector('.list');
  for (const hb of d.habits) {
    const mine = d.logs.filter((l) => l.habit_id === hb.id);
    let streak = 0;
    for (let k = 0, day = t; k < 400; k++, day = addDays(day, -1)) {
      if (!habitScheduled(hb, day)) { if (day < hb.started_on) break; continue; }
      if (mine.some((l) => l.date === day && l.status === 'done')) streak++;
      else if (day === t) continue; else break;
    }
    const row = h(`<div style="padding:8px 0;border-bottom:1px dashed rgba(120,189,232,0.175)"><div class="kv" style="border:0;padding:0"><span data-a="edit" style="cursor:pointer">${esc(hb.name)}<br><span class="small muted">${hb.weekdays === 127 ? '毎日' : DOW.filter((_, i) => hb.weekdays & (1 << i)).join('・')}</span></span><span class="small">${streak ? `${streak}回連続` : ''}</span></div>
      <div class="hb-week">${days.map((dd) => { const sch = habitScheduled(hb, dd); const dn = mine.some((l) => l.date === dd && l.status === 'done'); return `<button class="hb-cell ${dn ? 'on' : ''}" data-d="${dd}" ${sch || dn ? '' : 'disabled'}><small>${'日月火水木金土'[parseDate(dd).getDay()]}</small>${dn ? '✓' : sch ? '' : '—'}</button>`; }).join('')}</div></div>`);
    row.querySelectorAll('.hb-cell').forEach((b) => { b.onclick = async () => {
      const day = b.dataset.d, log = mine.find((l) => l.date === day);
      if (log?.status === 'done') await removeRow('habit_logs', log, { hard: true });
      else await saveRow('habit_logs', { ...(log || {}), habit_id: hb.id, date: day, status: 'done', source: 'manual', minutes: log?.minutes ?? null });
      rerender();
    }; });
    row.querySelector('[data-a=edit]').onclick = () => habitForm(hb, d);
    list.appendChild(row);
  }
  if (!d.habits.length) list.innerHTML = '<p class="muted small">習慣はまだありません。</p>';
  card.querySelector('[data-a=new]').onclick = () => habitForm(null, d);
  body.appendChild(card);
}

async function habitForm(x, d) {
  const hb = x || { name: '', weekdays: 127, started_on: today(), domain_code: 'TIME' };
  const body = h(`<div><div class="field"><label>習慣</label><input name="name" value="${esc(hb.name)}"></div>
    <div class="field"><label>行う曜日</label><div class="chips">${DOW.map((l, i) => `<button type="button" class="chip ${hb.weekdays & (1 << i) ? 'active' : ''}" data-i="${i}">${l}</button>`).join('')}</div></div>
    <div class="field"><label>始めた日</label><input name="start" type="date" value="${esc(hb.started_on)}"></div><p class="small red form-err" style="display:none"></p></div>`);
  body.querySelectorAll('.chip').forEach((b) => { b.onclick = () => b.classList.toggle('active'); });
  const actions = [{ label: 'キャンセル', value: false }];
  if (x) actions.push({ label: 'やめる（記録は残す）', cls: 'btn-danger', value: 'arch' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const name = body.querySelector('[name=name]').value.trim(), start = body.querySelector('[name=start]').value;
    const wd = [...body.querySelectorAll('.chip.active')].reduce((s, b) => s | (1 << Number(b.dataset.i)), 0);
    const e = body.querySelector('.form-err'); const err = (s) => { e.textContent = s; e.style.display = ''; return false; };
    if (!name) return err('習慣の名前を入れてください');
    if (!wd) return err('曜日を1つ以上選んでください');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) return err('始めた日を入れてください');
    await saveRow('habits', { ...(x || { sort: d.habits.length, archived_at: null }), name, weekdays: wd, started_on: start, domain_code: hb.domain_code || 'TIME' });
    return true;
  } });
  const r = await modal({ title: x ? '習慣を編集' : '習慣を追加', body, actions });
  if (r === 'arch') { if (!(await confirmDialog('習慣をやめる', `「${x.name}」を一覧から外します。これまでの記録は残ります。`, 'やめる'))) return; await saveRow('habits', { ...x, archived_at: new Date().toISOString() }); }
  if (r) rerender();
}

// ホーム用：今日の予定・やること・習慣
export async function timeHomeData() {
  const d = await load(), t = today();
  const sched = d.habits.filter((hb) => habitScheduled(hb, t));
  return {
    events: eventsBetween(d.events, t, t),
    tasks: d.tasks.filter((x) => x.status !== 'done' && ((x.due_date && x.due_date <= t) || (!x.due_date && x.priority === 1))).sort((a, b) => String(a.due_date || '9999').localeCompare(String(b.due_date || '9999')) || a.priority - b.priority),
    habitsDone: sched.filter((hb) => d.logs.some((l) => l.habit_id === hb.id && l.date === t && l.status === 'done')).length,
    habitsTotal: sched.length,
  };
}
export { timeLabel };

// ---------- 時間の記録（REBUILD の time_logs と同じ表。事業作業・筋トレは各画面の記録を合計に表示するだけ） ----------
const hm = (min) => (min >= 60 ? `${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}` : `${min}分`);
async function logTab(body, params) {
  const { DOMAINS } = await import('../lifeDesign.js');
  const db = await import('../db.js');
  const { weekStart } = await import('../util.js');
  const [logs, cats, bizLogs, sessions, learns] = await Promise.all([rows('time_logs'), rows('categories'), db.getSetting('bizLogs', []), db.getAll('sessions'), rows('learning_logs')]);
  const tcats = cats.filter((x) => x.kind === 'time');
  const catName = Object.fromEntries(cats.map((x) => [x.id, x.name]));
  const ws = /^\d{4}-\d{2}-\d{2}$/.test(params.w || '') ? params.w : weekStart(today());
  const we = addDays(ws, 6);
  const inW = (d) => d >= ws && d <= we;
  const tot = {};
  const add = (code, min, src) => { if (!(min > 0)) return; (tot[code] ||= { min: 0, src: new Set() }).min += min; tot[code].src.add(src); };
  for (const l of logs) if (inW(l.date)) add(l.domain_code, Number(l.minutes) || 0, '時間の記録');
  for (const l of bizLogs) if (inW(l.date)) add('BUSINESS', Number(l.min) || 0, '事業作業');
  for (const x of sessions) if (inW(x.date) && x.durationMin) add('BODY', Number(x.durationMin) || 0, '筋トレ');
  // 学習時間（思考・自己成長の「学び・読書」と Audible・読書の記録。learning_logs にだけ保存されている）
  for (const x of learns) if (inW(x.date) && Number(x.minutes) > 0) add(x.domain_code || 'MIND', x.seconds ? Math.round(x.seconds / 60) : Number(x.minutes), x.source === 'audible' ? 'Audible（推定を含む）' : '学び・読書');
  const all = Object.values(tot).reduce((a, x) => a + x.min, 0);

  const nav = h(`<div class="row" style="margin-bottom:12px;gap:8px;align-items:center;flex-wrap:wrap;row-gap:8px"><button class="btn btn-sm" data-k="-7" aria-label="前の週">←</button><b style="white-space:nowrap">${jpDate(ws)}〜${jpDate(we)}</b><button class="btn btn-sm" data-k="7" aria-label="次の週">→</button><span style="flex:1"></span><button class="btn btn-sm btn-primary" data-a="add">＋ 記録</button></div>`);
  nav.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { location.hash = `#schedule?tab=log&w=${addDays(ws, Number(b.dataset.k))}`; }; });
  nav.querySelector('[data-a=add]').onclick = () => logForm(null, tcats, DOMAINS);
  body.appendChild(nav);

  const g = h('<div class="grid g2"></div>');
  g.appendChild(h(`<div class="card"><h2><span>この週の時間（分野別）</span><span class="small muted">合計 ${all ? hm(all) : '—'}</span></h2>
    ${all ? DOMAINS.filter(([c]) => tot[c]).map(([c, n, col]) => `<div class="kv"><span><span style="color:${col}">●</span> ${esc(n)}<br><span class="small muted">${[...tot[c].src].join('・')}</span></span><span>${hm(tot[c].min)}</span></div>`).join('')
      : '<p class="muted small">この週の記録はありません。</p>'}
    <p class="small muted" style="margin:8px 0 0">事業の作業時間は「生活スケジュール」の事業作業、筋トレは筋トレの記録（所要時間）、学習は「学び・読書」とAudibleの記録から合計しています。ここで同じ時間を重ねて入れないでください。</p></div>`));
  const list = logs.slice().sort((a, b) => b.date.localeCompare(a.date) || String(b.created_at).localeCompare(String(a.created_at)));
  const card = h(`<div class="card"><h2><span>記録の一覧</span><span class="small muted">${list.length}件</span></h2><div class="list"></div></div>`);
  const ul = card.querySelector('.list');
  if (!list.length) ul.innerHTML = '<p class="muted small">まだ記録がありません。読書・勉強・家事など、事業と筋トレ以外に使った時間を残せます。</p>';
  for (const l of list.slice(0, 50)) {
    const dn = DOMAINS.find(([c]) => c === l.domain_code);
    const li = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${esc(catName[l.category_id] || '分類なし')}</div><div class="s">${esc(jpDate(l.date))}・${esc(dn ? dn[1] : l.domain_code)}${l.note ? `・${esc(l.note)}` : ''}</div></div><div class="v">${hm(Number(l.minutes) || 0)}</div></div>`);
    li.onclick = () => logForm(l, tcats, DOMAINS);
    ul.appendChild(li);
  }
  if (list.length > 50) card.appendChild(h('<p class="small muted" style="margin:8px 0 0">新しい順に50件を表示しています。</p>'));
  g.appendChild(card);
  body.appendChild(g);
  // カレンダー（Taska）の記録は参考として別に表示（上の合計には足さない）
  const { loadEvents, summarize, catOf } = await import('../calendarSync.js');
  const ce = await loadEvents();
  if (ce.prefs.lastSyncAt) {
    const s = summarize(ce.list, ws, we);
    const cats = Object.keys(s.byCat).filter((k) => s.byCat[k].done.n);
    body.appendChild(h(`<div class="card section-gap"><h2><span>この週のカレンダー記録（参考）</span><a class="small" href="#schedule?tab=cal&k=week&d=${ws}">詳しく ›</a></h2>
      <div class="kv"><span>実績（完了タスク）</span><span>${s.done.n}件${s.done.timed ? `・${hm(s.done.min)}` : ''}</span></div>
      ${cats.map((k) => `<div class="kv"><span><span style="color:${catOf(k)[2]}">●</span> ${esc(catOf(k)[1])}</span><span>${s.byCat[k].done.n}件${s.byCat[k].done.timed ? `・${hm(s.byCat[k].done.min)}` : ''}</span></div>`).join('')}
      <p class="small muted" style="margin:8px 0 0">Appleカレンダー（Taska）から取り込んだ記録です。上の「分野別」の合計には含めていません（事業作業・筋トレ・学習の記録と同じ活動を二重に数えないため）。</p></div>`));
  }
}

async function logForm(l, tcats, DOMAINS) {
  const doms = DOMAINS.filter(([c]) => c !== 'BUSINESS' || l?.domain_code === 'BUSINESS');
  const body = h(`<div>
    <div class="field"><label>日付</label><input type="date" name="date" value="${esc(l?.date || today())}"></div>
    <div class="field"><label>分野</label><select name="dom">${doms.map(([c, n]) => `<option value="${c}" ${c === (l?.domain_code || 'MIND') ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></div>
    <div class="field"><label>何をしたか</label><select name="cat">${tcats.map((x) => `<option value="${esc(x.id)}" ${x.id === l?.category_id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}<option value="__new" ${tcats.length ? '' : 'selected'}>＋ 新しく作る</option></select></div>
    <div class="field" data-new><label>新しい項目の名前（例：読書、勉強、家事）</label><input name="newcat" maxlength="30"></div>
    <div class="field"><label>時間（分）</label><input type="number" inputmode="numeric" name="min" min="1" max="1440" value="${l?.minutes ?? ''}"></div>
    <div class="field"><label>メモ（任意）</label><input name="note" value="${esc(l?.note || '')}"></div>
    ${l ? '' : '<p class="small muted">事業の作業時間は「生活スケジュール」の事業作業から、筋トレは筋トレの記録から入れてください（同じ時間を二重に入れないため、ここでは事業を選べません）。</p>'}
  </div>`);
  const f = (n) => body.querySelector(`[name=${n}]`).value;
  const sync = () => { body.querySelector('[data-new]').style.display = f('cat') === '__new' ? '' : 'none'; };
  body.querySelector('[name=cat]').onchange = sync; sync();
  const actions = [{ label: 'キャンセル', value: false }];
  if (l) actions.push({ label: '削除', cls: 'btn-ghost', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', onClick: async () => {
    const min = Math.round(Number(f('min')));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f('date'))) { toast('日付を入力してください', 'err'); return false; }
    if (!(min >= 1 && min <= 1440)) { toast('時間は1〜1440分で入力してください', 'err'); return false; }
    let cat = f('cat');
    if (cat === '__new') {
      const name = f('newcat').trim();
      if (!name) { toast('項目の名前を入力してください', 'err'); return false; }
      const ex = tcats.find((x) => x.name === name);
      cat = ex ? ex.id : (await saveRow('categories', { kind: 'time', name, cost_type: null, domain_code: f('dom'), color: null, sort: tcats.length, archived_at: null })).id;
    }
    await saveRow('time_logs', { source: 'manual', deleted_at: null, ...(l || {}), date: f('date'), domain_code: f('dom'), category_id: cat, minutes: min, note: f('note').trim() || null });
    toast('保存しました'); rerender(); return true;
  } });
  const r = await modal({ title: l ? '時間の記録を編集' : '時間を記録', body, draftKey: l ? null : 'time-log-new', actions });
  if (r === 'del') {
    if (!(await confirmDialog('記録を削除', 'この時間の記録を削除します。', '削除'))) return;
    await removeRow('time_logs', l); toast('削除しました'); rerender();
  }
}
