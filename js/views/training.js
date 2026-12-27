import * as db from '../db.js';
import { BODY_PARTS, EQUIPMENT, exerciseMap, lastRecord, personalBest, similarRecords, suggestNext, detectPR, entryVolume, sessionVolume, monthlyStats, partFrequency, lastTrainedByPart, epley, repRange, setRpe } from '../data.js';
import { h, esc, today, trainToday, TRAIN_DAY_START, addDays, jpDate, num, toast, modal, confirmDialog, daysBetween, weekStart, signed, groupTabs } from '../util.js';
import { soreFold } from '../soremap.js';
import { periodChart, barList, barChart } from '../charts.js';
import { todayCards, itemLine, getTodayMenu } from '../todayMenu.js';
import { muscleIcon } from '../muscleIcon.js';
const SORE_LV = ['なし', '軽い', '中', '強い'];
import { getPlan, gymMinutes, savePlan, resetPlan, getPlanLog, planDay, isTrainingDay, itemName, weekReport, frequencyComparison, plannedSetsByPart, todayAdvice, DOW_JP, WEEK_ORDER, FOCUS_PARTS, REST_TEXT, planRules, INTENSITY, dowOf, menuChoices, timeText, getPlanHistory, plannedMinutes } from '../plan.js';

export async function renderTraining(c, params = {}) {
  if (params.summary) return summaryView(c, params.summary);
  if (params.new || params.edit) return editor(c, params.edit || null, params);
  if (params.view === 'exercises') return exerciseManager(c);
  if (params.view === 'plan') return params.edit_plan ? planEditor(c) : planView(c);
  return overview(c, params);
}

// ================= 一覧 =================
async function overview(c, params) {
  const sessions = await db.getAll('sessions');
  const exMap = await exerciseMap();
  const tab = ['stats', 'hist'].includes(params.tab) ? params.tab : params.ex ? 'stats' : 'today'; // 今日 / 分析 / 履歴（v0.27.0）
  const month = await monthlyStats();
  const freq = await partFrequency(addDays(trainToday(), -30));
  const lastPart = await lastTrainedByPart();
  const timeGoal = await db.getSetting('trainingTimeGoalMin', null);

  c.appendChild(h(`<div class="page-head"><div><h1>筋トレ</h1><p>重量だけでなく回数の増加も成長として評価します</p></div>
    </div>`));
  c.appendChild(groupTabs([['today', '今日'], ['stats', '分析'], ['hist', '履歴']], tab, '#training'));
  if (tab === 'hist') { historyCard(c, sessions, exMap, params); return; }
  if (tab === 'today') {
  await todayDoneCard(c, sessions, exMap);
  c.appendChild(h(`<div class="page-head" style="margin-top:0"><div></div><div class="row"><a class="btn btn-ghost" href="#training?view=plan">週間メニュー</a><a class="btn btn-ghost" href="#training?view=exercises">種目管理</a><a class="btn btn-ghost" href="#training?new=1">＋ メニュー以外を記録</a></div></div>`));
  }
  await planSection(c, sessions, exMap, params, tab);
  if (tab === 'today') return;

  const monthMin = month.sessions.reduce((a, s) => a + (Number(s.durationMin) || 0), 0);
  const g = h('<div class="grid g3 section-gap"></div>');
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング</div><div class="value">${month.count}<small>回</small></div><div class="sub">総ボリューム ${Math.round(month.volume).toLocaleString()}kg</div></div>`));
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング時間（実績）</div><div class="value">${monthMin}<small>分</small></div>
    <div class="sub">${timeGoal ? `1回の目標 ${timeGoal}分` : '目標時間：未設定（設定から変更可）'}</div></div>`));
  const partsHtml = BODY_PARTS.filter((p) => p !== '全身').map((p) => { const d = lastPart[p] ? daysBetween(lastPart[p], trainToday()) : null; return `<div class="kv"><span>${p}</span><span class="${d === null ? 'muted' : d <= 1 ? 'purple' : d <= 3 ? '' : 'green'}">${d === null ? '記録なし' : d === 0 ? '今日' : `${d}日前`}</span></div>`; }).join('');
  g.appendChild(h(`<div class="card g3-last-full"><h2><span>部位別 最終トレーニング</span></h2><div class="parts-cols">${partsHtml}</div><p class="small muted" style="margin:6px 0 0">目安：同じ部位は48〜72時間空けると回復しやすい</p></div>`));
  c.appendChild(g);
  { const slot = h('<div class="section-gap"></div>'); c.appendChild(slot);
    import('./calSync.js').then(async (m) => { const card = await m.calRefCard({ cats: ['train'], kind: 'month', title: '今月のカレンダー記録（筋トレ）', overlapDates: new Set(sessions.map((s) => s.date)) }); if (card) slot.appendChild(card); else slot.remove(); }).catch(() => slot.remove()); }

  // 種目別グラフ
  const usedIds = [...new Set(sessions.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)))].filter((id) => exMap[id]);
  const chartCard = h(`<div class="card section-gap"><h2><span>種目別の推移</span></h2>
    ${usedIds.length ? `<div class="row"><div class="field" style="flex:2 1 180px"><select class="inp" name="ex">${usedIds.map((id) => `<option value="${id}">${esc(exMap[id].name)}</option>`).join('')}</select></div>
    <div class="field"><select class="inp" name="metric"><option value="top">最大重量</option><option value="reps">最大回数</option><option value="e1rm">推定1RM</option><option value="vol">ボリューム</option></select></div></div>` : ''}
    <div class="pc"></div><div class="pb small muted"></div></div>`);
  c.appendChild(chartCard);
  if (usedIds.length) {
    const exSel = chartCard.querySelector('[name=ex]'), mSel = chartCard.querySelector('[name=metric]');
    if (params.ex && usedIds.includes(params.ex)) exSel.value = params.ex;
    const metricFn = { top: (e) => Math.max(...e.sets.map((s) => Number(s.weight) || 0)), reps: (e) => Math.max(...e.sets.map((s) => Number(s.reps) || 0)), e1rm: (e) => Math.max(...e.sets.map((s) => epley(Number(s.weight), Number(s.reps)) || 0)), vol: entryVolume };
    const units = { top: 'kg', reps: '回', e1rm: 'kg', vol: 'kg' };
    const pc = periodChart(chartCard.querySelector('.pc'), () => {
      const id = exSel.value, m = mSel.value;
      const pts = sessions.flatMap((s) => (s.entries || []).filter((e) => e.exerciseId === id && e.sets?.length).map((e) => ({ date: s.date, value: metricFn[m](e) }))).filter((p) => p.value > 0);
      return { points: pts, unit: units[m], digits: m === 'reps' ? 0 : 1 };
    }, 'all');
    const showPB = () => {
      const pb = personalBest(sessions, exSel.value);
      chartCard.querySelector('.pb').innerHTML = pb ? `自己ベスト：最大重量 <b>${pb.maxWeight}kg×${pb.repsAtMax}回</b>（${jpDate(pb.maxWeightDate)}）・最大回数 <b>${pb.maxReps}回</b>・推定1RM <b>${pb.e1rm ? pb.e1rm.toFixed(1) + 'kg' : '—'}</b> <span class="badge badge-est">推定</span>` : '';
      if (mSel.value === 'e1rm') chartCard.querySelector('.pb').innerHTML += '<br>推定1RMはEpley式（重量×(1+回数/30)）による推定値です。';
    };
    exSel.onchange = () => { pc.redraw(); showPB(); }; mSel.onchange = () => { pc.redraw(); showPB(); };
    showPB();
  } else chartCard.querySelector('.pc').innerHTML = '<div class="chart-empty">トレーニングを記録すると種目別のグラフが表示されます</div>';

  const fc = h('<div class="card section-gap"><h2><span>部位別頻度（直近30日）</span></h2><div class="bars"></div></div>');
  barList(fc.querySelector('.bars'), freq, '回');
  c.appendChild(fc);
}

// ================= 履歴 =================
function historyCard(c, sessions, exMap, params) {
  const hist = h('<div class="card"><h2><span>履歴</span></h2><div class="list"></div></div>');
  const l = hist.querySelector('.list');
  if (!sessions.length) l.innerHTML = '<div class="empty">まだ記録がありません</div>';
  sessions.slice().reverse().slice(0, 60).forEach((s) => {
    const names = (s.entries || []).map((e) => exMap[e.exerciseId]?.name || '削除された種目').join('・');
    const row = h(`<div class="li"><div class="grow"><div class="t">${jpDate(s.date)}${s.durationMin ? ` <span class="small muted">${s.durationMin}分</span>` : ''}</div><div class="s">${esc(names)}</div></div>
      <div class="v small">${Math.round(sessionVolume(s)).toLocaleString()}kg</div>
      <button class="icon-btn" data-a="e">✎</button><button class="icon-btn" data-a="d">🗑</button></div>`);
    row.querySelector('[data-a=e]').onclick = () => { location.hash = `#training?edit=${s.id}`; };
    row.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('トレーニング記録を削除', `${jpDate(s.date)} の記録（${names}）を削除します。`)) { await db.del('sessions', s.id); if ((await db.getSetting('trainingDraft', null))?.state?.id === s.id) await db.setSetting('trainingDraft', null); toast('削除しました'); c.innerHTML = ''; overview(c, params); } };
    l.appendChild(row);
  });
  c.appendChild(hist);
}

