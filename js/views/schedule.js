// 今日の予定（ホームと時間管理「今日」で同じカード）、時間管理の「予定」（一覧・週間）、面談・事業作業の入力
import * as db from '../db.js';
import { h, esc, today, addDays, weekStart, jpDate, toast, modal, confirmDialog, fmt, dayTime, dayMin, dayClock, to24, timeSel, bindTimeSel } from '../util.js';
import { getPlan, DOW_JP, dowOf, isTrainingDay, trainedTitle, menuDoneDate } from '../plan.js';
import { exerciseMap } from '../data.js';
import { loadLifeData, daySchedule, weekSummary, daysUntil, setDayPlan, setWeekMode, addBizLog, deleteBizLog, saveMeeting, deleteMeeting, hm, hShort, slotOf, SLOT_JP, FLOW_ITEMS, flowTimes, flowLabel, flowHidden, saveFlowItem, resetFlowItem, getLife, saveLife } from '../life.js';
import { recoveryForm } from './recovery.js';
import { loadAgenda, agendaOn, agendaBetween, clock, syncText, topicOf, ANNIV, ANNIV_COLOR } from '../agenda.js';
import { catOf } from '../calendarSync.js';

const KIND_IC = { wake: '☀', gym: '🏋', biz: '💼', prep: '🚪', work: '🍽', meet: '🤝', bed: '☾' };
// 予定の分類ごとのアイコン（色分けC案と対。完了は ✓）
const CAT_IC = { meet: '🤝', move: '🚗', trip: '📍', money: '📦', work: '🍽', biz: '💼', train: '🏋', learn: '📚', other: '⚪', none: '⚪' }; // 本人指定（2026-12-27）
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);

// ---- 事業作業：計測・記録 ----
async function toggleTimer(d) {
  const t = await db.getSetting('bizTimer', null);
  if (!t) { await db.setSetting('bizTimer', { startedAt: new Date().toISOString(), date: today(), slot: slotOf() }); toast('事業作業の計測を開始'); return; }
  const min = Math.round((Date.now() - new Date(t.startedAt).getTime()) / 60000);
  await db.setSetting('bizTimer', null);
  if (min < 1) { toast('1分未満のため記録しませんでした', 'err'); return; }
  if (min > 8 * 60) { toast(`計測が${hm(min)}になったため記録しませんでした。手入力で記録してください`, 'err'); return; }
  await addBizLog({ date: t.date, min, slot: t.slot, memo: '', via: 'timer' });
  toast(`事業作業 ${hm(min)} を記録`);
}
export async function bizForm(date = today(), preset = null) {
  const body = h(`<div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>日付</label><input type="date" name="date" value="${date}"></div>
    <div class="field" style="flex:1 1 0"><label>時間帯</label><select name="slot">${Object.entries(SLOT_JP).map(([k, v]) => `<option value="${k}" ${k === slotOf() ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
    <div class="field"><label>作業時間</label><div class="chips">${[30, 60, 90, 120, 180].map((m) => `<button type="button" class="chip" data-m="${m}">${hm(m)}</button>`).join('')}</div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>時間（分）</label><input type="number" inputmode="numeric" name="min" value="${preset ?? ''}" placeholder="例 50"></div>
    <div class="field" style="flex:2 1 0"><label>内容（任意）</label><input name="memo" placeholder="例 資料づくり"></div></div>
    <p class="small muted" style="margin:0">本業の休憩時間は食事と休息用。事業作業は入れない。</p></div>`);
  body.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { body.querySelector('[name=min]').value = b.dataset.m; }; });
  return modal({ title: '事業作業を記録', body, draftKey: 'bizLog', actions: [{ label: 'キャンセル', value: false }, { label: '記録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const min = Number(w.querySelector('[name=min]').value), dt = w.querySelector('[name=date]').value;
    if (!dt || !(min > 0) || min > 16 * 60) { toast('日付と時間（1〜960分）を入力してください', 'err'); return false; }
    await addBizLog({ date: dt, min: Math.round(min), slot: w.querySelector('[name=slot]').value, memo: w.querySelector('[name=memo]').value.trim() });
    toast(`事業作業 ${hm(Math.round(min))} を記録`);
  } }] });
}

// ---- 面談・予定 ----
// preset：Taska の打ち合わせから登録する時の初期値 { with, title, start, calId }
export async function meetingForm(date = today(), m = null, preset = null) {
  const d = await loadLifeData();
  const people = [...new Set([...d.life.people, ...d.meetings.map((x) => x.with).filter(Boolean)])];
  const body = h(`<div>
    <div class="field"><label>日付</label><input type="date" name="date" value="${m?.date || date}"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>開始</label>${timeSel('start', m?.start || preset?.start || '12:00')}</div>
    <div class="field" style="flex:1 1 0"><label>終了</label>${timeSel('end', m?.end || '', { empty: true, end: true })}</div></div>
    <div class="field"><label>相手</label><div class="chips" style="margin-bottom:6px">${people.map((p) => `<button type="button" class="chip ${(m?.with || preset?.with) === p ? 'active' : ''}" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div><input name="with" value="${esc(m?.with || preset?.with || '')}" placeholder="名前を入力"></div>
    <div class="field"><label>内容（任意）</label><input name="title" value="${esc(m?.title || preset?.title || '')}" placeholder="例 打ち合わせ"></div>
    <p class="small muted" style="margin:0">1日は5:00〜29:00です。深夜は24〜29時（翌1:00 は 25:00）で選べます。終了が23時以降の時は、終了30分後を就寝予定として計算し、翌朝の睡眠が5時間30分以下なら翌朝の筋トレを休養にします。</p></div>`);
  bindTimeSel(body);
  body.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { body.querySelector('[name=with]').value = b.dataset.p; body.querySelectorAll('[data-p]').forEach((x) => x.classList.toggle('active', x === b)); }; });
  const actions = [{ label: 'キャンセル', value: false }];
  if (m) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('面談を削除', `${jpDate(m.date)} ${clock(m.start)}〜 ${m.with} の予定を削除します。`))) return false; await deleteMeeting(m.id); toast('削除しました'); } });
  actions.push({ label: m ? '保存' : '登録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value.trim();
    if (!v('date') || !v('start') || !v('with')) { toast('日付・開始・相手を入力してください', 'err'); return false; }
    await saveMeeting({ ...(m ? { id: m.id } : preset?.calId ? { calId: preset.calId } : {}), date: v('date'), start: v('start'), end: v('end'), with: v('with'), title: v('title') });
    toast(m ? '保存しました' : '面談を登録しました');
  } });
  return modal({ title: m ? '面談を編集' : '面談・打ち合わせを追加', body, actions });
}

