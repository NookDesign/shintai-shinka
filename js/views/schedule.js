// 生活スケジュール画面（#schedule）と、ホーム用の「今日の予定・事業・睡眠/体重」カード
import * as db from '../db.js';
import { h, esc, today, addDays, weekStart, jpDate, toast, modal, confirmDialog, fmt } from '../util.js';
import { getPlan, DOW_JP } from '../plan.js';
import { weightStats } from '../data.js';
import { loadLifeData, daySchedule, weekSummary, daysUntil, setDayPlan, setWeekMode, addBizLog, deleteBizLog, saveMeeting, deleteMeeting, hm, hShort, slotOf, SLOT_JP, toMin } from '../life.js';
import { recoveryForm } from './recovery.js';

const KIND_IC = { wake: '☀', gym: '🏋', biz: '💼', prep: '🚪', work: '🍽', meet: '🤝', bed: '☾' };
const pct = (a, b) => (b ? Math.min(100, Math.round((a / b) * 100)) : 0);
const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// 時刻の選択（0〜26時・5分刻み）。深夜は前日の続きとして「25:00」のように書ける（25:00＝翌1:00）
const p2 = (n) => String(n).padStart(2, '0');
function timeSel(name, value = '', { empty = false, maxH = 26 } = {}) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value || '');
  const hh = m ? Number(m[1]) : null, mm = m ? Number(m[2]) : null;
  const mins = Array.from({ length: 12 }, (_, i) => i * 5);
  if (mm != null && !mins.includes(mm)) mins.push(mm), mins.sort((a, b) => a - b);
  return `<div class="tsel" data-ts="${name}"><select data-h aria-label="時">${empty ? `<option value="" ${hh == null ? 'selected' : ''}>--</option>` : ''}${Array.from({ length: maxH + 1 }, (_, h) => `<option value="${h}" ${h === hh ? 'selected' : ''}>${h}${h >= 24 ? `（翌${h - 24}）` : ''}</option>`).join('')}</select><span>:</span><select data-m aria-label="分">${mins.map((x) => `<option value="${x}" ${x === mm ? 'selected' : ''}>${p2(x)}</option>`).join('')}</select><input type="hidden" name="${name}" value="${m ? `${p2(hh)}:${p2(mm)}` : ''}"></div>`;
}
function bindTimeSel(root) {
  root.querySelectorAll('.tsel').forEach((t) => {
    const hs = t.querySelector('[data-h]'), ms = t.querySelector('[data-m]'), inp = t.querySelector('input');
    const upd = () => { inp.value = hs.value === '' ? '' : `${p2(hs.value)}:${p2(ms.value)}`; inp.dispatchEvent(new Event('input', { bubbles: true })); };
    hs.onchange = upd; ms.onchange = upd;
  });
}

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
export async function meetingForm(date = today(), m = null) {
  const d = await loadLifeData();
  const people = [...new Set([...d.life.people, ...d.meetings.map((x) => x.with).filter(Boolean)])];
  const body = h(`<div>
    <div class="field"><label>日付</label><input type="date" name="date" value="${m?.date || date}"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>開始</label>${timeSel('start', m?.start || '12:00')}</div>
    <div class="field" style="flex:1 1 0"><label>終了</label>${timeSel('end', m?.end || '', { empty: true })}</div></div>
    <div class="field"><label>相手</label><div class="chips" style="margin-bottom:6px">${people.map((p) => `<button type="button" class="chip ${m?.with === p ? 'active' : ''}" data-p="${esc(p)}">${esc(p)}</button>`).join('')}</div><input name="with" value="${esc(m?.with || '')}" placeholder="名前を入力"></div>
    <div class="field"><label>内容（任意）</label><input name="title" value="${esc(m?.title || '')}" placeholder="例 打ち合わせ"></div>
    <p class="small muted" style="margin:0">深夜は「25:00（翌1:00）」のように24〜26時で選べます。終了が23時以降の時は、終了30分後を就寝予定として計算し、翌朝の睡眠が5時間30分以下なら翌朝の筋トレを休養にします。</p></div>`);
  bindTimeSel(body);
  body.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { body.querySelector('[name=with]').value = b.dataset.p; body.querySelectorAll('[data-p]').forEach((x) => x.classList.toggle('active', x === b)); }; });
  const actions = [{ label: 'キャンセル', value: false }];
  if (m) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('面談を削除', `${jpDate(m.date)} ${m.start}〜 ${m.with} の予定を削除します。`))) return false; await deleteMeeting(m.id); toast('削除しました'); } });
  actions.push({ label: m ? '保存' : '登録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value.trim();
    if (!v('date') || !v('start') || !v('with')) { toast('日付・開始・相手を入力してください', 'err'); return false; }
    await saveMeeting({ ...(m ? { id: m.id } : {}), date: v('date'), start: v('start'), end: v('end'), with: v('with'), title: v('title') });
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
    <div class="field" style="flex:1 1 0"><label>就寝予定</label>${timeSel('bed', o.bedPlan || '', { empty: true })}</div></div>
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

// ---- 部品 ----
function timeline(s) {
  return `<div class="tl">${s.blocks.map((b) => `<div class="tl-row k-${b.kind}"><span class="tl-t">${esc(b.t)}${b.e ? `<small>〜${esc(b.e)}</small>` : ''}</span><span class="tl-ic">${KIND_IC[b.kind] || '・'}</span><span class="tl-l">${esc(b.label)}</span></div>`).join('')}</div>`;
}
function sleepLine(rec) {
  if (!rec || rec.sleepMin == null) return '<span class="muted">未記録</span>';
  return `${rec.bedTime && rec.wakeTime ? `${esc(rec.bedTime)}→${esc(rec.wakeTime)}・` : ''}<b>${hm(rec.sleepMin)}</b> <span class="badge badge-real">実績</span>`;
}

// ホーム用「今日の予定」：時間順のタイムラインに、記録から分かる完了状態を重ねる（記録が無いものは完了にしない）。
// menuEl を渡すと、筋トレの行の下に今日のメニュー（簡潔版）を入れる。
export async function homeScheduleCard(onChange, menuEl = null, taska = []) {
  const t = today();
  const [d, plan] = [await loadLifeData(), await getPlan()];
  const s = daySchedule(d, plan, t);
  const left = daysUntil(d.life, t);
  const rec = s.actual.rec;
  const running = d.bizTimer;
  let bizShown = false;
  const rowState = (b) => {
    if (b.kind === 'wake') return rec?.wakeTime ? { done: true, note: `${esc(rec.wakeTime)}に起床` } : { note: '起床時刻は未記録' };
    if (b.kind === 'gym') return s.actual.trained ? { done: true, note: '記録あり' } : { note: '未記録' };
    if (b.kind === 'biz' && !bizShown) { bizShown = true; return { done: s.actual.bizMin >= s.bizTarget && s.bizTarget > 0, note: `今日 ${hm(s.actual.bizMin) === '0時間' ? '0分' : hm(s.actual.bizMin)} / 目標 ${hm(s.bizTarget)}` }; }
    if (b.kind === 'bed') return rec?.sleepMin != null ? { note: `昨夜の睡眠 ${hm(rec.sleepMin)}` } : {};
    return {};
  };
  const href = { wake: '#recovery', gym: '#training', biz: '#schedule', prep: '#schedule', work: '#schedule', bed: '#recovery' };
  // 1日は5時から（0:00〜4:59 は前日の続き）として並べる
  const toMin = (x) => { const m = String(x || '').match(/(\d{1,2}):(\d{2})/); if (!m) return 99 * 60; const v = Number(m[1]) * 60 + Number(m[2]); return v < 300 ? v + 1440 : v; };
  const blockRows = s.blocks.map((b, i) => {
    const st = rowState(b);
    return { m: toMin(b.t), i, html: `<button type="button" class="hs-row k-${b.kind} ${st.done ? 'done' : ''}" data-i="${i}">
      <span class="hs-t">${esc(b.t)}${b.e ? `<small>〜${esc(b.e)}</small>` : ''}</span>
      <span class="hs-ic">${st.done ? '✓' : KIND_IC[b.kind] || '・'}</span>
      <span class="hs-l">${esc(b.label)}${st.note ? `<small>${st.note}</small>` : ''}</span><span class="hs-go">›</span></button>` };
  });
  // Taska（リマインダー・カレンダーから取り込んだ今日の項目）。アプリの記録とは別物として「Taska」と表示
  const taskaRows = taska.map((x, j) => ({ m: x.all_day ? -1 : toMin(x.time), html: `<button type="button" class="hs-row k-taska ${x.status === 'done' ? 'done' : ''}" data-x="${j}">
      <span class="hs-t">${x.all_day ? '終日' : esc(x.time)}</span><span class="hs-ic">${x.status === 'done' ? '✓' : '◯'}</span>
      <span class="hs-l">${esc(x.title)}<small>Taska・${x.status === 'done' ? '完了' : x.status === 'past' ? '未完了（時刻経過）' : '予定'}</small></span><span class="hs-go">›</span></button>` }));
  const rows = [...blockRows, ...taskaRows].sort((a, b) => a.m - b.m).map((r) => r.html).join('');
  const card = h(`<div class="card full home-sched"><h2><span>今日の予定｜${DOW_JP[s.dow]}</span><a href="#schedule" class="small">週間 ›</a></h2>
    <div class="hs-list">${rows}</div>
    ${s.notes.length ? `<div class="life-note">${s.notes.map(esc).join('<br>')}</div>` : ''}
    <div class="hs-menu"></div>
    <div class="row life-acts"><button class="btn btn-sm" data-a="day">予定を変更</button><button class="btn btn-sm" data-a="meet">＋面談</button>
      <button class="btn btn-sm ${running ? 'btn-danger' : 'btn-primary'}" data-a="timer">${running ? `■ 事業作業を終了（${esc(new Date(running.startedAt).toTimeString().slice(0, 5))}開始）` : '▶ 事業作業を開始'}</button></div>
    ${left >= 0 ? `<div class="small muted" style="margin-top:6px">4/30まで残り${left}日</div>` : ''}</div>`);
  card.querySelectorAll('.hs-row[data-x]').forEach((el) => { el.onclick = async () => { const { calDetail } = await import('./calSync.js'); calDetail(taska[Number(el.dataset.x)]); }; });
  card.querySelectorAll('.hs-row[data-i]').forEach((el) => { el.onclick = async () => {
    const b = s.blocks[Number(el.dataset.i)];
    if (b.kind === 'meet') { const m = d.meetings.find((x) => x.id === b.id); if (await meetingForm(t, m || null)) onChange(); return; }
    if (b.kind === 'wake' || (b.kind === 'bed' && !rec)) { if (await recoveryForm(rec || null)) onChange(); return; }
    if (b.kind === 'gym') { location.hash = s.actual.trained ? '#training' : '#training?new=1&plan=1'; return; }
    location.hash = href[b.kind] || '#schedule';
  }; });
  if (menuEl) {
    const holder = card.querySelector('.hs-menu');
    holder.appendChild(menuEl);
  }
  card.querySelector('[data-a=day]').onclick = async () => { if (await dayForm(t)) onChange(); };
  card.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(t)) onChange(); };
  card.querySelector('[data-a=timer]').onclick = async () => { await toggleTimer(d); onChange(); };
  return { card, week: weekSummary(d, plan, t, t), life: d.life, schedule: s };
}