// ================= 記録エディタ =================
const hasReps = (e) => (e.sets || []).some((x) => Number(x.reps) > 0);
// 自動で記録に保存してよいセットか。回数と重量を本人が入れたもの、または「完了」を押した種目のもの。
// 「前回をコピー」「目安を入力」で入っただけの値（pre）は、まだ実施していないので保存しない。重量が空欄のものは入力途中とみなす
const isReady = (e, x) => Number(x.reps) > 0 && (e.done || (!x.pre && x.weight != null));
const isPending = (e) => (e.sets || []).some((x) => Number(x.reps) > 0 && !isReady(e, x));
// まだ記録に入っていない入力があるか（dirty：自動保存が終わる前に画面が閉じた。idなし：v0.25.4 より前の下書き）
const hasUnsaved = (st) => !!st && (st.dirty || !st.id ? (st.entries || []).some(hasReps) : (st.entries || []).some(isPending));
// 入力中の種目 → 保存する形（回数を入れたセットだけ。画面用の項目は外す）
const cleanEntry = ({ done, ...e }) => ({ ...e, ...(e.target ? { target: { sets: e.target.sets, repLo: e.target.repLo, repHi: e.target.repHi } } : {}), sets: e.sets.filter((x) => Number(x.reps) > 0).map((x) => ({ weight: Number(x.weight) || 0, reps: Number(x.reps), ...(x.rpe != null ? { rpe: Number(x.rpe) } : {}) })) });
// 日付の区切り（朝5時）をまたいだトレーニング：少し前まで入力していた記録は、日付が変わっても同じ記録の続きとして開く
const CONTINUE_MS = 4 * 3600000;
const isContinuing = (d) => !!d?.state && (d.state.entries || []).some(hasReps) && Date.now() - Date.parse(d.state.inputAt || d.savedAt || '') < CONTINUE_MS;
// 別の日付（昨日、または区切りを朝5時にする前の版が暦の日付で保存したもの）で、さっきまで入力していた記録（今日の画面が空の時に、開く場所を知らせる）
const lateNight = (sessions, exceptId = null) => sessions.filter((x) => x.id !== exceptId && x.date !== trainToday() && x.date >= addDays(trainToday(), -1) && (x.entries || []).length && Date.now() - Date.parse(x.updatedAt || '') < 6 * 3600000).pop() || null;
const lateNightCard = (x) => h(`<div class="card section-gap" style="border-color:rgba(120,189,232,.5)"><p class="small" style="margin:0 0 10px"><b>${jpDate(x.date)}の記録に、${x.entries.length}種目・${x.entries.reduce((a, e) => a + e.sets.length, 0)}セットが残っています。</b></p><a class="btn btn-sm btn-primary" href="#training?edit=${x.id}">${jpDate(x.date)}の記録を開く</a></div>`);
// 「破棄して最初から」で消した入力の控え（7日間）
const TRASH = 'trainingDraftTrash';
const trashList = async () => (await db.getSetting(TRASH, [])).filter((x) => Date.now() - Date.parse(x.at) < 7 * 86400000);
const SESSION_FATIGUE = ['とても軽い', '軽い', 'ふつう', 'きつい', '限界'];
async function editor(c, editId, params = {}) {
  // 自動保存した記録に、入力途中の下書きが残っている場合：同じ記録を2か所で編集しない
  const nd = await db.getSetting('trainingDraft', null);
  if (editId && nd?.state?.id === editId) { if (nd.state.date >= trainToday() || hasUnsaved(nd.state) || isContinuing(nd)) editId = null; else await db.setSetting('trainingDraft', null); }
  const plan = await getPlan();
  const sessions = await db.getAll('sessions');
  let exMap = await exerciseMap();
  const original = editId ? sessions.find((s) => s.id === editId) : null;
  if (editId && !original) { c.innerHTML = '<div class="card">記録が見つかりません。<a href="#training">戻る</a></div>'; return; }
  exMap = await exerciseMap();
  let state = original ? JSON.parse(JSON.stringify(original)) : { date: trainToday(), durationMin: null, startTime: null, endTime: null, note: '', entries: [] };
  // 記録途中の下書き（ジムで画面を離れても・アプリを閉じても消えない）
  // 新規記録は trainingDraft、保存済みの記録の編集（＋1セット等）は trainingEditDraft（記録IDごと）
  const DKEY = original ? 'trainingEditDraft' : 'trainingDraft';
  const draft = await db.getSetting(DKEY, null);
  let restored = false;
  if (original) { if (draft && draft.editId === original.id && draft.state) { state = draft.state; restored = true; } }
  else if (draft && draft.state && (draft.state.entries || []).length && (draft.state.date >= trainToday() || hasUnsaved(draft.state) || isContinuing(draft))) { state = draft.state; restored = true; }
  // 「保存する」を押さないまま日付が変わった下書き。捨てずに、その日の記録として保存できるようにする
  const past = restored && !original && state.date < trainToday();
  const unsavedPast = past && hasUnsaved(state);
  if (!state.id) state.id = db.uid(); // 自動保存で同じ記録を更新し続けるため、番号は最初に決める
  let draftTimer = null;
  const writeDraft = () => { clearTimeout(draftTimer); draftTimer = null; if (original && !hasUnsaved(state)) return db.setSetting(DKEY, null); return db.setSetting(DKEY, { state, ...(original ? { editId: original.id } : {}), savedAt: new Date().toISOString() }); };
  const saveDraft = () => { clearTimeout(draftTimer); draftTimer = setTimeout(writeDraft, 0); };
  // 画面を切り替えた・アプリを閉じた瞬間にも保存（300msの待ちを待たない）
  const flushDraft = () => { if (autoTimer) autoSave(); if (draftTimer) writeDraft(); };
  window.addEventListener('pagehide', flushDraft); document.addEventListener('visibilitychange', flushDraft); window.addEventListener('hashchange', flushDraft, { once: true });
  // 入力した内容を自動で記録に保存する（「完了」も「保存する」も押さなくてよい）。同じ番号の記録を更新するので二重にならない
  let saving = Promise.resolve(), autoTimer = null, finished = false;
  const removedIds = new Set(); // ✕で外した種目
  const status = (t) => { const el = c.querySelector('.auto-status'); if (el) el.textContent = t; };
  const autoSave = () => {
    clearTimeout(autoTimer); autoTimer = null;
    return (saving = saving.catch(() => {}).then(async () => {
      if (finished || !state.date || state.date > today()) return;
      const cur = await db.get('sessions', state.id);
      const kept = new Map((cur?.entries || []).filter((e) => !removedIds.has(e.exerciseId)).map((e) => [e.exerciseId, e]));
      for (const e of state.entries) {
        const sets = e.sets.filter((x) => isReady(e, x));
        if (sets.length) kept.set(e.exerciseId, cleanEntry({ ...e, sets }));
        else if (!isPending(e)) kept.delete(e.exerciseId); // 回数を消した種目
      }
      const entries = [...kept.values()];
      state.dirty = false;
      if (!entries.length) { if (cur && !original) await db.del('sessions', cur.id); return writeDraft(); }
      const { dirty, inputAt, ...rec } = { ...state, entries, createdAt: cur?.createdAt || state.createdAt };
      if (!rec.createdAt) delete rec.createdAt;
      if (!(rec.durationMin > 0 && rec.durationMin <= 600)) rec.durationMin = cur?.durationMin ?? null;
      for (const e of rec.entries) for (const x of e.sets) if (x.rpe != null && (x.rpe < 5 || x.rpe > 10)) delete x.rpe;
      if (!rec.discomfort) delete rec.discomfort; if (!rec.fatigue) delete rec.fatigue;
      if (rec.planDow == null) { delete rec.planDow; delete rec.planTitle; }
      const prs = entries.flatMap((e) => detectPR(sessions, e, state.id).map((p) => `${exMap[e.exerciseId]?.name}：${p}`));
      if (prs.length) rec.prs = prs; else delete rec.prs;
      const plain = ({ updatedAt, ...x }) => JSON.stringify(Object.entries(x).filter(([, v]) => v != null && v !== '').sort(([a], [b]) => a.localeCompare(b)));
      if (!cur || plain(cur) !== plain(rec)) state.createdAt = (await db.put('sessions', rec)).createdAt;
      status(`自動で保存しました（${new Date().toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}）`);
      return writeDraft();
    }).catch((e) => { state.dirty = true; status('自動保存できませんでした。「保存する」を押してください'); throw e; }));
  };
  // 変更のたびに呼ぶ：下書きはすぐ、記録は入力が落ち着いてから（途中の「6」を60kgの前に保存し続けないため）
  const changed = () => { state.dirty = true; state.inputAt = new Date().toISOString(); saveDraft(); clearTimeout(autoTimer); autoTimer = setTimeout(() => autoSave().catch(() => {}), 700); };
  // 計画メニューを読み込む（未追加の種目だけ。セットは空欄＝実施した分だけ入力して保存）
  const loadPlan = (dow) => {
    const date = state.date;
    const pd = plan.days[dow] || { rest: true, items: [] };
    if (!isTrainingDay(pd)) return 0;
    let n = 0;
    for (const it of pd.items) {
      if (!exMap[it.exerciseId] || state.entries.some((e) => e.exerciseId === it.exerciseId)) continue;
      const last = lastRecord(sessions, it.exerciseId, { beforeDate: date, excludeId: state.id });
      const w = !last && it.startWeight ? it.startWeight : null;
      removedIds.delete(it.exerciseId);
      state.entries.push({ exerciseId: it.exerciseId, target: { name: it.name, sets: it.sets, repLo: it.repLo, repHi: it.repHi, rest: it.rest || null, note: it.note || '', warmup: it.warmup || '' }, sets: Array.from({ length: it.sets }, () => ({ weight: w, reps: null, rpe: null })) });
      n++;
    }
    state.planDow = dow; state.planTitle = pd.title;
    return n;
  };
  const choices = menuChoices(plan);
  const pmenu = params.menu != null && params.menu !== '' ? Number(params.menu) : null;
  const tm = state.date === trainToday() ? await getTodayMenu(plan) : null;
  let selDow = state.planDow ?? (choices.some((m) => m.dow === pmenu) ? pmenu : tm ?? dowOf(state.date));
  if (!restored && params.plan && isTrainingDay(plan.days[selDow] || {})) loadPlan(selDow);
  // 「もう1セット」：指定の種目に1セット追加（なければ種目ごと追加）して、その種目へ移動
  if (params.addset && !(restored && state.entries.find((x) => x.exerciseId === params.addset)?.sets.some((x) => !(Number(x.reps) > 0)))) {
    let e = state.entries.find((x) => x.exerciseId === params.addset);
    if (!e && exMap[params.addset]) { e = { exerciseId: params.addset, sets: [] }; state.entries.push(e); }
    if (e) { const last = e.sets.filter((x) => Number(x.reps) > 0).pop(); e.sets.push({ weight: last ? last.weight : null, reps: null, rpe: null }); e.done = false; }
  }
  const todayRec = (await db.getByDate('recovery', state.date))[0] || null;

  c.appendChild(h(`<div class="page-head"><div><h1>${original ? 'トレーニングを編集' : 'トレーニングを記録'}</h1><p>入力すると自動で保存されます</p><p class="small auto-status" style="color:var(--ok);margin:2px 0 0;min-height:1.4em"></p></div><a class="btn btn-ghost" href="#training">← 戻る</a></div>`));
  if (restored) {
    const rb = h(`<div class="card section-gap" style="border-color:rgba(120,189,232,.5)"><div class="row" style="align-items:center;margin:0"><span class="small grow">${unsavedPast ? `<b class="warn">${jpDate(state.date)}の記録がまだ保存されていません。</b><br>内容を確認して、一番下の「保存する」を押すと${jpDate(state.date)}の記録になります。` : past ? `<b>${jpDate(state.date)}の記録の続きです。</b><br>日付が変わっても、このまま入力すれば${jpDate(state.date)}の記録に自動で保存されます。` : `記録途中の内容を復元しました（${new Date(draft.savedAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}保存）`}</span><button class="btn btn-sm btn-ghost" data-a="discard">破棄して最初から</button></div></div>`);
    rb.querySelector('[data-a=discard]').onclick = async () => { if (state.entries.some(hasReps)) { if (!(await confirmDialog('この画面の入力を閉じる', '画面を空にして最初から入力します。自動保存された分は「履歴」に残ります。閉じた入力は、7日間は筋トレ画面から戻せます。', '最初から'))) return; await db.setSetting(TRASH, [{ at: new Date().toISOString(), state: JSON.parse(JSON.stringify(state)) }, ...(await trashList())].slice(0, 5)); } clearTimeout(draftTimer); draftTimer = null; clearTimeout(autoTimer); autoTimer = null; await saving.catch(() => {}); finished = true; await db.setSetting(DKEY, null); c.innerHTML = ''; editor(c, editId, params); };
    c.appendChild(rb);
  }
  const late = !original && !state.entries.some(hasReps) ? lateNight(sessions, state.id) : null;
  if (late) c.appendChild(lateNightCard(late));
  const nowHM = () => { const d = new Date(); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
  const meta = h(`<div class="card"><div class="row">
    <div class="field"><label>日付</label><input type="date" name="date" value="${state.date}" max="${today()}"></div></div>
    ${!original && state.date === trainToday() && state.date !== today() ? `<p class="small muted" style="margin:0 0 8px">朝${TRAIN_DAY_START}時までは${jpDate(state.date)}の記録になります。</p>` : ''}
    <div class="time-row"><div class="field"><label>開始<button type="button" class="time-now" data-now="start">今</button></label><input type="time" name="start" value="${esc(state.startTime || '')}"></div>
    <div class="field"><label>終了<button type="button" class="time-now" data-now="end">今</button></label><input type="time" name="end" value="${esc(state.endTime || '')}"></div>
    <div class="field"><label>所要時間</label><div class="dur-box"></div></div></div>
    <div class="field manual-dur" style="display:none"><label>所要時間（分・開始と終了がない場合）</label><input type="number" inputmode="numeric" name="dur" placeholder="未入力可" value="${state.durationMin ?? ''}"></div>
    <p class="small muted plan-time" style="margin:0 0 8px"></p>
    <div class="row" style="gap:8px;margin:0 0 8px"><div class="field" style="flex:1 1 0;margin:0"><label>疲労度（終了時）</label><select class="inp" name="sfat"><option value="">未記録</option>${SESSION_FATIGUE.map((l, i) => `<option value="${i + 1}" ${state.fatigue === i + 1 ? 'selected' : ''}>${i + 1} ${l}</option>`).join('')}</select></div>
    <div class="field" style="flex:1.4 1 0;margin:0"><label>身体の違和感（任意）</label><input name="disc" value="${esc(state.discomfort || '')}" placeholder="例 右肩・プレスで少し"></div></div>
    <div class="field" style="margin:0"><label>メモ（任意）</label><input name="note" value="${esc(state.note || '')}" placeholder="例 調子良い"></div></div>`);
  c.appendChild(meta);
  const calcDur = () => {
    const st = meta.querySelector('[name=start]').value, en = meta.querySelector('[name=end]').value;
    state.startTime = st || null; state.endTime = en || null;
    let d = null;
    if (st && en) { const [a, b] = [st, en].map((x) => { const [hh, mm] = x.split(':').map(Number); return hh * 60 + mm; }); d = b - a; if (d <= 0) d += 1440; }
    const manual = meta.querySelector('.manual-dur');
    manual.style.display = st && en ? 'none' : '';
    if (d != null) state.durationMin = d; else state.durationMin = num(meta.querySelector('[name=dur]').value);
    const pd = plan.days[state.planDow ?? dowOf(state.date)];
    const planned = gymMinutes(pd) || plan.plannedMin || null;
    meta.querySelector('.dur-box').innerHTML = state.durationMin != null ? `${state.durationMin}分${planned ? `<small>予定${planned}分との差 ${state.durationMin - planned >= 0 ? '+' : '−'}${Math.abs(state.durationMin - planned)}分</small>` : ''}` : (st ? '<small>終了時に「今」を押す</small>' : '<small>開始時に「今」を押す</small>');
    meta.querySelector('.plan-time').textContent = pd?.time ? `${timeText(pd)}。時間内に終わらない時はフォームや休憩を削らず、補助種目を減らして調整。` : '';
  };
  meta.querySelectorAll('[data-now]').forEach((b) => { b.onclick = () => { meta.querySelector(`[name=${b.dataset.now}]`).value = nowHM(); calcDur(); changed(); }; });
  meta.querySelectorAll('[name=start],[name=end],[name=dur],[name=note]').forEach((i) => i.addEventListener('input', () => { calcDur(); state.note = meta.querySelector('[name=note]').value; changed(); }));
  meta.querySelector('[name=sfat]').onchange = (e) => { state.fatigue = e.target.value ? Number(e.target.value) : null; changed(); };
  meta.querySelector('[name=disc]').oninput = (e) => { state.discomfort = e.target.value; changed(); };
  calcDur();
  const planBar = h(`<div class="card section-gap plan-bar"><div class="grow small"></div><div class="row section-gap" style="align-items:center;margin-bottom:0"><select class="inp" name="menu" style="flex:1 1 160px">${choices.map((m) => `<option value="${m.dow}">${esc(m.title)}（${DOW_JP[m.dow]}）</option>`).join('')}</select><button class="btn btn-sm" data-a="lp">このメニューを読み込む</button><button class="btn btn-sm btn-ghost" data-a="cpm">前回の同じメニューをコピー</button></div><p class="small muted sore-line" style="margin:8px 0 0"></p></div>`);
  const menuSel = planBar.querySelector('[name=menu]');
  if (choices.some((m) => m.dow === selDow)) menuSel.value = String(selDow);
  const drawPlanBar = () => {
    const pd = planDay(plan, state.date);
    planBar.querySelector('.grow').innerHTML = `${DOW_JP[dowOf(state.date)]}曜日の予定：<b>${esc(pd.title)}</b>${pd.optional ? '（追加・休み可）' : ''}${state.planTitle && state.planTitle !== pd.title ? `・今回のメニュー：<b class="blue">${esc(state.planTitle)}</b>` : ''}・強度：${esc((INTENSITY[plan.intensity] || INTENSITY.rir).label)}<br><span class="muted">予定どおりできない日は、別のメニューを選んで読み込めます。</span>`;
  };
  const sm = todayRec?.soreMap && Object.keys(todayRec.soreMap).length ? Object.entries(todayRec.soreMap).filter(([, v]) => v >= 1).map(([k, v]) => `${k} ${SORE_LV[v]}`).join('・') || 'なし' : null;
  planBar.querySelector('.sore-line').innerHTML = `今日の筋肉痛：${sm ? esc(sm) : '未記録'}${todayRec?.fatigue ? `・疲労 ${SORE_LV[Math.min(3, todayRec.fatigue - 1)]}` : ''}　<a href="#home">身体マップで記録 →</a>`;
  planBar.querySelector('[data-a=cpm]').onclick = () => {
    const dow = Number(menuSel.value);
    const prev = sessions.filter((x) => x.planDow === dow && x.id !== state.id && x.date <= state.date).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))[0];
    if (!prev) return toast('このメニューの前回の記録がありません', 'err');
    let n = 0;
    for (const e of prev.entries || []) {
      const ex = state.entries.find((x) => x.exerciseId === e.exerciseId);
      const sets = e.sets.map((x) => ({ weight: x.weight, reps: x.reps, rpe: null, pre: true }));
      if (ex) ex.sets = sets; else state.entries.push({ exerciseId: e.exerciseId, ...(e.target ? { target: e.target } : {}), sets });
      n++;
    }
    state.planDow = dow; state.planTitle = plan.days[dow]?.title || prev.planTitle;
    drawPlanBar(); draw(); saveDraft();
    toast(`${jpDate(prev.date)}の「${prev.planTitle || 'メニュー'}」から${n}種目をコピーしました`);
  };
  planBar.querySelector('[data-a=lp]').onclick = () => {
    const dow = Number(menuSel.value);
    // 別のメニューに切り替える時は、まだ1セットも入力していない種目を外す（入力済みの種目は消さない）。
    // 以前は下に追加するだけで、前のメニューの下に隠れて「読み込まれない」ように見えていた。
    const hasInput = (e) => e.done || (e.sets || []).some((x) => Number(x.reps) > 0);
    let removed = 0;
    if (state.planDow != null && state.planDow !== dow) {
      const keep = state.entries.filter(hasInput);
      removed = state.entries.length - keep.length;
      state.entries = keep;
    }
    const n = loadPlan(dow);
    drawPlanBar(); draw(); saveDraft();
    toast(n ? `${n}種目を読み込みました${removed ? `（未入力だった前のメニュー${removed}種目は外しました）` : ''}。実施したセットだけ入力してください` : 'このメニューの種目はすべて読み込み済みです');
    const first = state.entries.findIndex((e) => (plan.days[dow]?.items || []).some((it) => it.exerciseId === e.exerciseId));
    const el = first >= 0 ? list.children[first] : null;
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  drawPlanBar();
  c.appendChild(planBar);
  const list = h('<div class="section-gap"></div>');
  c.appendChild(list);
  const actions = h(`<div class="row section-gap"><button class="btn" data-a="add" style="flex:1">＋ 種目を追加</button><button class="btn btn-primary" data-a="save" style="flex:1">保存する</button></div>`);
  c.appendChild(actions);
  c.appendChild(h('<p class="small muted" style="margin:6px 0 0">重量と回数を入れると、自動で記録に保存されます（自重は重量に0）。「保存する」を押すと、まとめを表示します。</p>'));
  meta.querySelector('[name=date]').onchange = (e) => { state.date = e.target.value; drawPlanBar(); draw(); calcDur(); changed(); };
  list.addEventListener('input', changed); list.addEventListener('click', () => setTimeout(changed, 0));

  function draw() {
    list.innerHTML = '';
    if (!state.entries.length) list.appendChild(h('<div class="card empty">「＋ 種目を追加」から今日行った種目を選んでください</div>'));
    state.entries.forEach((entry, idx) => {
      const ex0 = exMap[entry.exerciseId] || { name: '削除された種目', part: '', equipment: '' };
      const tg = entry.target || null;
      const ex = tg ? { ...ex0, repLo: tg.repLo, repHi: tg.repHi } : ex0;
      const last = lastRecord(sessions, entry.exerciseId, { beforeDate: state.date, excludeId: state.id });
      const similar = last ? [] : similarRecords(sessions, exMap, entry.exerciseId, { beforeDate: state.date, excludeId: state.id });
      const pb = personalBest(sessions, entry.exerciseId, { excludeId: state.id });
      const sug = suggestNext(last, ex, { failureOk: plan.intensity !== 'rir' });
      const [rLo, rHi] = repRange(ex);
      const card = h(`<div class="ex-card ${entry.done ? 'done' : ''}"><div class="ex-head">${muscleIcon(ex0)}<span class="name">${esc(tg?.name || ex.name)}${tg?.name && tg.name !== ex.name ? `<small class="muted">（${esc(ex.name)}の記録を引き継ぎ）</small>` : ''}<br><span class="badge">${esc(ex.part)}</span> <span class="badge">${esc(ex.equipment)}</span></span><button type="button" class="done-btn" data-a="done">${entry.done ? '✓ 完了' : '完了'}</button><button class="icon-btn" data-a="rm" aria-label="種目を外す">✕</button></div>
        <div class="ex-done-sum"></div><div class="ex-body"><div class="ex-info">${last ? `前回（${jpDate(last.date)}）：<b>${last.sets.map((s) => `${s.weight ? s.weight + 'kg' : '自重'}×${s.reps}${setRpe(s) != null ? ` 余力${10 - setRpe(s)}` : ''}`).join(' / ')}</b>` : `前回の記録：なし（この種目名での保存はまだありません）${similar.map((x) => `<br>似た名前の種目「${esc(x.name)}」（${jpDate(x.date)}）：<b>${x.sets.map((v) => `${v.weight ? v.weight + 'kg' : '自重'}×${v.reps}`).join(' / ')}</b>`).join('')}`}
        <br>${tg ? `計画：<b>${tg.sets}セット × ${rLo}〜${rHi}回</b>${tg.rest ? `・${REST_TEXT[tg.rest]}` : ''}` : `目標回数：<b>${rLo}〜${rHi}回</b>${ex.repLo ? '' : '<span class="muted">（初期値・種目管理で変更可）</span>'}`}
        ${tg?.warmup ? `<br>ウォームアップ <span class="muted">（本番のセットに数えない）</span>：${esc(tg.warmup)}` : ''}
        ${tg?.note ? `<br><span class="warn">${esc(tg.note)}</span>` : ''}
        ${pb ? `<br>自己ベスト：<b>${pb.maxWeight ? pb.maxWeight + 'kg' : '自重'}×${pb.repsAtMax}回</b>・最大回数 <b>${pb.maxReps}回</b>` : ''}
        ${sug ? `<br>次回の目安 <span class="badge badge-pred">提案</span>：<b class="blue">${esc(sug.text)}</b>` : ''}</div>
        <div class="row" style="margin-bottom:10px">${last ? '<button class="btn btn-sm" data-a="copy">前回をコピー</button>' : ''}${sug ? '<button class="btn btn-sm" data-a="sug">目安を入力</button>' : ''}</div>
        <div class="set-head"><span>セット</span><span>重量(kg)</span><span>回数</span><span>余力</span><span></span></div><div class="sets"></div>
        <button class="btn btn-sm btn-ghost" data-a="addset">＋ セット追加</button><span class="small muted vol" style="margin-left:10px"></span>
        <p class="small muted" style="margin:6px 0 0">余力＝あと何回できたか（0＝限界・1＝あと1回・2＝あと2回）。目安は1〜2。任意。</p></div></div>`);
      const doneSum = () => { const ok = entry.sets.filter((x) => Number(x.reps) > 0); card.querySelector('.ex-done-sum').textContent = ok.length ? ok.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ') + `（${ok.length}セット）` : 'セット未入力'; };
      card.querySelector('[data-a=done]').onclick = () => { const bad = entry.sets.some((x) => x.rpe != null && (x.rpe < 5 || x.rpe > 10)); if (!entry.done && bad) return toast('余力は0〜5で入力してください', 'err'); entry.done = !entry.done; if (entry.done) entry.sets.forEach((x) => { delete x.pre; }); if (entry.done && hasReps(entry)) autoSave().then(() => toast(`${ex0.name}を記録に保存しました`), () => toast('保存できませんでした。もう一度「完了」を押してください', 'err')); card.classList.toggle('done', entry.done); card.querySelector('[data-a=done]').textContent = entry.done ? '✓ 完了' : '完了'; doneSum(); saveDraft(); if (entry.done) { const nx = card.nextElementSibling; if (nx && !nx.classList.contains('done')) nx.scrollIntoView({ behavior: 'smooth', block: 'start' }); } };
      doneSum();
      const setsEl = card.querySelector('.sets');
      const updVol = () => { card.querySelector('.vol').textContent = `ボリューム ${Math.round(entryVolume(entry)).toLocaleString()}kg`; };
      const drawSets = () => {
        setsEl.innerHTML = '';
        entry.sets.forEach((s, si) => {
          const r = h(`<div class="set-row"><span class="no">${si + 1}</span><input class="inp" type="number" inputmode="decimal" step="0.25" value="${s.weight ?? ''}" placeholder="0=自重"><input class="inp" type="number" inputmode="numeric" value="${s.reps ?? ''}" placeholder="回"><input class="inp rpe" type="number" inputmode="decimal" step="0.5" min="0" max="5" value="${s.rpe != null && s.rpe !== '' ? 10 - Number(s.rpe) : ''}" placeholder="任意"><button class="icon-btn">✕</button></div>`);
          const [wI, rI, pI] = r.querySelectorAll('input');
          r.addEventListener('input', () => { delete s.pre; }); wI.oninput = () => { s.weight = num(wI.value); updVol(); }; rI.oninput = () => { s.reps = num(rI.value); updVol(); }; pI.oninput = () => { const r = num(pI.value); s.rpe = r == null ? null : 10 - r; }; // 保存は従来どおり rpe（RPE＝10−RIR）
          r.querySelector('button').onclick = () => { entry.sets.splice(si, 1); drawSets(); };
          setsEl.appendChild(r);
        });
        updVol();
      };
      card.querySelector('[data-a=rm]').onclick = () => { state.entries.splice(idx, 1); removedIds.add(entry.exerciseId); draw(); changed(); };
      card.querySelector('[data-a=addset]').onclick = () => { const p = entry.sets[entry.sets.length - 1]; entry.sets.push(p ? { weight: p.weight, reps: null, rpe: null } : { weight: null, reps: null, rpe: null }); drawSets(); };
      const cp = card.querySelector('[data-a=copy]'); if (cp) cp.onclick = () => { entry.sets = last.sets.map((s) => ({ weight: s.weight, reps: s.reps, rpe: null, pre: true })); drawSets(); toast('前回の内容をコピーしました。実際の結果に直すか「完了」を押すと記録に入ります'); };
      const sg = card.querySelector('[data-a=sug]'); if (sg) sg.onclick = () => { entry.sets = Array.from({ length: sug.sets }, () => ({ weight: sug.weight, reps: sug.reps, pre: true })); drawSets(); toast('目安を入力しました。実際の結果に直すか「完了」を押すと記録に入ります'); };
      drawSets();
      list.appendChild(card);
    });
  }

  actions.querySelector('[data-a=add]').onclick = async () => {
    const id = await pickExercise(exMap);
    if (!id) return;
    exMap = await exerciseMap();
    if (state.entries.some((e) => e.exerciseId === id)) { toast('この種目は既に追加されています', 'err'); return; }
    removedIds.delete(id);
    state.entries.push({ exerciseId: id, sets: [{ weight: null, reps: null }] });
    draw(); saveDraft();
    list.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  actions.querySelector('[data-a=save]').onclick = async () => {
    state.date = meta.querySelector('[name=date]').value;
    calcDur();
    state.note = meta.querySelector('[name=note]').value.trim();
    state.discomfort = meta.querySelector('[name=disc]').value.trim(); if (!state.discomfort) delete state.discomfort; if (!state.fatigue) delete state.fatigue;
    if (!state.date || state.date > today()) return toast('日付を正しく入力してください', 'err');
    if (state.durationMin !== null && (state.durationMin <= 0 || state.durationMin > 600)) return toast('トレーニング時間を確認してください', 'err');
    for (const e of state.entries) for (const s of e.sets) if (s.rpe != null && (s.rpe < 5 || s.rpe > 10)) return toast('余力は0〜5で入力してください', 'err');
    clearTimeout(autoTimer); autoTimer = null; await saving.catch(() => {}); finished = true;
    const entries = state.entries.map(cleanEntry).filter((e) => e.sets.length);
    if (!entries.length) { finished = false; return toast('回数が入力されたセットがありません', 'err'); }
    if (state.planDow == null) { delete state.planDow; delete state.planTitle; }
    const prs = entries.flatMap((e) => detectPR(sessions, e, state.id).map((p) => `${exMap[e.exerciseId]?.name}：${p}`));
    const rec = { ...state, entries, prs };
    if (!prs.length) delete rec.prs;
    delete rec.dirty; delete rec.inputAt;
    const saved = await db.put('sessions', rec);
    clearTimeout(draftTimer); draftTimer = null; await db.setSetting(DKEY, null);
    if (prs.length) toast(`🏆 自己ベスト更新！ ${prs.join(' / ')}`, 'pr'); else toast('トレーニングを保存しました');
    location.hash = `#training?summary=${saved.id}`;
  };
  draw();
  if (restored && state.dirty) autoSave().catch(() => {}); // 前回、自動保存が終わる前に閉じた分
  if (params.addset) setTimeout(() => { const i = state.entries.findIndex((x) => x.exerciseId === params.addset); const el = list.children[i]; if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); const inps = el.querySelectorAll('.set-row'); inps[inps.length - 1]?.querySelectorAll('input')[1]?.focus({ preventScroll: true }); } }, 200);
}

// ================= 今日やった内容（筋トレ画面の一番上） =================
async function todayDoneCard(c, sessions, exMap) {
  const t = trainToday();
  const ss = sessions.filter((x) => x.date === t && (x.entries || []).length).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || ''));
  const last = ss[ss.length - 1];
  const draft = await db.getSetting('trainingDraft', null);
  const hasDraft = hasUnsaved(draft?.state);
  const pastDraft = hasDraft && draft.state.date < t;
  const editDraft = await db.getSetting('trainingEditDraft', null);
  const hasEditDraft = editDraft?.editId && ss.some((x) => x.id === editDraft.editId);
  // 種目ごとにまとめる（同じ種目を最後にもう一度やった分も合算して表示）
  const by = new Map();
  for (const x of ss) for (const e of x.entries) { const g = by.get(e.exerciseId) || { sets: [], sid: x.id }; g.sets.push(...e.sets); g.sid = x.id; by.set(e.exerciseId, g); }
  const totalSets = [...by.values()].reduce((a, g) => a + g.sets.length, 0);
  const vol = ss.reduce((a, x) => a + sessionVolume(x), 0);
  const mins = ss.reduce((a, x) => a + (Number(x.durationMin) || 0), 0);
  const card = h(`<div class="card today-done"><h2><span>今日やった内容｜${jpDate(t)}</span>${ss.length ? `<span class="small muted">${by.size}種目・${totalSets}セット・${Math.round(vol).toLocaleString()}kg${mins ? `・${mins}分` : ''}</span>` : ''}</h2>
    ${hasDraft ? `<div class="plan-advice"><p>${pastDraft ? `${jpDate(draft.state.date)}の記録がまだ保存されていません。<a href="#training?new=1">確認して保存 →</a>` : '記録途中の内容があります（まだ保存されていません）。<a href="#training?new=1">続きを入力 →</a>'}</p></div>` : ''}
    ${hasEditDraft ? `<div class="plan-advice"><p>追加・編集の途中の内容があります（まだ保存されていません）。<a href="#training?edit=${editDraft.editId}">続きを入力 →</a></p></div>` : ''}
    ${ss.length ? `<div class="list">${[...by.entries()].map(([id, g]) => { const ex = exMap[id] || { name: '削除された種目' }; const v = g.sets.reduce((a, x) => a + (Number(x.weight) || 0) * (Number(x.reps) || 0), 0);
      return `<div class="li"><div class="grow"><div class="t">${esc(ex.name)} <span class="small muted">${g.sets.length}セット${v ? `・${Math.round(v).toLocaleString()}kg` : ''}</span></div><div class="s td-sets">${g.sets.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ')}</div></div><a class="btn btn-sm" href="#training?edit=${g.sid}&addset=${id}">＋1セット</a></div>`; }).join('')}</div>
      <div class="row section-gap" style="margin-bottom:0"><a class="btn btn-sm" href="#training?edit=${last.id}&plan=1">メニューの残りを追加</a><a class="btn btn-sm btn-ghost" href="#training?edit=${last.id}">種目を追加・編集</a><a class="btn btn-sm btn-ghost" href="#training?summary=${last.id}">まとめ</a></div>`
    : `<p class="small muted" style="margin:0 0 10px">まだ今日の記録はありません。</p><a class="btn btn-primary btn-block" href="#training?new=1&plan=1">今日のメニューで記録を始める</a>`}</div>`);
  const late = !ss.length ? lateNight(sessions) : null;
  if (late) c.appendChild(lateNightCard(late));
  c.appendChild(card);
  const tr = (await trashList())[0];
  if (tr) {
    const n = tr.state.entries.filter(hasReps);
    const tc = h(`<div class="card section-gap"><p class="small muted" style="margin:0 0 10px">閉じた入力があります：${jpDate(tr.state.date)}・${esc(n.map((e) => exMap[e.exerciseId]?.name || '種目').join('・'))}</p><div class="row" style="margin:0"><button class="btn btn-sm" data-a="back">入力画面に戻す</button><button class="btn btn-sm btn-ghost" data-a="drop">控えを消す</button></div></div>`);
    const rest = async () => db.setSetting(TRASH, (await trashList()).filter((x) => x.at !== tr.at));
    tc.querySelector('[data-a=back]').onclick = async () => {
      const cur = await db.getSetting('trainingDraft', null);
      await rest();
      if (cur?.state && cur.state.id !== tr.state.id && cur.state.entries?.some(hasReps)) await db.setSetting(TRASH, [{ at: new Date().toISOString(), state: cur.state }, ...(await trashList())].slice(0, 5));
      await db.setSetting('trainingDraft', { state: { ...tr.state, dirty: true, inputAt: new Date().toISOString() }, savedAt: new Date().toISOString() });
      location.hash = '#training?new=1';
    };
    tc.querySelector('[data-a=drop]').onclick = async () => { await rest(); tc.remove(); };
    c.appendChild(tc);
  }
}