// ---- 1日の変更（休養・勤務・事業目標・就寝予定） ----
async function dayForm(date) {
  const d = await loadLifeData(); const plan = await getPlan();
  const s = daySchedule(d, plan, date); const o = s.override;
  const body = h(`<div>
    <p class="small muted" style="margin-top:0">${jpDate(date)}だけの変更です（その日以外の予定は変わりません）。</p>
    <div class="field"><label>筋トレ</label><div class="seg" data-k="train">
      <button type="button" data-v="auto" class="${!o.trainRest && !o.trainOn ? 'active' : ''}">予定どおり</button>
      <button type="button" data-v="rest" class="${o.trainRest ? 'active' : ''}">休養にする</button>
      ${s.pd.items?.length ? `<button type="button" data-v="on" class="${o.trainOn ? 'active' : ''}">やる</button>` : ''}</div>
      <div class="small muted" style="margin-top:4px">予定：${s.pd.items?.length ? esc(s.pd.title) : '休養日'}${s.trainWhy ? `（${esc(s.trainWhy)}）` : ''}</div></div>
    <div class="field"><label>本業</label><div class="seg" data-k="work">
      <button type="button" data-v="auto" class="${!o.workOff && !o.workOn ? 'active' : ''}">いつもどおり</button>
      <button type="button" data-v="off" class="${o.workOff ? 'active' : ''}">休み</button>
      <button type="button" data-v="on" class="${o.workOn ? 'active' : ''}">出勤</button></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>事業の目標（分）</label><input type="number" inputmode="numeric" name="biz" value="${o.bizTargetMin ?? ''}" placeholder="${s.bizTarget}"></div>
    <div class="field" style="flex:1 1 0"><label>就寝予定</label>${timeSel('bed', o.bedPlan || '', { empty: true, end: true })}</div></div>
    <div class="field"><label>メモ（任意）</label><input name="note" value="${esc(o.note || '')}"></div>
    <p class="small muted" style="margin:0">就寝予定を25:30（翌1:30）などにすると、翌朝の睡眠時間を計算し、5時間30分以下なら翌朝の筋トレを休養にします。</p></div>`);
  bindTimeSel(body);
  body.querySelectorAll('.seg').forEach((g) => g.querySelectorAll('button').forEach((b) => { b.onclick = () => g.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); }));
  return modal({ title: `予定を変更｜${jpDate(date)}`, body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const sel = (k) => w.querySelector(`[data-k=${k}] .active`)?.dataset.v;
    const tr = sel('train'), wk = sel('work'); const biz = w.querySelector('[name=biz]').value;
    await setDayPlan(date, { trainRest: tr === 'rest', trainOn: tr === 'on', workOff: wk === 'off', workOn: wk === 'on', bizTargetMin: biz === '' ? null : Math.max(0, Math.round(Number(biz))), bedPlan: w.querySelector('[name=bed]').value || null, note: w.querySelector('[name=note]').value.trim() || null });
    toast('予定を変更しました');
  } }] });
}

// 色の見方（本人決定 2026-12-27 C案）。自動で分け、予定をタップして「色（分類）」で変えられる
const LEGEND = ['meet', 'move', 'trip', 'money', 'other'];
export const colorLegend = () => h(`<div class="cat-legend small" style="display:flex;flex-wrap:wrap;gap:4px 12px;align-items:center;margin:10px 0 2px;color:var(--muted)">
  ${LEGEND.map((id) => { const c = catOf(id); return `<span style="white-space:nowrap">${CAT_IC[id]} <span style="color:${c[2]}">${esc(c[1])}</span></span>`; }).join('')}
  <span style="white-space:nowrap">🎂 <span style="color:${ANNIV_COLOR}">記念日</span></span>
  <span style="white-space:nowrap"><span style="color:var(--green)">✓</span> 完了</span>
  <span style="flex-basis:100%">色は自動。予定をタップすると変えられます。</span></div>`);