// ホーム用カード（今日の予定・事業進捗・睡眠/体重）
export async function lifeHomeCards(onChange) {
  const t = today();
  const [d, plan, ws] = [await loadLifeData(), await getPlan(), await weightStats()];
  const s = daySchedule(d, plan, t), w = weekSummary(d, plan, t, t);
  const left = daysUntil(d.life, t);
  const out = [];
  const tcard = h(`<div class="card life-today"><h2><span>今日の予定｜${DOW_JP[s.dow]}</span><a href="#schedule" class="small">週間 ›</a></h2>
    <div class="life-chips">
      <span class="lc">☀ 起床 ${esc(d.life.wake)}</span>
      <span class="lc">${s.work ? `🍽 本業 ${esc(d.life.workStart)}〜${esc(d.life.workEnd)}` : '🍽 本業 休み'}</span>
      <span class="lc ${s.train ? 'on' : ''}">🏋 ${s.train ? esc(s.pd.title) : esc(s.trainWhy || '休養')}</span>
      <span class="lc">💼 事業 ${hm(s.bizTarget)}</span>
      <span class="lc">☾ 就寝 ${esc(s.bed || `${d.life.bedFrom}〜${d.life.bedTo}`)}</span>
      ${s.meetings.map((m) => `<span class="lc meet">🤝 ${esc(m.start)} ${esc(m.with)}</span>`).join('')}
    </div>
    ${s.notes.length ? `<div class="life-note">${s.notes.map(esc).join('<br>')}</div>` : ''}
    <div class="row life-acts"><button class="btn btn-sm" data-a="day">予定を変更</button><button class="btn btn-sm" data-a="meet">＋面談</button></div>
    ${left >= 0 ? `<div class="small muted" style="margin-top:6px">4/30まで残り${left}日</div>` : ''}</div>`);
  tcard.querySelector('[data-a=day]').onclick = async () => { if (await dayForm(t)) onChange(); };
  tcard.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(t)) onChange(); };
  out.push(tcard);

  const running = d.bizTimer;
  const bcard = h(`<div class="card life-biz"><h2><span>事業進捗</span><a href="#schedule" class="small">記録一覧 ›</a></h2>
    <div class="biz-cols"><div><div class="label">今日</div><div class="value">${hShort(s.actual.bizMin)}<small> / ${hShort(s.bizTarget)}</small></div></div>
    <div><div class="label">今週</div><div class="value">${hShort(w.bizMin)}<small> / ${hShort(w.bizTarget)}</small></div></div></div>
    <div class="progress"><div style="width:${pct(w.bizMin, w.bizTarget)}%"></div></div>
    <div class="small muted" style="margin-top:6px">${w.periodDays < 7 ? `今週は期間内${w.periodDays}日のため目標${hm(w.bizTarget)}（週21時間を按分）。` : ''}${w.bizLeft ? `残り${hm(w.bizLeft)}${w.bizPerDayNeeded ? `（今日を含め1日平均${hm(w.bizPerDayNeeded)}）` : ''}。詰め込まず、睡眠を優先。` : `今週の目標${hm(w.bizTarget)}を達成 ✓`}</div>
    <div class="row life-acts"><button class="btn btn-sm ${running ? 'btn-danger' : 'btn-primary'}" data-a="timer">${running ? `■ 終了（${esc(new Date(running.startedAt).toTimeString().slice(0, 5))}開始）` : '▶ 作業開始'}</button><button class="btn btn-sm" data-a="add">手入力</button></div></div>`);
  bcard.querySelector('[data-a=timer]').onclick = async () => { await toggleTimer(d); onChange(); };
  bcard.querySelector('[data-a=add]').onclick = async () => { if (await bizForm(t)) onChange(); };
  out.push(bcard);

  const L = ws.latest;
  const start = ws.profile.startWeight;
  const prog = (goal) => (L && start != null && goal > start ? Math.max(0, Math.min(100, ((L.weight - start) / (goal - start)) * 100)) : 0);
  const rec = s.actual.rec;
  const scard = h(`<div class="card life-sleep"><h2><span>睡眠・体重</span><a href="#recovery" class="small">記録 ›</a></h2>
    <div class="kv"><span>昨夜の睡眠</span><span>${sleepLine(rec)}</span></div>
    ${rec?.wakeTime ? `<div class="kv"><span>起床（基本 ${esc(d.life.wake)}）</span><span>${esc(rec.wakeTime)} ${toMin(rec.wakeTime) <= toMin(d.life.wake) + 10 ? '<span class="green">✓</span>' : ''}</span></div>` : ''}
    <div class="kv"><span>現在の体重</span><span>${L ? `${L.weight.toFixed(1)}kg <span class="badge badge-real">実測</span>` : '<span class="muted">未記録</span>'}</span></div>
    ${[60, 70].map((g) => `<div class="goal-line"><div class="small"><span>${g}kgまで</span><b>${L ? (L.weight >= g ? '達成 ✓' : `あと${(g - L.weight).toFixed(1)}kg`) : '—'}</b></div><div class="progress"><div style="width:${prog(g)}%"></div></div></div>`).join('')}
    ${!rec || rec.sleepMin == null ? '<button class="btn btn-sm" data-a="sleep" style="margin-top:10px">睡眠を記録</button>' : ''}</div>`);
  const sb = scard.querySelector('[data-a=sleep]');
  if (sb) sb.onclick = async () => { if (await recoveryForm(rec || null)) onChange(); };
  out.push(scard);
  return { cards: out, week: w, life: d.life };
}