function pickExercise(exMap) {
  const list = Object.values(exMap).sort((a, b) => BODY_PARTS.indexOf(a.part) - BODY_PARTS.indexOf(b.part) || a.name.localeCompare(b.name, 'ja'));
  let part = null, q = '';
  const body = h(`<div><input class="inp" placeholder="種目名で検索" style="margin-bottom:10px">
    <div class="pill-list" style="margin-bottom:10px"><span class="pill active" data-p="">すべて</span>${BODY_PARTS.map((p) => `<span class="pill" data-p="${p}">${p}</span>`).join('')}</div>
    <div class="list" style="max-height:44vh;overflow:auto"></div>
    <button class="btn btn-sm btn-block section-gap" data-a="new">＋ 新しい種目を作成</button></div>`);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const l = body.querySelector('.list');
    const drawList = () => {
      l.innerHTML = '';
      list.filter((e) => (!part || e.part === part) && (!q || e.name.includes(q))).forEach((e) => {
        const r = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${esc(e.part)}・${esc(e.equipment)}</div></div><span class="blue">選択</span></div>`);
        r.onclick = () => { finish(e.id); body.closest('.modal-wrap')?.click(); };
        l.appendChild(r);
      });
      if (!l.children.length) l.innerHTML = '<div class="empty">該当する種目がありません</div>';
    };
    body.querySelector('input').oninput = (e) => { q = e.target.value.trim(); drawList(); };
    body.querySelectorAll('.pill').forEach((p) => { p.onclick = () => { part = p.dataset.p || null; body.querySelectorAll('.pill').forEach((x) => x.classList.toggle('active', x === p)); drawList(); }; });
    body.querySelector('[data-a=new]').onclick = async () => { body.closest('.modal-wrap')?.click(); const ex = await exerciseForm(); finish(ex ? ex.id : null); };
    drawList();
    modal({ title: '種目を選択', body, actions: [{ label: '閉じる', value: null }] }).then(() => setTimeout(() => finish(null), 0));
  });
}

async function exerciseForm(existing = null) {
  const e = existing || { name: '', part: '胸', equipment: 'ダンベル' };
  const body = h(`<div><div class="field"><label>種目名</label><input name="name" value="${esc(e.name)}" placeholder="例 ケーブルフライ"></div>
    <div class="row"><div class="field"><label>部位</label><select name="part">${BODY_PARTS.map((p) => `<option ${p === e.part ? 'selected' : ''}>${p}</option>`).join('')}</select></div>
    <div class="field"><label>使用器具</label><select name="eq">${EQUIPMENT.map((p) => `<option ${p === e.equipment ? 'selected' : ''}>${p}</option>`).join('')}</select></div></div>
    <div class="row"><div class="field"><label>目標回数（下限）</label><input type="number" inputmode="numeric" name="lo" value="${e.repLo ?? ''}" placeholder="8"></div>
    <div class="field"><label>目標回数（上限）</label><input type="number" inputmode="numeric" name="hi" value="${e.repHi ?? ''}" placeholder="12"></div></div>
    <p class="small muted" style="margin-top:0">上限に全セット届いたら重量を上げる目安にします。空欄なら8〜12回。</p>
    <p class="small red form-err" style="display:none"></p></div>`);
  let saved = null;
  await modal({ title: existing ? '種目を編集' : '新しい種目', body, draftKey: `exercise:${existing?.id || 'new'}`, actions: [{ label: 'キャンセル' }, { label: '保存', cls: 'btn-primary', onClick: async (w) => {
    const name = w.querySelector('[name=name]').value.trim();
    const err = w.querySelector('.form-err');
    if (!name) { err.textContent = '種目名を入力してください'; err.style.display = ''; return false; }
    const all = await db.getAll('exercises');
    if (all.some((x) => x.name === name && x.id !== existing?.id)) { err.textContent = '同じ名前の種目が既にあります'; err.style.display = ''; return false; }
    const lo = num(w.querySelector('[name=lo]').value), hi = num(w.querySelector('[name=hi]').value);
    if ((lo == null) !== (hi == null) || (lo != null && (lo < 1 || hi > 50 || lo > hi || !Number.isInteger(lo) || !Number.isInteger(hi)))) { err.textContent = '目標回数は下限・上限を両方、整数で入力してください（下限≦上限）'; err.style.display = ''; return false; }
    saved = await db.put('exercises', { ...(existing || { builtin: false }), name, part: w.querySelector('[name=part]').value, equipment: w.querySelector('[name=eq]').value, repLo: lo, repHi: hi });
  } }] });
  return saved;
}

async function exerciseManager(c) {
  const list = (await db.getAll('exercises')).sort((a, b) => BODY_PARTS.indexOf(a.part) - BODY_PARTS.indexOf(b.part) || a.name.localeCompare(b.name, 'ja'));
  const sessions = await db.getAll('sessions');
  const used = new Set(sessions.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)));
  c.appendChild(h(`<div class="page-head"><div><h1>種目管理</h1><p>${list.length}種目</p></div><div class="row"><a class="btn btn-ghost" href="#training">← 戻る</a><button class="btn btn-primary" data-a="new">＋ 種目を追加</button></div></div>`));
  c.querySelector('[data-a=new]').onclick = async () => { if (await exerciseForm()) { c.innerHTML = ''; exerciseManager(c); } };
  const card = h('<div class="card"><div class="list"></div></div>');
  list.forEach((e) => {
    const r = h(`<div class="li"><div class="grow"><div class="t">${esc(e.name)}</div><div class="s">${esc(e.part)}・${esc(e.equipment)}・目標${repRange(e).join('〜')}回${e.repLo ? '' : '（初期値）'}${used.has(e.id) ? '・記録あり' : ''}</div></div><button class="icon-btn" data-a="e">✎</button>${used.has(e.id) ? '' : '<button class="icon-btn" data-a="d">🗑</button>'}</div>`);
    r.querySelector('[data-a=e]').onclick = async () => { if (await exerciseForm(e)) { c.innerHTML = ''; exerciseManager(c); } };
    const d = r.querySelector('[data-a=d]');
    if (d) d.onclick = async () => { if (await confirmDialog('種目を削除', `「${e.name}」を削除します。`)) { await db.del('exercises', e.id); c.innerHTML = ''; exerciseManager(c); } };
    card.querySelector('.list').appendChild(r);
  });
  c.appendChild(card);
}

// ================= 筋肥大トレーニング計画（今日のメニュー・今週・部位別セット数・週回数） =================
const STATUS_TXT = { done: ['済', 'green'], today: ['今日', 'blue'], future: ['予定', 'muted'], rest: ['休息', 'muted'], skipOpt: ['休み（週4可）', 'muted'], missed: ['未実施', 'warn'], pre: ['計画前', 'muted'], moved: ['別の日に実施', 'muted'] };

async function planSection(c, sessions, exMap, params = {}, tab = 'today') {
  const plan = await getPlan();
  exMap = await exerciseMap(); // 計画で追加された種目を含める
  const t = trainToday();
  const weights = await db.getAll('weights');
  // URL（#training?menu=N）で来た場合はその日のメニューとして保存
  if (params.menu != null && params.menu !== '' && isTrainingDay(plan.days[Number(params.menu)] || {})) await db.setSetting('todayMenu', Number(params.menu) === dowOf(t) ? null : { date: t, dow: Number(params.menu) });
  const wk = weekReport(plan, sessions, exMap, weekStart(t), t);
  if (tab === 'today') {
  const tc = await todayCards();
  const g = h('<div class="grid g2 plan-grid"></div>');
  g.appendChild(tc.menu);
  const sm = soreFold(tc.sore);

  // 今週のプラン
  const target = plan.weeklyTarget || 5, min = plan.weeklyMin || 4;
  const verdict = wk.startsMid ? `計画開始週（${jpDate(plan.adoptedAt)}から）。回数の判定は来週から。` : wk.count >= target ? '<span class="green">週の目標回数を達成</span>' : wk.count + wk.remaining >= target ? `目標まであと${target - wk.count}回（残りの予定日 ${wk.remaining}日）`
    : wk.count + wk.remaining >= min ? `<span class="warn">週${target}回には届かない。最低${min}回は確保できる（残り${wk.remaining}日）</span>` : `<span class="red">今週は最低${min}回にも届かない。休んだ分を詰め込まず、来週立て直す</span>`;
  const week = h(`<div class="card"><h2><span>今週のプラン</span><span class="small"><b class="${wk.count >= min ? 'green' : ''}">${wk.count}</b> / ${target}回</span></h2>
    <div class="progress"><div style="width:${Math.min(100, (wk.count / target) * 100)}%"></div></div>
    <p class="small" style="margin:8px 0">${verdict}</p>
    <div class="week-plan">${wk.days.map((d) => { const [lbl0, cls] = STATUS_TXT[d.status]; const lbl = d.movedTo ? `${DOW_JP[dowOf(d.movedTo)]}曜に実施` : lbl0; const swapped = d.trained && d.menu !== d.plan.title; return `<div class="kv ${d.date === t ? 'wp-today' : ''}"><span>${DOW_JP[dowOf(d.date)]}　${esc(swapped ? d.menu : d.plan.title)}${swapped ? `<small class="muted wp-plan">予定：${esc(d.plan.title)}</small>` : ''}${d.plan.optional ? ' <span class="badge">週4なら休み可</span>' : ''}</span><span class="${cls}">${lbl}</span></div>`; }).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">週${target}回が目標${min < target ? `、週${min}回でも可` : ''}。<a href="#training?view=plan">メニュー全体・ルール →</a></p></div>`);
  const side = h('<div class="plan-side"></div>');
  side.append(sm, week);
  g.appendChild(side);
  c.appendChild(g);
  return;
  }
  const target = plan.weeklyTarget || 5;

  // 部位別 週間セット数
  const planned = plannedSetsByPart(plan, exMap);
  const plannedMin = plannedSetsByPart(plan, exMap, { includeOptional: false });
  const mx = Math.max(1, ...FOCUS_PARTS.map((pt) => Math.max(planned[pt].direct, wk.sets[pt].direct + wk.sets[pt].indirect)));
  const setsCard = h(`<div class="card section-gap"><h2><span>部位別 週間セット数（今週）</span></h2>
    ${FOCUS_PARTS.map((pt) => { const a = wk.sets[pt]; return `<div class="ps-row"><span class="bar-label">${pt}</span>
      <div class="bar-track ps-track"><div class="bar-fill" style="width:${(a.direct / mx) * 100}%"></div><div class="ps-ind" style="width:${(a.indirect / mx) * 100}%"></div><div class="ps-goal" style="left:${(planned[pt].direct / mx) * 100}%"></div></div>
      <span class="bar-val">${a.direct}${a.indirect ? `<small class="muted">+${a.indirect}</small>` : ''}<small class="muted"> / ${planned[pt].direct}</small></span></div>`; }).join('')}
    <p class="small muted" style="margin:8px 0 0">左の数字＝直接のセット数、＋は複合種目による間接刺激（1セット＝0.5で換算）、／の右と縦線＝計画のセット数（週${plan.weeklyMin}回）。4〜6週間の実績を見てから増減する。</p></div>`);
  c.appendChild(setsCard);

  // 週間トレーニング回数（直近8週）と 週4・週5の比較
  const cur = weekStart(t);
  const bars = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * (7 - i))).map((ws) => { const r = weekReport(plan, sessions, exMap, ws, t); return { label: `${Number(ws.slice(5, 7))}/${Number(ws.slice(8))}`, full: `${jpDate(ws)}〜の週`, value: r.count, note: ws === cur ? '今週（途中）' : '', highlight: ws === cur }; });
  const cmp = frequencyComparison(plan, sessions, exMap, weights, t);
  const row = (lbl, g2) => `<tr><td>${lbl}</td><td>${g2.n}週</td><td>${g2.n ? Math.round(g2.direct) + 'セット' : '—'}</td><td>${g2.n ? Math.round(g2.volume).toLocaleString() + 'kg' : '—'}</td><td>${g2.wDiff != null ? signed(g2.wDiff, 'kg', 2) : '—'}</td></tr>`;
  const fq = h(`<div class="card section-gap"><h2><span>週間トレーニング回数</span><span class="small muted">直近8週</span></h2><div class="wk-chart"></div>
    <h3 class="small" style="margin:14px 0 6px">週5回・週4回の実績比較（計画採用後の完了した週）</h3>
    ${cmp.weeks.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>回数</th><th>週数</th><th>平均セット</th><th>平均ボリューム</th><th>体重 週平均の変化</th></tr></thead><tbody>${row('週5回以上', cmp.g5)}${row('週4回', cmp.g4)}${row('週3回以下', cmp.g3)}</tbody></table></div>` : '<p class="small muted">まだ比較できる週がありません。計画採用（' + jpDate(plan.adoptedAt) + '）の週が終わると集計を始めます。</p>'}</div>`);
  c.appendChild(fq);
  barChart(fq.querySelector('.wk-chart'), { bars, unit: '回', height: 150, target: { value: target, label: '目標' }, emptyText: 'まだトレーニングの記録がありません' });

  // 週次分析（直近8週）：回数・自己ベスト更新数・平均滞在時間・部位別セット（直接＋間接）
  const wkRows = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * i)).map((ws) => {
    const we = addDays(ws, 6);
    const ss = sessions.filter((x) => x.date >= ws && x.date <= we && (x.entries || []).length);
    const r = weekReport(plan, sessions, exMap, ws, t);
    let prs = 0;
    for (const x of ss) { const before = sessions.filter((y) => y.date < x.date); for (const e of x.entries || []) if (detectPR(before, e, null).length) prs++; }
    const durs = ss.map((x) => Number(x.durationMin)).filter((v) => v > 0);
    return { ws, r, prs, n: ss.length, dur: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null, durN: durs.length };
  }).filter((x) => x.n || x.ws === cur);
  const cell = (a) => (a.direct || a.indirect ? `${a.direct}${a.indirect ? `<small class="muted">+${a.indirect}</small>` : ''}` : '<span class="muted">0</span>');
  c.appendChild(h(`<div class="card section-gap"><h2><span>週次分析</span><span class="small muted">直近8週・記録のある週</span></h2>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>週</th><th>回数</th><th>自己ベスト</th><th>平均滞在</th>${FOCUS_PARTS.map((p) => `<th>${p}</th>`).join('')}</tr></thead><tbody>
    ${wkRows.map((w) => `<tr><td>${jpDate(w.ws)}〜${w.ws === cur ? '<small class="muted">（途中）</small>' : ''}</td><td>${w.n}回</td><td>${w.prs}件</td><td>${w.dur != null ? `${w.dur}分<small class="muted">（${w.durN}回分）</small>` : '<span class="muted">未記録</span>'}</td>${FOCUS_PARTS.map((p) => `<td>${cell(w.r.sets[p])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="small muted" style="margin:8px 0 0">部位の数字＝直接のセット数、＋は複合種目による間接刺激（1セット＝0.5換算）。滞在時間は記録した回だけで平均し、未記録の回は推測で補いません。重量・回数の推移は下の「種目別の推移」で確認できます。</p></div>`));
}

// ================= 週間メニュー（表示） =================
async function planView(c) {
  const plan = await getPlan();
  const exMap = await exerciseMap();
  const log = await getPlanLog();
  c.appendChild(h(`<div class="page-head"><div><h1>週間メニュー</h1><p>${esc(plan.name)}・${jpDate(plan.adoptedAt)}採用${plan.updatedAt ? '' : ''}</p></div>
    <div class="row"><a class="btn btn-ghost" href="#training">← 戻る</a><a class="btn btn-primary" href="#training?view=plan&edit_plan=1">メニューを編集</a></div></div>`));
  const rvw = (plan.reviewWeeks || [4])[0] * 7;
  let rvNext = addDays(plan.adoptedAt, rvw); while (rvNext < trainToday()) rvNext = addDays(rvNext, rvw);
  const rvNo = Math.round(daysBetween(plan.adoptedAt, rvNext) / rvw);
  c.appendChild(h(`<div class="card"><h2><span>方針</span></h2><p style="margin:0 0 6px">重点：${plan.focus.map(esc).join(' → ')}。</p>
    <p style="margin:0 0 6px">強度：<b>${esc((INTENSITY[plan.intensity] || INTENSITY.rir).label)}</b></p>
    <p class="small muted" style="margin:0">週${plan.weeklyMin}回（${[6, 0, 1, 2, 3, 4, 5].filter((d) => isTrainingDay(plan.days[d] || {})).map((d) => `${DOW_JP[d]} ${esc(plan.days[d].short || plan.days[d].title)}`).join('・')}）。曜日の変更は本人の指示がある時だけ。ジム利用は最大${plan.plannedMin || 60}分。時間は記録のみで、達成率は評価しない。</p>
    <p class="small" style="margin:8px 0 0">次のプログラム評価：<b>${jpDate(rvNext)}</b>（${rvNo}回目・${(plan.reviewWeeks || [4])[0]}週間ごと）。評価の基準はルールの最後の項目。${daysBetween(trainToday(), rvNext) <= 3 ? '<span class="warn">評価の時期が近い。</span>' : ''}</p></div>`));
  const ps = plannedSetsByPart(plan, await exerciseMap());
  c.appendChild(h(`<details class="card section-gap plan-hist"><summary><b>このメニューの根拠</b> <span class="small muted">研究・専門機関・AIの提案を区別</span></summary>
    <p class="small"><b>分割法の比較</b>（火・水が連続するのが決め手）</p><ul class="plan-rules small">
    <li><b>採用：下半身・上半身・押す日・引く日</b>。上半身の各部位が週2回。火（押す）と水（引く）で同じ筋肉を使わない。</li>
    <li>上半身・下半身（日・火・水すべて上半身全体）：週3回当たるが、連続する火・水で同じ部位を使い回復が追いつかない。</li>
    <li>上半身特化4分割（胸の日・背中の日・肩腕の日）：各部位が週1回になり、1回で同じ部位を10セット以上続けるため後半の質が落ちる。ベンチの練習も週1回。</li>
    <li>押す日・引く日・上半身 の並べ替え：水の上半身 で背中が火から連続する。</li></ul>
    <p class="small"><b>計画の週間セット数</b>（直接、＋は複合種目の間接刺激を0.5で換算）：${FOCUS_PARTS.map((pt) => `${pt} ${ps[pt].direct}${ps[pt].indirect ? `＋${ps[pt].indirect}` : ''}`).join('・')}</p>
    <p class="small"><b>研究（メタ分析）</b></p><ul class="plan-rules small">
    <li>週あたりのセット数が多いほど筋肥大は大きく、週10セット以上で効果が大きい傾向（Schoenfeld ら 2017）。</li>
    <li>セット数を増やすほど上乗せは小さくなる。セット数が同じなら頻度の影響は小さい（Pelland ら 2024）。</li>
    <li>限界の手前で止めても、限界に近いほど筋肥大は大きい（Refalo ら 2023）。</li>
    <li>休憩は60秒より長い方がわずかに有利。90秒を超えると差ははっきりしない（Singer ら 2024）。</li></ul>
    <p class="small"><b>専門機関</b></p><ul class="plan-rules small"><li>NSCA・ACSM：筋肥大は6〜12回前後で複数セット。初心者は週2〜3回から始め、重量は段階的に上げる。</li></ul>
    <p class="small"><b>AIの提案（研究からの推測。実績で見直す）</b></p><ul class="plan-rules small">
    <li>各部位 週約11セットから開始（初心者の上半身として）。腕の直接セットは少なめだが、胸・背中の種目の間接刺激を含めると同水準。</li>
    <li>時間は1セット約45秒＋休憩で推定し、各日 約56〜58分。ベンチ台・ロープ等のアタッチメントは現地確認。</li></ul></details>`));
  const g = h('<div class="grid g2 section-gap"></div>');
  const t = trainToday();
  for (const d of (plan.version >= 4 ? [6, 0, 1, 2, 3, 4, 5] : WEEK_ORDER)) {
    const day = plan.days[d];
    g.appendChild(h(`<div class="card ${dowOf(t) === d ? 'plan-today' : ''}"><h2><span>${DOW_JP[d]}曜日｜${esc(day.title)}</span>${day.rest ? '<span class="badge">休息</span>' : day.optional ? '<span class="badge">追加（休み可）</span>' : ''}</h2>
      <p class="small muted" style="margin:0 0 6px">${esc(day.purpose || '')}${day.time ? `<br>${esc(timeText(day))}` : ''}</p>
      ${(day.items || []).length ? `<div class="list">${day.items.map((i) => itemLine(i, exMap)).join('')}</div>` : ''}</div>`));
  }
  c.appendChild(g);
  c.appendChild(h(`<div class="card section-gap"><h2><span>ルール（重量・回数・回復）</span></h2><ul class="plan-rules">${planRules(plan).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`));
  const hist = await getPlanHistory();
  if (hist.length) {
    const hc = h(`<div class="card section-gap"><h2><span>旧メニュー（履歴）</span></h2></div>`);
    hist.slice().reverse().forEach((old) => {
      const d = h(`<details class="plan-hist"><summary>${esc(old.name)}（${jpDate(old.adoptedAt)}〜${jpDate(old.archivedDate)}）</summary>
        ${WEEK_ORDER.map((dw) => { const day = old.days[dw]; return `<p class="small" style="margin:8px 0 2px"><b>${DOW_JP[dw]}｜${esc(day.title)}</b></p>${(day.items || []).length ? `<p class="small muted" style="margin:0">${day.items.map((i) => `${esc(i.name)} ${i.sets}×${i.repLo}〜${i.repHi}`).join(' ・ ')}</p>` : ''}`; }).join('')}</details>`);
      hc.appendChild(d);
    });
    c.appendChild(hc);
  }
  if (log.length) c.appendChild(h(`<div class="card section-gap"><h2><span>変更履歴</span></h2>${log.slice().reverse().slice(0, 20).map((l) => `<div class="kv"><span>${jpDate(l.date)}</span><span>${esc(l.text)}</span></div>`).join('')}</div>`));
}

// ================= 週間メニュー（編集） =================
async function planEditor(c) {
  const plan = JSON.parse(JSON.stringify(await getPlan()));
  const exAll = (await db.getAll('exercises')).sort((a, b) => BODY_PARTS.indexOf(a.part) - BODY_PARTS.indexOf(b.part) || a.name.localeCompare(b.name, 'ja'));
  const exMap = Object.fromEntries(exAll.map((e) => [e.id, e]));
  c.appendChild(h(`<div class="page-head"><div><h1>メニューを編集</h1><p>保存しても過去の記録は変わりません</p></div><a class="btn btn-ghost" href="#training?view=plan">← 戻る</a></div>`));
  const head = h(`<div class="card"><div class="row">
    <div class="field"><label>週の目標回数</label><input type="number" inputmode="numeric" name="tg" value="${plan.weeklyTarget}"></div>
    <div class="field"><label>最低ライン（回）</label><input type="number" inputmode="numeric" name="mn" value="${plan.weeklyMin}"></div>
    <div class="field" style="flex:2 1 200px"><label>強度</label><select name="int">${Object.entries(INTENSITY).map(([k, v]) => `<option value="${k}" ${plan.intensity === k ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div></div>
    <p class="small muted" style="margin:0">曜日の変更は本人の指示がある時だけ。脚は週1回（土曜 下半身の日）が基本です。</p></div>`);
  c.appendChild(head);
  const wrap = h('<div></div>');
  c.appendChild(wrap);
  const draw = () => {
    wrap.innerHTML = '';
    for (const d of WEEK_ORDER) {
      const day = plan.days[d];
      const card = h(`<div class="card section-gap"><h2><span>${DOW_JP[d]}曜日</span></h2>
        <div class="row"><div class="field" style="flex:1 1 140px"><label>名前</label><input name="title" value="${esc(day.title)}"></div>
        <div class="field" style="flex:2 1 200px"><label>目的</label><input name="purpose" value="${esc(day.purpose || '')}"></div></div>
        <div class="row" style="margin-bottom:8px"><label class="small"><input type="checkbox" name="rest" ${day.rest ? 'checked' : ''}> 休息日</label><label class="small"><input type="checkbox" name="opt" ${day.optional ? 'checked' : ''}> 週4回なら休み可</label></div>
        <div class="items"></div><button class="btn btn-sm btn-ghost" data-a="add" ${day.rest ? 'style="display:none"' : ''}>＋ 種目を追加</button></div>`);
      card.querySelector('[name=title]').oninput = (e) => { day.title = e.target.value; };
      card.querySelector('[name=purpose]').oninput = (e) => { day.purpose = e.target.value; };
      card.querySelector('[name=rest]').onchange = (e) => { day.rest = e.target.checked; draw(); };
      card.querySelector('[name=opt]').onchange = (e) => { day.optional = e.target.checked; };
      const items = card.querySelector('.items');
      if (!day.rest) (day.items || []).forEach((it, idx) => {
        const r = h(`<div class="pe-row"><div class="pe-name">${esc(itemName(it, exMap))}</div>
          <label>セット<input class="inp" type="number" inputmode="numeric" value="${it.sets}"></label><label>回数<input class="inp" type="number" inputmode="numeric" value="${it.repLo}"></label><span>〜</span><label>&nbsp;<input class="inp" type="number" inputmode="numeric" value="${it.repHi}"></label>
          <button class="icon-btn" data-a="up" aria-label="上へ">↑</button><button class="icon-btn" data-a="rm" aria-label="削除">✕</button></div>`);
        const [sI, loI, hiI] = r.querySelectorAll('input');
        sI.oninput = () => { it.sets = num(sI.value); }; loI.oninput = () => { it.repLo = num(loI.value); }; hiI.oninput = () => { it.repHi = num(hiI.value); };
        r.querySelector('[data-a=rm]').onclick = () => { day.items.splice(idx, 1); draw(); };
        r.querySelector('[data-a=up]').onclick = () => { if (idx > 0) { [day.items[idx - 1], day.items[idx]] = [day.items[idx], day.items[idx - 1]]; draw(); } };
        items.appendChild(r);
      });
      card.querySelector('[data-a=add]').onclick = async () => {
        const id = await pickExercise(Object.fromEntries((await db.getAll('exercises')).map((e) => [e.id, e])));
        if (!id) return;
        const ex = await db.get('exercises', id);
        exMap[id] = ex;
        const [lo, hi] = repRange(ex);
        (day.items = day.items || []).push({ exerciseId: id, name: ex.name, part: ex.part, equipment: ex.equipment, sets: 2, repLo: lo, repHi: hi, rest: ['バーベル'].includes(ex.equipment) || /プレス|ロウ|プルダウン/.test(ex.name) ? 'big' : 'small' });
        draw();
      };
      wrap.appendChild(card);
    }
  };
  draw();
  const act = h(`<div class="row section-gap"><button class="btn" data-a="reset" style="flex:1">初期の正式計画に戻す</button><button class="btn btn-primary" data-a="save" style="flex:1">保存する</button></div>`);
  c.appendChild(act);
  act.querySelector('[data-a=reset]').onclick = async () => {
    if (!(await confirmDialog('初期の計画に戻す', 'メニューを正式採用時の内容に戻します。トレーニング記録は変わりません。', '戻す'))) return;
    await resetPlan(); toast('初期の計画に戻しました'); location.hash = '#training?view=plan';
  };
  act.querySelector('[data-a=save]').onclick = async () => {
    const tg = num(head.querySelector('[name=tg]').value), mn = num(head.querySelector('[name=mn]').value);
    if (!(tg >= 1 && tg <= 7 && mn >= 1 && mn <= tg && Number.isInteger(tg) && Number.isInteger(mn))) return toast('週の回数を確認してください（最低ライン≦目標≦7）', 'err');
    for (const d of Object.values(plan.days)) {
      if (!d.title?.trim()) return toast('各曜日の名前を入力してください', 'err');
      if (d.rest) continue;
      for (const it of d.items || []) if (!(it.sets >= 1 && it.sets <= 10 && it.repLo >= 1 && it.repHi >= it.repLo && it.repHi <= 50)) return toast(`${itemName(it, exMap)}のセット数・回数を確認してください`, 'err');
    }
    plan.weeklyTarget = tg; plan.weeklyMin = mn; plan.intensity = head.querySelector('[name=int]').value;
    await savePlan(plan, 'メニューを編集');
    toast('メニューを保存しました'); location.hash = '#training?view=plan';
  };
}

// ================= トレーニング終了後のまとめ =================
async function summaryView(c, id) {
  const sessions = await db.getAll('sessions');
  const s = sessions.find((x) => x.id === id);
  if (!s) { c.innerHTML = '<div class="card">記録が見つかりません。<a href="#training">戻る</a></div>'; return; }
  const exMap = await exerciseMap();
  const plan = await getPlan();
  const others = sessions.filter((x) => x.id !== s.id);
  const rec = (await db.getByDate('recovery', s.date))[0] || null;
  const prs = (s.entries || []).flatMap((e) => detectPR(sessions, e, s.id).map((p) => `${exMap[e.exerciseId]?.name || '種目'}：${p}`));
  const pd = s.planDow != null ? plan.days[s.planDow] : null;
  const planned = gymMinutes(pd) || plannedMinutes(pd);
  const vol = sessionVolume(s);
  const sets = (s.entries || []).reduce((a, e) => a + e.sets.length, 0);
  c.appendChild(h(`<div class="page-head"><div><h1>今日のまとめ</h1><p>${jpDate(s.date)}${s.planTitle ? `・${esc(s.planTitle)}` : ''}</p></div><div class="row"><a class="btn btn-ghost" href="#training?edit=${s.id}">編集</a><a class="btn btn-primary" href="#training">筋トレへ</a></div></div>`));
  c.appendChild(h(`<div class="card"><div class="sum-hero">
    <div><b>${s.durationMin != null ? s.durationMin + '<small>分</small>' : '—'}</b><span>${s.durationMin != null && planned ? `予定${planned}分との差 ${s.durationMin - planned >= 0 ? '+' : '−'}${Math.abs(s.durationMin - planned)}分` : s.durationMin != null ? '所要時間' : '時間は未記録'}</span></div>
    <div><b>${sets}<small>セット</small></b><span>${(s.entries || []).length}種目</span></div>
    <div><b>${Math.round(vol).toLocaleString()}<small>kg</small></b><span>総ボリューム</span></div></div>
    ${s.startTime && s.endTime ? `<p class="small muted" style="margin:10px 0 0;text-align:center">${esc(s.startTime)}〜${esc(s.endTime)}</p>` : ''}
    ${s.fatigue || s.discomfort ? `<p class="small" style="margin:8px 0 0;text-align:center">${s.fatigue ? `疲労度 <b>${s.fatigue}</b>（${SESSION_FATIGUE[s.fatigue - 1]}）` : ''}${s.fatigue && s.discomfort ? '・' : ''}${s.discomfort ? `<span class="warn">違和感：${esc(s.discomfort)}</span>` : ''}</p>` : ''}
    ${prs.length ? `<div class="plan-advice" style="margin-top:12px;border-color:rgba(120,189,232,.5);background:rgba(120,189,232,.08)"><p>🏆 自己ベスト更新 ${prs.length}件：${esc(prs.join(' / '))}</p></div>` : ''}</div>`));
  const list = h('<div class="card section-gap"><h2><span>種目ごとの結果</span><span class="small muted">前回との比較</span></h2><div class="list"></div></div>');
  for (const e of s.entries || []) {
    const ex = exMap[e.exerciseId] || { name: '削除された種目', part: '' };
    const last = lastRecord(others, e.exerciseId, { beforeDate: s.date });
    const top = (sets_) => { const ok = sets_.filter((x) => Number(x.reps) > 0); if (!ok.length) return null; const w = Math.max(...ok.map((x) => Number(x.weight) || 0)); return { w, reps: ok.filter((x) => (Number(x.weight) || 0) === w).reduce((a, x) => a + Number(x.reps), 0) }; };
    const cur = top(e.sets), prev = last ? top(last.sets) : null;
    const verdict = !prev ? '<span class="muted">初回</span>' : cur.w > prev.w || (cur.w === prev.w && cur.reps > prev.reps) ? '<span class="green">前進</span>' : cur.w === prev.w && cur.reps === prev.reps ? '<span class="muted">維持</span>' : '<span class="warn">後退</span>';
    list.querySelector('.list').appendChild(h(`<div class="li">${muscleIcon(ex)}<div class="grow"><div class="t">${esc(ex.name)}</div>
      <div class="s">今回：${e.sets.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ')}</div>
      <div class="s">前回：${last ? `${last.sets.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ')}（${jpDate(last.date)}）` : 'なし'}</div></div><div class="v small">${verdict}</div></div>`));
  }
  c.appendChild(list);
  const sm = rec?.soreMap && Object.keys(rec.soreMap).length ? Object.entries(rec.soreMap).filter(([, v]) => v >= 1).map(([k, v]) => `${k} ${SORE_LV[v]}`).join('・') || 'なし' : null;
  c.appendChild(h(`<div class="card section-gap"><h2><span>疲労・筋肉痛（${jpDate(s.date)}）</span></h2><p class="small" style="margin:0">筋肉痛：${sm ? esc(sm) : '<span class="muted">未記録</span>'}・疲労：${rec?.fatigue ? SORE_LV[Math.min(3, rec.fatigue - 1)] : '<span class="muted">未記録</span>'}</p>
    <p class="small muted" style="margin:6px 0 0">トレーニング後の状態は、明日の朝にホームの身体マップで記録すると次のメニュー判断に使えます。</p></div>`));
}