// ---- 予定の部品（目立たせる行・詳細を開く） ----
const planTime = (p) => (p.t ? `${esc(clock(p.t))}${p.e ? `<small>〜${esc(clock(p.e, true))}</small>` : ''}` : '終日');
const planSub = (p) => [
  p.range || '', 
  p.state === 'done' ? ((p.taska || p.ref)?.auto_done ? '完了（自動）' : '完了') : p.state === 'past' ? '時刻を過ぎています' : '',
].filter(Boolean).map(esc).join('・');
// 記念日の行（恩返しする人から自動で出す。タップで人物の詳細へ）。from：予定画面では、どこから来た予定かを添える
function annivRow(p, { from = false } = {}) {
  const el = h(`<button type="button" class="hs-row hs-plan hs-anniv ${p.state}" style="--c:${p.color}"><span class="hs-t">終日</span><span class="hs-ic">${p.ic}</span>
    <span class="hs-l"><em>記念日${p.nth ? `・${esc(p.nth)}` : ''}</em>${esc(p.title)}<small>${from ? '恩返しする人から自動反映' : p.ref.kind === 'other' ? '大切な日' : 'お祝い・感謝を伝える'}</small></span><span class="hs-go">›</span></button>`);
  el.onclick = (e) => { e.stopPropagation(); openPlan(p); };
  return el;
}
// plain：枠なしの控えめな行（ホームの「1日の流れ」用。先頭に目立つ枠があるため）。head：ホームの先頭の枠（24:00 の予定は「今日中・期限 24:00」と出す）
export function planRow(p, onChange, { dayLabel = false, plain = false, head = false } = {}) {
  if (p.src === ANNIV) return annivRow(p, { from: !head });
  const until = head && p.midnight;
  const time = until ? '今日中' : dayLabel && !p.t && p.src === 'taska' && p.ref.kind === 'reminder' ? '終日' : planTime(p);
  const el = h(`<button type="button" class="hs-row ${plain ? 'hs-plain' : 'hs-plan'} ${p.state}" style="--c:${p.color}">
    <span class="hs-t">${time}</span><span class="hs-ic">${p.state === 'done' ? '✓' : CAT_IC[p.cat] || '⚪'}</span>
    <span class="hs-l">${esc(p.title)}${(() => { const sub = [planSub(p), until && !p.done ? '期限 24:00' : ''].filter(Boolean).join('・'); return sub ? `<small>${sub}</small>` : ''; })()}</span><span class="hs-go">›</span></button>`);
  el.onclick = (e) => { e.stopPropagation(); openPlan(p, onChange); };
  return el;
}
export async function openPlan(p, onChange) {
  if (p.src === ANNIV) { location.hash = `#people?id=${encodeURIComponent(p.person.id)}`; return; }
  if (p.src === 'meet') { if (await meetingForm(p.date, p.ref)) onChange(); return; }
  if (p.src === 'event') { const { eventForm } = await import('./time.js'); await eventForm(p.ref, null); return; }
  const { calDetail } = await import('./calSync.js');
  if (await calDetail(p.ref) === 'meet') {
    if (await meetingForm(p.date, null, { with: p.with || '', title: topicOf(p), start: p.t || '', calId: p.ref.id })) onChange();
  }
}