// ---- 週間スケジュール画面 ----
export async function renderSchedule(c, params = {}) {
  const t = today();
  const base = params.w || t;
  const ws = weekStart(base);
  const [d, plan] = [await loadLifeData(), await getPlan()];
  const w = weekSummary(d, plan, ws, t);
  const left = daysUntil(d.life, t);
  const rerender = () => { c.innerHTML = ''; renderSchedule(c, params); };
  c.classList.add('sched-stack'); // カード同士の間隔（重なり防止）
  c.appendChild(h(`<div class="page-head"><div><h1>生活スケジュール</h1><p>本業・事業・筋トレ・睡眠を1日の流れで管理。${left >= 0 ? `4/30（退職）まで残り${left}日。` : '期間（4/30まで）は終了しました。'}</p></div></div>`));

  // 今日
  if (ws === weekStart(t)) {
    const s = daySchedule(d, plan, t);
    const tc = h(`<div class="card"><h2><span>今日の流れ｜${jpDate(t)}</span><span class="small muted">予定</span></h2>${timeline(s)}
      ${s.notes.length ? `<div class="life-note">${s.notes.map(esc).join('<br>')}</div>` : ''}
      <div class="row life-acts"><button class="btn btn-sm" data-a="day">今日の予定を変更</button><button class="btn btn-sm" data-a="meet">＋面談</button><button class="btn btn-sm" data-a="biz">＋事業作業</button></div></div>`);
    tc.querySelector('[data-a=day]').onclick = async () => { if (await dayForm(t)) rerender(); };
    tc.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(t)) rerender(); };
    tc.querySelector('[data-a=biz]').onclick = async () => { if (await bizForm(t)) rerender(); };
    c.appendChild(tc);
  }

  // 週のまとめ
  const end = addDays(ws, 6);
  const sum = h(`<div class="card"><div class="wk-nav"><button class="btn btn-sm btn-ghost" data-nav="-7">‹</button><b>${jpDate(ws)}〜${jpDate(end)}</b><button class="btn btn-sm btn-ghost" data-nav="7">›</button></div>
    <div class="wk-mode"><span class="small muted">今週の筋トレ</span><div class="seg"><button data-m="4" class="${w.mode === 4 ? 'active' : ''}">週4回</button><button data-m="5" class="${w.mode === 5 ? 'active' : ''}">週5回（土曜追加）</button></div></div>
    <div class="wk-stats">
      <div><div class="label">筋トレ</div><div class="value">${w.trainedCount}<small> / ${w.mode}回</small></div><div class="sub">${w.trainedCount >= 4 ? '週4〜5回の目標を達成 ✓' : `目標 週4〜5回`}</div></div>
      <div><div class="label">事業作業</div><div class="value">${hShort(w.bizMin)}<small> / ${hShort(w.bizTarget)}</small></div><div class="progress"><div style="width:${pct(w.bizMin, w.bizTarget)}%"></div></div>${w.periodDays < 7 ? `<div class="sub">期間内${w.periodDays}日で按分</div>` : ''}</div>
      <div><div class="label">起床 ${esc(d.life.wake)}</div><div class="value">${w.wakeOk}<small> / ${w.wakeRecorded}日</small></div><div class="sub">${w.wakeRecorded ? '起床時刻を記録した日のうち' : '起床時刻は未記録'}</div></div>
      <div><div class="label">睡眠（平均）</div><div class="value" style="font-size:20px">${w.sleepAvg != null ? hm(w.sleepAvg) : '—'}</div><div class="sub">記録 ${w.sleepRecorded}日・体重 ${w.weightDays}日</div></div>
    </div><p class="small muted" style="margin:8px 0 0">予定と実績は分けて表示。できなかった日の分を翌日に詰め込まない。</p></div>`);
  sum.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { location.hash = `#schedule?w=${addDays(ws, Number(b.dataset.nav))}`; }; });
  sum.querySelectorAll('[data-m]').forEach((b) => { b.onclick = async () => { await setWeekMode(ws, Number(b.dataset.m)); toast(`この週を週${b.dataset.m}回に設定`); rerender(); }; });
  c.appendChild(sum);

  // 月〜日
  const list = h('<div class="card"><h2><span>週間スケジュール</span><span class="small muted">タップで変更</span></h2><div class="wk-days"></div></div>');
  const box = list.querySelector('.wk-days');
  for (const s of w.days) {
    const rec = s.actual.rec;
    const past = s.date < t, isT = s.date === t;
    if (!s.inPeriod) {
      const r0 = h(`<div class="wk-day past"><div class="wd"><b>${DOW_JP[s.dow]}</b><small>${s.date.slice(5).replace('-', '/')}</small></div><div class="wd-body"><div class="wd-l muted">生活スケジュールの期間外${s.actual.trained ? `・<span class="green">✓ 筋トレ ${esc(s.pd.title)}</span>` : ''}${rec?.sleepMin != null ? `・睡眠 ${hm(rec.sleepMin)}` : ''}</div></div></div>`);
      box.appendChild(r0); continue;
    }
    const trainTxt = s.actual.trained ? `<span class="green">✓ ${esc(s.pd.title)}</span>` : s.train ? `${esc(s.pd.title)}${past ? ' <span class="red small">未実施</span>' : ''}` : `<span class="muted">${esc(s.trainWhy || '休養')}</span>`;
    const row = h(`<button type="button" class="wk-day ${isT ? 'today' : ''} ${past ? 'past' : ''}">
      <div class="wd"><b>${DOW_JP[s.dow]}</b><small>${s.date.slice(5).replace('-', '/')}</small></div>
      <div class="wd-body">
        <div class="wd-l"><span class="k">本業</span>${s.work ? '勤務' : '<span class="blue">休み</span>'}</div>
        <div class="wd-l"><span class="k">筋トレ</span>${trainTxt}</div>
        <div class="wd-l"><span class="k">事業</span>${s.actual.bizMin ? `<b>${hShort(s.actual.bizMin)}</b>` : past || isT ? '0h' : ''}<span class="muted"> / ${hShort(s.bizTarget)}</span></div>
        ${s.meetings.length ? `<div class="wd-l"><span class="k">面談</span>${s.meetings.map((m) => `${esc(m.start)} ${esc(m.with)}`).join('・')}</div>` : ''}
        <div class="wd-l"><span class="k">睡眠</span>${rec?.sleepMin != null ? `${hm(rec.sleepMin)} <span class="badge badge-real">実績</span>` : past ? '<span class="muted">未記録</span>' : `<span class="muted">就寝予定 ${esc(s.bed || `${d.life.bedFrom}〜${d.life.bedTo}`)}</span>`}</div>
        ${s.override.note ? `<div class="wd-l"><span class="k">メモ</span>${esc(s.override.note)}</div>` : ''}
      </div></button>`);
    row.onclick = async () => { if (await dayForm(s.date)) rerender(); };
    box.appendChild(row);
  }
  c.appendChild(list);

  // 面談と事業作業の記録（この週）
  const mts = d.meetings.filter((m) => m.date >= ws && m.date <= end).sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
  const logs = d.bizLogs.filter((l) => l.date >= ws && l.date <= end).sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
  const lc = h(`<div class="grid g2"><div class="card"><h2><span>面談・打ち合わせ</span><button class="btn btn-sm" data-a="meet">＋追加</button></h2><div class="list">${mts.length ? '' : '<p class="muted small">この週の予定はありません</p>'}</div></div>
    <div class="card"><h2><span>事業作業の記録</span><button class="btn btn-sm" data-a="biz">＋記録</button></h2><div class="list">${logs.length ? '' : '<p class="muted small">この週の記録はありません</p>'}</div></div></div>`);
  const [ml, bl] = lc.querySelectorAll('.list');
  for (const m of mts) {
    const r = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${jpDate(m.date)} ${esc(m.start)}${m.end ? `〜${esc(m.end)}` : ''}</div><div class="s">${esc(m.with)}${m.title ? `・${esc(m.title)}` : ''}</div></div><span class="muted">›</span></div>`);
    r.onclick = async () => { if (await meetingForm(m.date, m)) rerender(); };
    ml.appendChild(r);
  }
  for (const l of logs) {
    const r = h(`<div class="li"><div class="grow"><div class="t">${jpDate(l.date)}・${SLOT_JP[l.slot] || ''} <b>${hm(l.min)}</b></div>${l.memo ? `<div class="s">${esc(l.memo)}</div>` : ''}</div><button class="btn btn-sm btn-ghost" aria-label="削除">✕</button></div>`);
    r.querySelector('button').onclick = async () => { if (await confirmDialog('事業作業の記録を削除', `${jpDate(l.date)} ${hm(l.min)} の記録を削除します。`)) { await deleteBizLog(l.id); toast('削除しました'); rerender(); } };
    bl.appendChild(r);
  }
  lc.querySelector('[data-a=meet]').onclick = async () => { if (await meetingForm(ws <= t && t <= end ? t : ws)) rerender(); };
  lc.querySelector('[data-a=biz]').onclick = async () => { if (await bizForm(ws <= t && t <= end ? t : ws)) rerender(); };
  c.appendChild(lc);

  // 基本設定
  const L = d.life;
  const cfg = h(`<div class="card"><h2><span>基本設定（4/30まで）</span><button class="btn btn-sm" data-a="cfg">変更</button></h2>
    <div class="kv"><span>起床</span><span>毎日 ${esc(L.wake)}</span></div>
    <div class="kv"><span>本業</span><span>${L.workDays.map((x) => DOW_JP[x]).join('')}（週${L.workDays.length}日）${esc(L.workStart)}〜${esc(L.workEnd)}</span></div>
    <div class="kv"><span>事業作業</span><span>1日平均${hm(L.bizDayMin)}・週${hm(L.bizWeekMin)}</span></div>
    <div class="kv"><span>筋トレ</span><span>週4〜5回・約${L.trainMin}分（ジム合計約${L.gymMin}分）</span></div>
    <div class="kv"><span>就寝目安</span><span>${esc(L.bedFrom)}〜${esc(L.bedTo)}</span></div>
    <p class="small muted" style="margin:8px 0 0">1日3時間は平均の目安で毎日のノルマではありません。空き時間を無理に埋めず、睡眠と回復を優先。本業の休憩は食事と休息に使う。</p></div>`);
  cfg.querySelector('[data-a=cfg]').onclick = async () => { if (await lifeSettingsForm()) rerender(); };
  c.appendChild(cfg);
}

// 設定画面用：基本設定の編集フォーム
export async function lifeSettingsForm() {
  const { getLife, saveLife } = await import('../life.js');
  const L = await getLife();
  const body = h(`<div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>起床</label><input type="time" name="wake" value="${L.wake}"></div>
    <div class="field" style="flex:1 1 0"><label>期間の終わり</label><input type="date" name="until" value="${L.until}"></div></div>
    <div class="field"><label>本業の曜日</label><div class="chips">${[1, 2, 3, 4, 5, 6, 0].map((x) => `<button type="button" class="chip ${L.workDays.includes(x) ? 'active' : ''}" data-d="${x}">${DOW_JP[x]}</button>`).join('')}</div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>本業 開始</label><input type="time" name="ws" value="${L.workStart}"></div>
    <div class="field" style="flex:1 1 0"><label>本業 終了</label><input type="time" name="we" value="${L.workEnd}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>事業 1日平均（分）</label><input type="number" name="bd" value="${L.bizDayMin}"></div>
    <div class="field" style="flex:1 1 0"><label>事業 週目標（分）</label><input type="number" name="bw" value="${L.bizWeekMin}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>就寝目安 から</label><input type="time" name="bf" value="${L.bedFrom}"></div>
    <div class="field" style="flex:1 1 0"><label>まで</label><input type="time" name="bt" value="${L.bedTo}"></div></div>
    <div class="field"><label>週の基本回数</label><div class="seg"><button type="button" data-wm="4" class="${L.defaultWeekMode === 4 ? 'active' : ''}">週4回</button><button type="button" data-wm="5" class="${L.defaultWeekMode === 5 ? 'active' : ''}">週5回</button></div></div></div>`);
  body.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => b.classList.toggle('active'); });
  body.querySelectorAll('[data-wm]').forEach((b) => { b.onclick = () => body.querySelectorAll('[data-wm]').forEach((x) => x.classList.toggle('active', x === b)); });
  return modal({ title: '生活スケジュールの基本設定', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value;
    const days = [...w.querySelectorAll('[data-d].active')].map((b) => Number(b.dataset.d));
    if (!v('wake') || !v('ws') || !v('we')) { toast('時刻を入力してください', 'err'); return false; }
    await saveLife({ ...L, wake: v('wake'), until: v('until') || L.until, workDays: days, workStart: v('ws'), workEnd: v('we'), bizDayMin: Number(v('bd')) || L.bizDayMin, bizWeekMin: Number(v('bw')) || L.bizWeekMin, bedFrom: v('bf') || L.bedFrom, bedTo: v('bt') || L.bedTo, defaultWeekMode: Number(w.querySelector('[data-wm].active')?.dataset.wm) || 4 });
    toast('保存しました');
  } }] });
}