// 「今日の予定」カード（ホームと時間管理「今日」で共通）：予定を目立つ行で、1日の流れ（起床・筋トレ・本業など）と一緒に出す。
// 流れの行には記録から分かる完了状態を重ねる（記録が無いものは完了にしない）。
// menuEl：筋トレの今日のメニュー（簡潔版）。home：ホームでは「今日中のタスク」もこのカードにまとめる
export async function todayPlanCard(onChange, { menuEl = null, home = false, showFlow = true, showSleep = true } = {}) {
  const t = today();
  const [d, plan, ag] = await Promise.all([loadLifeData(), getPlan(), loadAgenda()]);
  const { plans, todo } = agendaOn(ag, t);
  const s = daySchedule(d, plan, t);
  const left = daysUntil(d.life, t);
  const rec = s.actual.rec;
  const running = d.bizTimer;
  let bizShown = false;
  const rowState = (b) => {
    if (!showSleep && (b.kind === 'wake' || b.kind === 'bed')) return {}; // ホームで睡眠を出さない設定：時刻の目安だけ
    if (b.kind === 'wake') return rec?.wakeTime ? { done: true, note: `${esc(clock(rec.wakeTime))}に起床` } : { note: '起床時刻は未記録' };
    if (b.kind === 'gym') return s.actual.trained ? { done: true, note: '記録あり' } : { note: '未記録' };
    if (b.kind === 'biz' && !bizShown) { bizShown = true; return { done: s.actual.bizMin >= s.bizTarget && s.bizTarget > 0, note: `今日 ${hm(s.actual.bizMin) === '0時間' ? '0分' : hm(s.actual.bizMin)} / 目標 ${hm(s.bizTarget)}` }; }
    if (b.kind === 'bed') return rec?.sleepMin != null ? { note: `昨夜の睡眠 ${hm(rec.sleepMin)}` } : {};
    return {};
  };
  const flow = s.blocks.filter((b) => b.kind !== 'meet').map((b) => { // 面談は「予定」の行で出す
    const st = rowState(b);
    const el = h(`<button type="button" class="hs-row k-${b.kind} ${st.done ? 'done' : ''}">
      <span class="hs-t">${esc(clock(b.t, b.kind === 'bed'))}${b.e ? `<small>〜${esc(clock(b.e, true))}</small>` : ''}</span>
      <span class="hs-ic">${st.done ? '✓' : KIND_IC[b.kind] || '・'}</span>
      <span class="hs-l">${esc(b.label)}${st.note ? `<small>${st.note}</small>` : ''}</span><span class="hs-go">›</span></button>`);
    el.onclick = async () => {
      if (!showSleep && (b.kind === 'wake' || b.kind === 'bed')) { location.hash = '#schedule?tab=habits'; return; }
      if (b.kind === 'wake' || (b.kind === 'bed' && !rec)) { if (await recoveryForm(rec || null)) onChange(); return; }
      if (b.kind === 'gym') { location.hash = s.actual.trained ? '#training' : '#training?new=1&plan=1'; return; }
      if (b.kind === 'bed') { location.hash = '#recovery'; return; }
      if (b.kind === 'biz') { if (await bizForm(t)) onChange(); return; }
      if (await dayForm(t)) onChange();
    };
    return { m: dayMin(b.t, b.kind === 'bed') ?? 9999, o: 1, el };
  });
  // 1日の流れの中に予定を時刻順で入れる。時刻が決まっていない予定は「今日中」のまま、その日の終わりに置く（時刻は作らない）
  // ホームでは、見落とさないように予定だけを先頭にもまとめて出す
  // 記念日は終日なので先頭に1回だけ出す（ホームは上の枠にあるので流れの中には重ねない）
  const flowPlans = plans.filter((p) => !(home && p.src === ANNIV)).map((p) => ({ m: p.src === ANNIV ? -1 : p.t ? p.sort : 23 * 60 + 59, o: 0, el: planRow(p, onChange, { plain: home }) }));
  const dayFlow = [...flowPlans, ...flow].sort((a, b) => a.m - b.m || a.o - b.o);
  const heads = home ? [...plans.filter((p) => !p.done), ...plans.filter((p) => p.done)].map((p) => ({ el: planRow(p, onChange, { head: true }) })) : [];
  const rows = [...heads, ...(home && showFlow ? [{ el: h('<div class="hs-day hs-flowhead"><span>1日の流れ</span><a class="small" href="#schedule?tab=habits">毎日の時間を変更 ›</a></div>') }] : []), ...(showFlow ? dayFlow : [])];
  const card = h(`<div class="card full home-sched"><h2><span class="hs-title">${home ? `予定　${esc(jpDate(t))}` : `今日の予定｜${jpDate(t)}`}</span>${plans.length ? `<span class="hs-count">${plans.length}件</span>` : ''}${home ? `<a href="#schedule?tab=plan&w=${t}" class="small">週間 ›</a>` : ''}</h2>
    ${plans.length ? '' : '<p class="small muted" style="margin:0 0 4px">面談・カレンダーの予定は入っていません。</p>'}
    <div class="hs-list"></div>
    <div class="hs-todo-slot"></div>
    ${s.notes.length ? `<div class="life-note">${s.notes.map(esc).join('<br>')}</div>` : ''}
    <div class="hs-menu"></div>
    <div class="row life-acts"><button class="btn btn-sm" data-a="ev">＋予定</button><button class="btn btn-sm" data-a="meet">＋面談</button><button class="btn btn-sm" data-a="day">今日だけ変更</button>
      <button class="btn btn-sm ${running ? 'btn-danger' : 'btn-primary'}" data-a="timer">${running ? `■ 事業作業を終了（${dayTime(running.startedAt)}開始）` : '▶ 事業作業を開始'}</button></div>
    <div class="small muted hs-foot">${left >= 0 ? `<span>4/30まで残り${left}日</span>` : ''}<a href="#calendar" ${ag.stale ? 'class="stale"' : ''}>Taskaの最終同期 ${esc(syncText(ag.lastSyncAt))} ›</a></div></div>`);
  const list = card.querySelector('.hs-list');
  rows.forEach((r) => list.appendChild(r.el));
  if (plans.length || home) { const lg = h('<details class="legend-fold"><summary>色の見方</summary></details>'); lg.appendChild(colorLegend()); card.insertBefore(lg, card.querySelector('.hs-foot')); }
  // ホーム：今日・今週・今後をワンタップで切り替え（画面は移らない。本人要望 2026-12-27）
  if (home) {
    const dayNodes = [...list.children];
    const seg = h('<div class="seg hs-range" style="margin:0 0 10px"><button type="button" data-r="day" class="active">今日</button><button type="button" data-r="week">今週</button><button type="button" data-r="later">今後</button></div>');
    card.insertBefore(seg, list);
    const show = (r) => {
      seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.r === r));
      const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8, 10)}`;
      card.querySelector('.hs-title').textContent = r === 'day' ? `予定　${jpDate(t)}` : r === 'week' ? `予定　${md(t)}〜${md(addDays(t, 6))}` : '予定　これから60日';
      const cnt = card.querySelector('.hs-count'); if (cnt) cnt.style.display = r === 'day' ? '' : 'none';
      card.querySelector('.hs-todo-slot').style.display = r === 'day' ? '' : 'none';
      list.innerHTML = '';
      if (r === 'day') { dayNodes.forEach((n) => list.appendChild(n)); return; }
      const from = r === 'week' ? t : addDays(t, 1), to = r === 'week' ? addDays(t, 6) : addDays(t, 60);
      const ps = agendaBetween(ag, from, to).plans.filter((p) => p.src !== ANNIV || p.date === t); // ホームに出す記念日は当日だけ（本人の仕様 2027-01-02）。先の分は「予定・タスク」で見る
      if (!ps.length) { list.appendChild(h(`<p class="small muted" style="margin:6px 0">${r === 'week' ? '今週' : 'これから60日'}の予定はありません。</p>`)); return; }
      let day = null;
      for (const p of ps) {
        if (p.date !== day) { day = p.date; list.appendChild(h(`<div class="hs-day ${day === t ? 'today' : ''}">${esc(jpDate(day))}${day === t ? '・今日' : day === addDays(t, 1) ? '・明日' : ''}</div>`)); }
        list.appendChild(planRow(p, onChange, { dayLabel: true }));
      }
    };
    seg.querySelectorAll('button').forEach((b) => { b.onclick = (e) => { e.stopPropagation(); show(b.dataset.r); }; });
  }
  if (home && todo.length) {
    const { taskaRow } = await import('./calSync.js');
    const det = h(`<details class="hs-todo"><summary><span>今日中のタスク</span><b>${todo.filter((x) => x.status === 'done').length} / ${todo.length} 完了</b></summary><div></div></details>`);
    [...todo].sort((a, b) => (a.status === 'done') - (b.status === 'done')).forEach((x) => det.lastElementChild.appendChild(taskaRow(x)));
    card.querySelector('.hs-todo-slot').appendChild(det);
  }
  if (menuEl) card.querySelector('.hs-menu').appendChild(menuEl);
  card.querySelector('[data-a=ev]').onclick = async () => { const { eventForm } = await import('./time.js'); eventForm(null, t); };
  card.querySelector('[data-a=day]').onclick = async () => { if (await dayForm(t)) onChange(); };
  card.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(t)) onChange(); };
  card.querySelector('[data-a=timer]').onclick = async () => { await toggleTimer(d); onChange(); };
  return { card, life: d.life };
}

// ---- 時間管理「予定・タスク」：予定・面談・タスクの一覧と、週間スケジュール ----
export async function renderPlanTab(c, params = {}) {
  const t = today();
  const ws = weekStart(/^\d{4}-\d{2}-\d{2}$/.test(params.w || '') ? params.w : today());
  const [d, plan, ag] = await Promise.all([loadLifeData(), getPlan(), loadAgenda()]);
  const w = weekSummary(d, plan, ws, t);
  const rerender = () => { c.innerHTML = ''; renderPlanTab(c, params); };
  c.classList.add('sched-stack'); // カード同士の間隔（重なり防止）

  // 予定（面談・アプリの予定・Taska）とタスクを、日付順の1つの一覧にする。表示するだけで保存先はそれぞれ元のまま
  const [T, { taskaRow }] = await Promise.all([import('./time.js'), import('./calSync.js')]);
  const { tasks } = await T.load();
  const show = ['meet', 'task', 'anniv', 'done'].includes(params.show) ? params.show : 'all';
  const { plans, todo } = agendaBetween(ag, t, addDays(t, 27));
  const later = agendaBetween(ag, addDays(t, 28), addDays(t, 400)).plans.filter((p) => p.src === 'taska' || (p.src === ANNIV && p.date < addDays(t, 365))); // 4週間より先は Taska・タスクと、1年先までの記念日だけ（繰り返しの予定で埋めない）
  const reminders = ag.taska.map((x) => x.ref).filter((x) => x.kind === 'reminder');
  const open = tasks.filter((x) => x.status !== 'done');
  const isTask = (p) => p.src === 'taska' && p.ref.kind === 'reminder' && !p.meet;
  // 1件 = { d: 日付（なしは空）, m: 並び順, el }
  const upcoming = [
    ...[...plans, ...later].filter((p) => show === 'all' || (show === 'meet' ? p.meet : show === 'anniv' ? p.src === ANNIV : isTask(p))).map((p) => ({ d: p.date, m: p.sort, el: () => planRow(p, rerender, { dayLabel: p.date !== t }) })),
    ...(show === 'meet' || show === 'anniv' ? [] : [
      ...open.filter((x) => !x.due_date || x.due_date >= t).map((x) => ({ d: x.due_date || '', m: 3000 + x.priority, el: () => T.taskRow(x, t) })),
      ...todo.filter((x) => x.kind === 'reminder' && x.status !== 'done').map((x) => ({ d: x.date, m: 4000, el: () => taskaRow(x) })),
    ]),
  ].sort((a, b) => (a.d || '9999').localeCompare(b.d || '9999') || a.m - b.m);
  const late = [
    ...open.filter((x) => x.due_date && x.due_date < t).map((x) => ({ d: x.due_date, el: () => T.taskRow(x, t) })),
    ...reminders.filter((x) => x.status !== 'done' && x.date < t).map((x) => ({ d: x.date, el: () => taskaRow(x, { showDate: true }) })),
  ].sort((a, b) => b.d.localeCompare(a.d));
  const FILTERS = [['all', 'すべて'], ['meet', '面談'], ['task', 'タスク'], ['anniv', '記念日'], ['done', '完了済み']];
  const uc = h(`<div class="card"><h2><span>予定とタスク</span></h2>
    <div class="row life-acts" style="margin:0 0 10px"><button class="btn btn-sm btn-primary" data-a="ev">＋予定</button><button class="btn btn-sm btn-primary" data-a="task">＋タスク</button><button class="btn btn-sm" data-a="meet">＋面談</button></div>
    <div class="seg hs-filter">${FILTERS.map(([k, l]) => `<button class="${k === show ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>
    <div class="hs-late"></div><div class="hs-list"></div>
    <div class="small muted hs-foot"><a href="#calendar" ${ag.stale ? 'class="stale"' : ''}>Taskaの最終同期 ${esc(syncText(ag.lastSyncAt))} ›</a></div></div>`);
  const list = uc.querySelector('.hs-list');
  if (show === 'done') {
    const done = [
      ...tasks.filter((x) => x.status === 'done').map((x) => ({ d: x.done_on || '', el: () => T.taskRow(x, t) })),
      ...reminders.filter((x) => x.status === 'done').map((x) => ({ d: x.date, el: () => taskaRow(x, { showDate: true }) })),
    ].sort((a, b) => b.d.localeCompare(a.d));
    done.slice(0, 200).forEach((x) => list.appendChild(x.el()));
    if (done.length > 200) list.appendChild(h('<p class="small muted">新しい200件までを表示しています。</p>'));
    if (!done.length) list.innerHTML = '<p class="muted small">完了したタスクはありません。</p>';
  } else {
    if (late.length && show !== 'meet' && show !== 'anniv') {
      const det = h(`<details class="hs-todo"><summary><span>期限切れのタスク</span><b>${late.length}件</b></summary><div></div></details>`);
      late.slice(0, 200).forEach((x) => det.lastElementChild.appendChild(x.el()));
      if (late.length > 200) det.lastElementChild.appendChild(h('<p class="small muted">新しい200件までを表示しています。</p>'));
      uc.querySelector('.hs-late').appendChild(det);
    }
    let day = null;
    for (const x of upcoming) {
      if (x.d !== day) { day = x.d; list.appendChild(h(`<div class="hs-day ${day === t ? 'today' : ''}">${day ? `${jpDate(day)}${day === t ? '・今日' : day === addDays(t, 1) ? '・明日' : ''}` : '期限なし'}</div>`)); }
      list.appendChild(x.el());
    }
    if (!upcoming.length) list.innerHTML = `<p class="muted small">これからの${{ all: '予定・タスク', meet: '面談・打ち合わせ', task: 'タスク', anniv: '記念日' }[show]}はありません。${show === 'anniv' ? '<a href="#people">「恩返しする人」</a>に登録すると、ここに自動で出ます。' : ''}</p>`;
  }
  if (reminders.length) uc.insertBefore(h('<p class="small muted" style="margin:8px 0 0">Taskaの項目の完了・編集は、Taskaで行うと次の同期で反映されます。</p>'), uc.querySelector('.hs-foot'));
  uc.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { location.hash = `#schedule?tab=plan${b.dataset.f === 'all' ? '' : `&show=${b.dataset.f}`}`; }; });
  uc.querySelector('[data-a=ev]').onclick = () => T.eventForm(null, t);
  uc.querySelector('[data-a=task]').onclick = () => T.taskForm(null);
  uc.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(t)) rerender(); };
  uc.insertBefore(colorLegend(), uc.querySelector('.hs-foot'));
  c.appendChild(uc);
  if (show === 'done') return;

  // 週間スケジュール（まとめ＋月〜日）
  const end = addDays(ws, 6);
  const wc = h(`<div class="card" id="week"><h2><span>週間スケジュール</span><button class="btn btn-sm" data-a="cfg">基本設定</button></h2>
    <div class="wk-nav"><button class="btn btn-sm btn-ghost" data-nav="-7" aria-label="前の週">‹</button><b>${jpDate(ws)}〜${jpDate(end)}</b><button class="btn btn-sm btn-ghost" data-nav="7" aria-label="次の週">›</button></div>
    <div class="wk-mode"><span class="small muted">この週の筋トレ</span><div class="seg"><button data-m="4" class="${w.mode === 4 ? 'active' : ''}">週4回</button><button data-m="5" class="${w.mode === 5 ? 'active' : ''}">週5回（土曜追加）</button></div></div>
    <div class="wk-stats">
      <div><div class="label">筋トレ</div><div class="value">${w.trainedCount}<small> / ${w.mode}回</small></div><div class="sub">${w.trainedCount >= 4 ? '週4〜5回の目標を達成 ✓' : `目標 週4〜5回`}</div></div>
      <div><div class="label">事業作業</div><div class="value">${hShort(w.bizMin)}<small> / ${hShort(w.bizTarget)}</small></div><div class="progress"><div style="width:${pct(w.bizMin, w.bizTarget)}%"></div></div>${w.periodDays < 7 ? `<div class="sub">期間内${w.periodDays}日で按分</div>` : ''}</div>
      <div><div class="label">起床 ${esc(d.life.wake)}</div><div class="value">${w.wakeOk}<small> / ${w.wakeRecorded}日</small></div><div class="sub">${w.wakeRecorded ? '起床時刻を記録した日のうち' : '起床時刻は未記録'}</div></div>
      <div><div class="label">睡眠（平均）</div><div class="value" style="font-size:20px">${w.sleepAvg != null ? hm(w.sleepAvg) : '—'}</div><div class="sub">記録 ${w.sleepRecorded}日・体重 ${w.weightDays}日</div></div>
    </div>
    <p class="small muted" style="margin:12px 0 8px">日をタップすると、その日だけの休養・勤務・就寝予定を変更できます。</p><div class="wk-days"></div></div>`);
  wc.querySelector('[data-a=cfg]').onclick = async () => { if (await lifeSettingsForm()) rerender(); };
  wc.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { location.hash = `#schedule?tab=plan&w=${addDays(ws, Number(b.dataset.nav))}`; }; });
  wc.querySelectorAll('[data-m]').forEach((b) => { b.onclick = async () => { await setWeekMode(ws, Number(b.dataset.m)); toast(`この週を週${b.dataset.m}回に設定`); rerender(); }; });
  const box = wc.querySelector('.wk-days');
  const wk = agendaBetween(ag, ws, end).plans;
  const exMap = await exerciseMap();
  for (const s of w.days) {
    const rec = s.actual.rec;
    const past = s.date < t, isT = s.date === t;
    // 実施した日は、予定ではなく実際にやったメニューを出す。予定と違う時は予定も小さく添える
    const didTitle = trainedTitle(d.sessions, s.date, exMap);
    const movedTo = !didTitle && isTrainingDay(s.pd) ? menuDoneDate(d.sessions, s.date, s.dow) : null;
    const trainTxt = didTitle ? `<span class="green">✓ ${esc(didTitle)}</span>${didTitle !== s.pd.title ? `<small class="muted wd-sub">予定：${esc(s.pd.title)}</small>` : ''}`
      : movedTo ? `${esc(s.pd.title)} <small class="muted wd-sub">${DOW_JP[dowOf(movedTo)]}曜に実施</small>` : s.train ? `${esc(s.pd.title)}${s.date < t ? ' <span class="red small">未実施</span>' : ''}` : `<span class="muted">${esc(s.trainWhy || '休養')}</span>`;
    const row = h(`<div role="button" tabindex="0" class="wk-day ${isT ? 'today' : ''} ${past ? 'past' : ''}">
      <div class="wd"><b>${DOW_JP[s.dow]}</b><small>${s.date.slice(5).replace('-', '/')}</small></div>
      <div class="wd-body"><div class="wd-plans"></div>${s.inPeriod ? `
        <div class="wd-l"><span class="k">本業</span>${s.work ? '勤務' : '<span class="blue">休み</span>'}</div>
        <div class="wd-l"><span class="k">筋トレ</span>${trainTxt}</div>
        <div class="wd-l"><span class="k">事業</span>${s.actual.bizMin ? `<b>${hShort(s.actual.bizMin)}</b>` : past || isT ? '0h' : ''}<span class="muted"> / ${hShort(s.bizTarget)}</span></div>
        <div class="wd-l"><span class="k">睡眠</span>${rec?.sleepMin != null ? `${hm(rec.sleepMin)} <span class="badge badge-real">実績</span>` : past ? '<span class="muted">未記録</span>' : `<span class="muted">就寝予定 ${esc(s.bed ? clock(s.bed, true) : `${clock(d.life.bedFrom)}〜${clock(d.life.bedTo, true)}`)}</span>`}</div>
        ${s.override.note ? `<div class="wd-l"><span class="k">メモ</span>${esc(s.override.note)}</div>` : ''}`
      : `<div class="wd-l muted">生活スケジュールの期間外${s.actual.trained ? `・<span class="green">✓ 筋トレ ${esc(didTitle)}</span>` : ''}${rec?.sleepMin != null ? `・睡眠 ${hm(rec.sleepMin)}` : ''}</div>`}
      </div></div>`);
    for (const p of wk.filter((x) => x.date === s.date)) {
      const b = h(`<button type="button" class="wd-plan ${p.state}" style="--c:${p.color}">${p.state === 'done' ? '✓ ' : ''}${p.src === ANNIV ? `${p.ic} ` : ''}${p.t ? `${esc(clock(p.t))} ` : ''}${esc(p.title)}</button>`);
      b.onclick = (e) => { e.stopPropagation(); openPlan(p, rerender); };
      row.querySelector('.wd-plans').appendChild(b);
    }
    if (s.inPeriod) row.onclick = async () => { if (await dayForm(s.date)) rerender(); };
    box.appendChild(row);
  }
  wc.appendChild(h('<p class="small muted" style="margin:10px 0 0">予定と実績は分けて表示。できなかった日の分を翌日に詰め込まず、睡眠と回復を優先。</p>'));
  c.appendChild(wc);
  if (params.w) setTimeout(() => wc.scrollIntoView({ block: 'start' }), 30); // 週を移動した時は週間の位置を保つ
}

// ---- 時間管理「記録」：事業作業の記録（この週） ----
export async function bizLogCard(ws, onChange) {
  const t = today(), end = addDays(ws, 6);
  const logs = (await db.getSetting('bizLogs', [])).filter((l) => l.date >= ws && l.date <= end).sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
  const card = h(`<div class="card"><h2><span>事業作業の記録</span><button class="btn btn-sm" data-a="biz">＋記録</button></h2><div class="list">${logs.length ? '' : '<p class="muted small">この週の記録はありません</p>'}</div></div>`);
  for (const l of logs) {
    const r = h(`<div class="li"><div class="grow"><div class="t">${jpDate(l.date)}・${SLOT_JP[l.slot] || ''} <b>${hm(l.min)}</b></div>${l.memo ? `<div class="s">${esc(l.memo)}</div>` : ''}</div><button class="btn btn-sm btn-ghost" aria-label="削除">✕</button></div>`);
    r.querySelector('button').onclick = async () => { if (await confirmDialog('事業作業の記録を削除', `${jpDate(l.date)} ${hm(l.min)} の記録を削除します。`)) { await deleteBizLog(l.id); toast('削除しました'); onChange(); } };
    card.querySelector('.list').appendChild(r);
  }
  card.querySelector('[data-a=biz]').onclick = async () => { if (await bizForm(ws <= t && t <= end ? t : ws)) onChange(); };
  return card;
}

// ---- 時間管理「習慣」：毎日の流れ（起床・筋トレ・事業作業・本業・就寝など）の時間を変える ----
// 保存先は生活スケジュールの基本設定（lifePlan）だけ。ホームの1日の流れ・週間・睡眠の計算が同じ値を読む
export async function flowCard(onChange) {
  const L = await getLife(), T = flowTimes(L);
  const card = h(`<div class="card"><h2><span>毎日の流れ</span><span class="small muted">タップで変更</span></h2><div class="hs-list"></div>
    <div class="flow-warn"></div>
    <p class="small muted" style="margin:8px 0 0">本業と筋トレがある日の時間です。ここで変えると、ホームの「1日の流れ」と週間スケジュールにも反映されます。1日だけ変えたい時は、ホームの「今日だけ変更」を使ってください。</p></div>`);
  const keys = Object.keys(FLOW_ITEMS);
  const pos = (k) => (k === 'bed' ? dayMin(L.bedTo, true) : dayMin(T[k].t));
  keys.sort((a, b) => pos(a) - pos(b));
  for (const k of keys) {
    const off = flowHidden(L, k), x = T[k], kind = FLOW_ITEMS[k].kind;
    const noRoom = k === 'bizAm' && x.min <= 0;
    const time = k === 'bed' ? `${esc(clock(L.bedFrom))}<small>〜${esc(clock(L.bedTo, true))}</small>` : `${esc(clock(x.t))}${x.e ? `<small>〜${esc(clock(x.e, true))}</small>` : ''}`;
    const sub = off ? '流れに表示しない' : noRoom ? '時間が空いていないため表示なし' : k === 'work' ? [1, 2, 3, 4, 5, 6, 0].filter((w) => L.workDays.includes(w)).map((w) => DOW_JP[w]).join('・') || '曜日なし'
      : kind === 'biz' ? `目標 1日${hm(L.bizDayMin)}・週${hm(L.bizWeekMin)}` : k === 'gym' ? `${hm(L.gymMin)}・筋トレの日だけ` : '';
    const el = h(`<button type="button" class="hs-row k-${kind}" style="${off || noRoom ? 'opacity:.5' : ''}"><span class="hs-t">${time}</span><span class="hs-ic">${KIND_IC[kind]}</span>
      <span class="hs-l">${esc(flowLabel(L, k))}${sub ? `<small>${esc(sub)}</small>` : ''}</span><span class="hs-go">›</span></button>`);
    el.onclick = async () => { if (await flowForm(k)) onChange(); };
    card.querySelector('.hs-list').appendChild(el);
  }
  // 時間の重なりは直さずに知らせる
  const live = keys.filter((k) => !flowHidden(L, k) && k !== 'wake' && k !== 'bed' && !(k === 'bizAm' && T[k].min <= 0));
  const hits = [];
  for (let i = 1; i < live.length; i++) if (dayMin(T[live[i]].t) < dayMin(T[live[i - 1]].e, true)) hits.push(`「${flowLabel(L, live[i - 1])}」と「${flowLabel(L, live[i])}」`);
  if (hits.length) card.querySelector('.flow-warn').appendChild(h(`<div class="life-note">時間が重なっています：${esc(hits.join('、'))}</div>`));
  return card;
}
async function flowForm(k) {
  const L = await getLife(), T = flowTimes(L), it = FLOW_ITEMS[k], x = T[k];
  const time = (n, label, v, end = false) => `<div class="field" style="flex:1 1 0"><label>${label}</label>${timeSel(n, v, { end, list: false })}</div>`;
  const row = (...xs) => `<div class="row" style="gap:8px">${xs.join('')}</div>`;
  const num = (n, label, v) => `<div class="field" style="flex:1 1 0"><label>${label}</label><input type="number" inputmode="decimal" step="0.5" min="0" name="${n}" value="${v}"></div>`;
  const auto = { gym: !L.gymStart && '起床の5分後', bizAm: !(L.bizAmStart || L.bizAmEnd) && '筋トレの後から出発準備まで', bizPm: !(L.bizPmStart || L.bizPmEnd) && '本業の終わりから就寝まで' }[k];
  const F = {
    wake: () => row(time('s', '起床', L.wake)),
    prep: () => row(time('s', '開始', x.t)) + `<p class="small muted" style="margin:0">本業の開始（${esc(clock(L.workStart))}）まで続きます。</p>`,
    bed: () => row(time('s', 'この時刻から', L.bedFrom), time('e', 'この時刻まで', L.bedTo, true)),
    work: () => row(time('s', '開始', x.t), time('e', '終了', x.e, true)) + `<div class="field"><label>曜日</label><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="chip ${L.workDays.includes(d) ? 'active' : ''}" data-d="${d}">${DOW_JP[d]}</button>`).join('')}</div></div>`,
    gym: () => row(time('s', '開始', x.t), time('e', '終了', x.e, true)) + '<p class="small muted" style="margin:0">筋トレの曜日とメニューは、筋トレの「計画」で変えられます。</p>',
  };
  const biz = () => row(time('s', '開始', x.t), time('e', '終了', x.e, true)) + row(num('bd', '目標 1日（時間）', L.bizDayMin / 60), num('bw', '目標 1週間（時間）', L.bizWeekMin / 60));
  const body = h(`<div><div class="field"><label>名前</label><input name="label" maxlength="30" value="${esc(flowLabel(L, k))}"></div>
    ${(F[k] || biz)()}
    ${auto ? `<p class="small muted">今の時間は自動です（${auto}）。時間を変えると、その時間で固定します。</p>` : ''}
    ${it.canHide ? `<label class="row" style="gap:8px;align-items:center;min-height:44px"><input type="checkbox" name="show" style="width:20px;height:20px" ${flowHidden(L, k) ? '' : 'checked'}> 1日の流れに表示する</label>` : ''}</div>`);
  bindTimeSel(body);
  const S0 = body.querySelector('[name=s]').value, E0 = body.querySelector('[name=e]')?.value || '';
  body.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => b.classList.toggle('active'); });
  const q = (n) => body.querySelector(`[name=${n}]`)?.value || '';
  const bad = (m) => { toast(m, 'err'); return false; };
  return modal({ title: `毎日の流れ｜${flowLabel(L, k)}`, body, actions: [{ label: 'キャンセル', value: false },
    { label: '初期設定に戻す', value: true, onClick: async () => { await resetFlowItem(k); toast('初期設定に戻しました'); } },
    { label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
      const s = q('s'), e = q('e'), label = q('label').trim(), values = {};
      const moved = s !== S0 || e !== E0;
      if (!label) return bad('名前を入力してください');
      if (!s || (body.querySelector('[name=e]') && !e)) return bad('時刻を入力してください');
      if (['gym', 'work', 'bizAm'].includes(k) && moved && dayMin(e, true) <= dayMin(s)) return bad('終了は開始より後にしてください');
      if (k === 'wake') { if (dayMin(s) >= 1440) return bad('起床は5:00〜23:55で選んでください'); values.wake = s; }
      if (k === 'bed') Object.assign(values, { bedFrom: to24(s), bedTo: to24(e) });
      if (k === 'prep') { const m = dayMin(L.workStart) - dayMin(s); if (m < 0) return bad('本業の開始より前にしてください'); values.prepMin = m; }
      if (k === 'work') {
        const days = [...body.querySelectorAll('[data-d].active')].map((b) => Number(b.dataset.d));
        Object.assign(values, { workStart: to24(s), workEnd: to24(e), workDays: days });
      }
      // 自動の時刻は、変えた側だけを固定する（変えていなければ自動のまま）
      if (k === 'gym') { if (s !== S0) values.gymStart = to24(s); if (moved) values.gymMin = dayMin(e, true) - dayMin(s); }
      if (k === 'bizAm' || k === 'bizPm') { if (s !== S0) values[`${k}Start`] = to24(s); if (e !== E0) values[`${k}End`] = to24(e); }
      if (body.querySelector('[name=bd]')) {
        const bd = Number(q('bd')), bw = Number(q('bw'));
        if (!(bd > 0 && bd <= 24) || !(bw > 0 && bw <= 168)) return bad('目標の時間を確認してください');
        Object.assign(values, { bizDayMin: Math.round(bd * 60), bizWeekMin: Math.round(bw * 60) });
      }
      await saveFlowItem(k, { values, label, hidden: it.canHide ? !body.querySelector('[name=show]').checked : false });
      toast('毎日の流れを変更しました');
    } }] });
}

// 設定画面・週間スケジュール用：期間と筋トレの週回数（時間は時間管理「習慣」で変える）
export async function lifeSettingsForm() {
  const L = await getLife();
  const body = h(`<div>
    <div class="field"><label>期間の終わり</label><input type="date" name="until" value="${L.until}"></div>
    <div class="field"><label>筋トレの週の基本回数</label><div class="seg"><button type="button" data-wm="4" class="${L.defaultWeekMode === 4 ? 'active' : ''}">週4回</button><button type="button" data-wm="5" class="${L.defaultWeekMode === 5 ? 'active' : ''}">週5回</button></div></div>
    <p class="small muted" style="margin:0">起床・筋トレ・事業作業・本業・就寝の時間は、時間管理の「習慣」で変えられます。</p></div>`);
  body.querySelectorAll('[data-wm]').forEach((b) => { b.onclick = () => body.querySelectorAll('[data-wm]').forEach((x) => x.classList.toggle('active', x === b)); });
  return modal({ title: '生活スケジュールの基本設定', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    await saveLife({ ...(await getLife()), until: w.querySelector('[name=until]').value || L.until, defaultWeekMode: Number(w.querySelector('[data-wm].active')?.dataset.wm) || 4 });
    toast('保存しました');
  } }] });
}
