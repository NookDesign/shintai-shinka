import * as db from '../db.js';
import { BODY_PARTS, EQUIPMENT, exerciseMap, lastRecord, personalBest, suggestNext, detectPR, entryVolume, sessionVolume, monthlyStats, partFrequency, lastTrainedByPart, epley, repRange, setRpe } from '../data.js';
import { h, esc, today, addDays, jpDate, num, toast, modal, confirmDialog, daysBetween, weekStart, signed } from '../util.js';
import { periodChart, barList, barChart } from '../charts.js';
import { soreMapCard } from '../soremap.js';
import { getPlan, savePlan, resetPlan, getPlanLog, planDay, isTrainingDay, itemName, weekReport, frequencyComparison, plannedSetsByPart, todayAdvice, DOW_JP, WEEK_ORDER, FOCUS_PARTS, REST_TEXT, planRules, INTENSITY, dowOf, menuChoices } from '../plan.js';

export async function renderTraining(c, params = {}) {
  if (params.new || params.edit) return editor(c, params.edit || null, params);
  if (params.view === 'exercises') return exerciseManager(c);
  if (params.view === 'plan') return params.edit_plan ? planEditor(c) : planView(c);
  return overview(c, params);
}

// ================= 一覧 =================
async function overview(c, params) {
  const sessions = await db.getAll('sessions');
  const exMap = await exerciseMap();
  const month = await monthlyStats();
  const freq = await partFrequency(addDays(today(), -30));
  const lastPart = await lastTrainedByPart();
  const timeGoal = await db.getSetting('trainingTimeGoalMin', null);

  c.appendChild(h(`<div class="page-head"><div><h1>筋トレ</h1><p>重量だけでなく回数の増加も成長として評価します</p></div>
    <div class="row"><a class="btn btn-ghost" href="#training?view=plan">週間メニュー</a><a class="btn btn-ghost" href="#training?view=exercises">種目管理</a><a class="btn btn-primary" href="#training?new=1">＋ トレーニングを記録</a></div></div>`));
  await planSection(c, sessions, exMap, params);

  const monthMin = month.sessions.reduce((a, s) => a + (Number(s.durationMin) || 0), 0);
  const g = h('<div class="grid g3"></div>');
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング</div><div class="value">${month.count}<small>回</small></div><div class="sub">総ボリューム ${Math.round(month.volume).toLocaleString()}kg</div></div>`));
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング時間（実績）</div><div class="value">${monthMin}<small>分</small></div>
    <div class="sub">${timeGoal ? `1回の目標 ${timeGoal}分` : '目標時間：未設定（設定から変更可）'}</div></div>`));
  const partsHtml = BODY_PARTS.filter((p) => p !== '全身').map((p) => { const d = lastPart[p] ? daysBetween(lastPart[p], today()) : null; return `<div class="kv"><span>${p}</span><span class="${d === null ? 'muted' : d <= 1 ? 'purple' : d <= 3 ? '' : 'green'}">${d === null ? '記録なし' : d === 0 ? '今日' : `${d}日前`}</span></div>`; }).join('');
  g.appendChild(h(`<div class="card g3-last-full"><h2><span>部位別 最終トレーニング</span></h2><div class="parts-cols">${partsHtml}</div><p class="small muted" style="margin:6px 0 0">目安：同じ部位は48〜72時間空けると回復しやすい</p></div>`));
  c.appendChild(g);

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

  const g2 = h('<div class="grid g2 section-gap"></div>');
  const fc = h('<div class="card"><h2><span>部位別頻度（直近30日）</span></h2><div class="bars"></div></div>');
  barList(fc.querySelector('.bars'), freq, '回');
  g2.appendChild(fc);

  const hist = h('<div class="card"><h2><span>履歴</span></h2><div class="list"></div></div>');
  const l = hist.querySelector('.list');
  if (!sessions.length) l.innerHTML = '<div class="empty">まだ記録がありません</div>';
  sessions.slice().reverse().slice(0, 60).forEach((s) => {
    const names = (s.entries || []).map((e) => exMap[e.exerciseId]?.name || '削除された種目').join('・');
    const row = h(`<div class="li"><div class="grow"><div class="t">${jpDate(s.date)}${s.durationMin ? ` <span class="small muted">${s.durationMin}分</span>` : ''}</div><div class="s">${esc(names)}</div></div>
      <div class="v small">${Math.round(sessionVolume(s)).toLocaleString()}kg</div>
      <button class="icon-btn" data-a="e">✎</button><button class="icon-btn" data-a="d">🗑</button></div>`);
    row.querySelector('[data-a=e]').onclick = () => { location.hash = `#training?edit=${s.id}`; };
    row.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('トレーニング記録を削除', `${jpDate(s.date)} の記録（${names}）を削除します。`)) { await db.del('sessions', s.id); toast('削除しました'); c.innerHTML = ''; overview(c, {}); } };
    l.appendChild(row);
  });
  g2.appendChild(hist);
  c.appendChild(g2);
}

// ================= 記録エディタ =================
async function editor(c, editId, params = {}) {
  const plan = await getPlan();
  const sessions = await db.getAll('sessions');
  let exMap = await exerciseMap();
  const original = editId ? sessions.find((s) => s.id === editId) : null;
  if (editId && !original) { c.innerHTML = '<div class="card">記録が見つかりません。<a href="#training">戻る</a></div>'; return; }
  exMap = await exerciseMap();
  const state = original ? JSON.parse(JSON.stringify(original)) : { date: today(), durationMin: null, note: '', entries: [] };
  // 計画メニューを読み込む（未追加の種目だけ。セットは空欄＝実施した分だけ入力して保存）
  const loadPlan = (dow) => {
    const date = state.date;
    const pd = plan.days[dow] || { rest: true, items: [] };
    if (!isTrainingDay(pd)) return 0;
    let n = 0;
    for (const it of pd.items) {
      if (!exMap[it.exerciseId] || state.entries.some((e) => e.exerciseId === it.exerciseId)) continue;
      const last = lastRecord(sessions, it.exerciseId, { beforeDate: date, excludeId: original?.id });
      const w = !last && it.startWeight ? it.startWeight : null;
      state.entries.push({ exerciseId: it.exerciseId, target: { sets: it.sets, repLo: it.repLo, repHi: it.repHi, rest: it.rest || null, note: it.note || '' }, sets: Array.from({ length: it.sets }, () => ({ weight: w, reps: null, rpe: null })) });
      n++;
    }
    state.planDow = dow; state.planTitle = pd.title;
    return n;
  };
  const choices = menuChoices(plan);
  const pmenu = params.menu != null && params.menu !== '' ? Number(params.menu) : null;
  let selDow = state.planDow ?? (choices.some((m) => m.dow === pmenu) ? pmenu : dowOf(state.date));
  if (!original && params.plan && isTrainingDay(plan.days[selDow] || {})) loadPlan(selDow);

  c.appendChild(h(`<div class="page-head"><div><h1>${original ? 'トレーニングを編集' : 'トレーニングを記録'}</h1><p>実際に行ったセットだけを記録してください</p></div><a class="btn btn-ghost" href="#training">← 戻る</a></div>`));
  const meta = h(`<div class="card"><div class="row">
    <div class="field"><label>日付</label><input type="date" name="date" value="${state.date}" max="${today()}"></div>
    <div class="field"><label>トレーニング時間（分・任意）</label><input type="number" inputmode="numeric" name="dur" placeholder="未入力可" value="${state.durationMin ?? ''}"></div></div>
    <div class="field" style="margin:0"><label>メモ（任意）</label><input name="note" value="${esc(state.note || '')}" placeholder="例 調子良い・肩に違和感"></div></div>`);
  c.appendChild(meta);
  const planBar = h(`<div class="card section-gap plan-bar"><div class="grow small"></div><div class="row section-gap" style="align-items:center;margin-bottom:0"><select class="inp" name="menu" style="flex:1 1 160px">${choices.map((m) => `<option value="${m.dow}">${esc(m.title)}（${DOW_JP[m.dow]}）</option>`).join('')}</select><button class="btn btn-sm" data-a="lp">このメニューを読み込む</button></div></div>`);
  const menuSel = planBar.querySelector('[name=menu]');
  if (choices.some((m) => m.dow === selDow)) menuSel.value = String(selDow);
  const drawPlanBar = () => {
    const pd = planDay(plan, state.date);
    planBar.querySelector('.grow').innerHTML = `${DOW_JP[dowOf(state.date)]}曜日の予定：<b>${esc(pd.title)}</b>${pd.optional ? '（週4なら休み可）' : ''}${state.planTitle && state.planTitle !== pd.title ? `・今回のメニュー：<b class="blue">${esc(state.planTitle)}</b>` : ''}・強度：${esc((INTENSITY[plan.intensity] || INTENSITY.rir).label)}<br><span class="muted">予定どおりできない日は、別のメニューを選んで読み込めます。</span>`;
  };
  planBar.querySelector('[data-a=lp]').onclick = () => { const n = loadPlan(Number(menuSel.value)); drawPlanBar(); toast(n ? `${n}種目を読み込みました。実施したセットだけ入力してください` : '追加する種目はありません'); draw(); };
  drawPlanBar();
  c.appendChild(planBar);
  const list = h('<div class="section-gap"></div>');
  c.appendChild(list);
  const actions = h(`<div class="row section-gap"><button class="btn" data-a="add" style="flex:1">＋ 種目を追加</button><button class="btn btn-primary" data-a="save" style="flex:1">保存する</button></div>`);
  c.appendChild(actions);
  meta.querySelector('[name=date]').onchange = (e) => { state.date = e.target.value; drawPlanBar(); draw(); };

  function draw() {
    list.innerHTML = '';
    if (!state.entries.length) list.appendChild(h('<div class="card empty">「＋ 種目を追加」から今日行った種目を選んでください</div>'));
    state.entries.forEach((entry, idx) => {
      const ex0 = exMap[entry.exerciseId] || { name: '削除された種目', part: '', equipment: '' };
      const tg = entry.target || null;
      const ex = tg ? { ...ex0, repLo: tg.repLo, repHi: tg.repHi } : ex0;
      const last = lastRecord(sessions, entry.exerciseId, { beforeDate: state.date, excludeId: original?.id });
      const pb = personalBest(sessions, entry.exerciseId, { excludeId: original?.id });
      const sug = suggestNext(last, ex, { failureOk: plan.intensity !== 'rir' });
      const [rLo, rHi] = repRange(ex);
      const card = h(`<div class="ex-card"><div class="ex-head"><span class="name">${esc(ex.name)}</span><span class="badge">${esc(ex.part)}</span><span class="badge">${esc(ex.equipment)}</span><button class="icon-btn" data-a="rm" aria-label="種目を外す">✕</button></div>
        <div class="ex-info">${last ? `前回（${jpDate(last.date)}）：<b>${last.sets.map((s) => `${s.weight ? s.weight + 'kg' : '自重'}×${s.reps}${setRpe(s) != null ? `@${setRpe(s)}` : ''}`).join(' / ')}</b>` : '前回の記録：なし（初回）'}
        <br>${tg ? `計画：<b>${tg.sets}セット × ${rLo}〜${rHi}回</b>${tg.rest ? `・${REST_TEXT[tg.rest]}` : ''}` : `目標回数：<b>${rLo}〜${rHi}回</b>${ex.repLo ? '' : '<span class="muted">（初期値・種目管理で変更可）</span>'}`}
        ${tg?.note ? `<br><span class="warn">${esc(tg.note)}</span>` : ''}
        ${pb ? `<br>自己ベスト：<b>${pb.maxWeight ? pb.maxWeight + 'kg' : '自重'}×${pb.repsAtMax}回</b>・最大回数 <b>${pb.maxReps}回</b>` : ''}
        ${sug ? `<br>次回の目安 <span class="badge badge-pred">提案</span>：<b class="blue">${esc(sug.text)}</b>` : ''}</div>
        <div class="row" style="margin-bottom:10px">${last ? '<button class="btn btn-sm" data-a="copy">前回をコピー</button>' : ''}${sug ? '<button class="btn btn-sm" data-a="sug">目安を入力</button>' : ''}</div>
        <div class="set-head"><span>SET</span><span>重量(kg)</span><span>回数</span><span>RPE</span><span></span></div><div class="sets"></div>
        <button class="btn btn-sm btn-ghost" data-a="addset">＋ セット追加</button><span class="small muted vol" style="margin-left:10px"></span>
        <p class="small muted" style="margin:6px 0 0">RPE＝きつさ（10＝限界・9＝あと1回・8＝あと2回）。任意。</p></div>`);
      const setsEl = card.querySelector('.sets');
      const updVol = () => { card.querySelector('.vol').textContent = `ボリューム ${Math.round(entryVolume(entry)).toLocaleString()}kg`; };
      const drawSets = () => {
        setsEl.innerHTML = '';
        entry.sets.forEach((s, si) => {
          const r = h(`<div class="set-row"><span class="no">${si + 1}</span><input class="inp" type="number" inputmode="decimal" step="0.25" value="${s.weight ?? ''}" placeholder="0=自重"><input class="inp" type="number" inputmode="numeric" value="${s.reps ?? ''}" placeholder="回"><input class="inp rpe" type="number" inputmode="decimal" step="0.5" min="5" max="10" value="${s.rpe ?? ''}" placeholder="任意"><button class="icon-btn">✕</button></div>`);
          const [wI, rI, pI] = r.querySelectorAll('input');
          wI.oninput = () => { s.weight = num(wI.value); updVol(); }; rI.oninput = () => { s.reps = num(rI.value); updVol(); }; pI.oninput = () => { s.rpe = num(pI.value); };
          r.querySelector('button').onclick = () => { entry.sets.splice(si, 1); drawSets(); };
          setsEl.appendChild(r);
        });
        updVol();
      };
      card.querySelector('[data-a=rm]').onclick = () => { state.entries.splice(idx, 1); draw(); };
      card.querySelector('[data-a=addset]').onclick = () => { const p = entry.sets[entry.sets.length - 1]; entry.sets.push(p ? { weight: p.weight, reps: null, rpe: null } : { weight: null, reps: null, rpe: null }); drawSets(); };
      const cp = card.querySelector('[data-a=copy]'); if (cp) cp.onclick = () => { entry.sets = last.sets.map((s) => ({ weight: s.weight, reps: s.reps, rpe: null })); drawSets(); toast('前回の内容をコピーしました'); };
      const sg = card.querySelector('[data-a=sug]'); if (sg) sg.onclick = () => { entry.sets = Array.from({ length: sug.sets }, () => ({ weight: sug.weight, reps: sug.reps })); drawSets(); toast('目安を入力しました。実際の結果に合わせて修正してください'); };
      drawSets();
      list.appendChild(card);
    });
  }

  actions.querySelector('[data-a=add]').onclick = async () => {
    const id = await pickExercise(exMap);
    if (!id) return;
    exMap = await exerciseMap();
    if (state.entries.some((e) => e.exerciseId === id)) { toast('この種目は既に追加されています', 'err'); return; }
    state.entries.push({ exerciseId: id, sets: [{ weight: null, reps: null }] });
    draw();
    list.lastElementChild?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };
  actions.querySelector('[data-a=save]').onclick = async () => {
    state.date = meta.querySelector('[name=date]').value;
    state.durationMin = num(meta.querySelector('[name=dur]').value);
    state.note = meta.querySelector('[name=note]').value.trim();
    if (!state.date || state.date > today()) return toast('日付を正しく入力してください', 'err');
    if (state.durationMin !== null && (state.durationMin <= 0 || state.durationMin > 600)) return toast('トレーニング時間を確認してください', 'err');
    for (const e of state.entries) for (const s of e.sets) if (s.rpe != null && (s.rpe < 1 || s.rpe > 10)) return toast('RPEは1〜10で入力してください', 'err');
    const entries = state.entries.map((e) => ({ ...e, ...(e.target ? { target: { sets: e.target.sets, repLo: e.target.repLo, repHi: e.target.repHi } } : {}), sets: e.sets.filter((s) => Number(s.reps) > 0).map((s) => (s.rpe != null ? { weight: Number(s.weight) || 0, reps: Number(s.reps), rpe: Number(s.rpe) } : { weight: Number(s.weight) || 0, reps: Number(s.reps) })) })).filter((e) => e.sets.length);
    if (!entries.length) return toast('回数が入力されたセットがありません', 'err');
    if (state.planDow == null) { delete state.planDow; delete state.planTitle; }
    const prs = entries.flatMap((e) => detectPR(sessions, e, original?.id).map((p) => `${exMap[e.exerciseId]?.name}：${p}`));
    await db.put('sessions', { ...state, entries });
    if (prs.length) toast(`🏆 自己ベスト更新！ ${prs.join(' / ')}`, 'pr'); else toast('トレーニングを保存しました');
    location.hash = '#training';
  };
  draw();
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
  await modal({ title: existing ? '種目を編集' : '新しい種目', body, actions: [{ label: 'キャンセル' }, { label: '保存', cls: 'btn-primary', onClick: async (w) => {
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
const itemLine = (i, exMap) => `<div class="li plan-item"><div class="grow"><div class="t">${esc(itemName(i, exMap))}</div><div class="s">${i.sets}セット × ${i.repLo}〜${i.repHi}回${i.rest ? `・${REST_TEXT[i.rest] || ''}` : ''}${i.startWeight ? `・基準 ${i.startWeight}kg` : ''}</div>${i.note ? `<div class="s plan-note">${esc(i.note)}</div>` : ''}</div></div>`;

async function planSection(c, sessions, exMap, params = {}) {
  const plan = await getPlan();
  exMap = await exerciseMap(); // 計画で追加された種目を含める
  const t = today();
  const rec0 = (await db.getByDate('recovery', t))[0] || null;
  const weights = await db.getAll('weights');
  const menuDow = params.menu != null && params.menu !== '' && isTrainingDay(plan.days[Number(params.menu)] || {}) ? Number(params.menu) : null;
  const doneToday = sessions.some((s) => s.date === t && (s.entries || []).length);
  const wk = weekReport(plan, sessions, exMap, weekStart(t), t);
  const sched = dowOf(t), selDow = menuDow ?? sched;
  const recHref = `#training?new=1&plan=1&menu=${selDow}`;
  const makeToday = (rec) => {
  const adv = todayAdvice(plan, t, { rec, sessions, exMap, latestWeight: weights[weights.length - 1]?.weight ?? null, menuDow });
  const p = adv.plan;
  // 今日のメニュー
  const levelBadge = adv.level === 'rest' ? '<span class="badge">休息</span>' : adv.level === 'lighten' ? '<span class="badge badge-est">軽減を提案</span>' : '';
  const today_ = h(`<div class="card"><h2><span>今日のメニュー｜${DOW_JP[dowOf(t)]}曜日</span>${levelBadge}</h2>
    <div class="menu-pick"><span class="small muted">今日やるメニュー：</span><div class="chips">${menuChoices(plan).map((m) => `<button type="button" class="chip ${m.dow === selDow ? 'active' : ''}" data-m="${m.dow}">${esc(m.title)}${m.dow === sched ? '<small>（予定）</small>' : ''}</button>`).join('')}</div></div>
    <div class="plan-title">${esc(p.title)}</div><p class="small muted" style="margin:2px 0 8px">${esc(p.purpose || '')}</p>
    ${adv.notes.length ? `<div class="plan-advice">${adv.notes.map((n) => `<p>${esc(n)}</p>`).join('')}</div>` : ''}
    ${!adv.recorded ? '<p class="small muted" style="margin:6px 0">今日の筋肉痛・疲労が未記録。下の身体マップをタップすると判断に使います。</p>' : ''}
    <div class="list">${(p.items || []).map((i) => itemLine(i, exMap)).join('')}</div>
    ${isTrainingDay(p) ? `<div class="row section-gap">${doneToday ? `<span class="small green" style="align-self:center">✓ 今日の記録あり</span><a class="btn btn-sm" href="${recHref}">追加で記録</a>` : `<a class="btn btn-primary btn-block" href="${recHref}">このメニューで記録する</a>`}</div>` : ''}</div>`);
  today_.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { location.hash = Number(b.dataset.m) === sched ? '#training' : `#training?menu=${b.dataset.m}`; }; });
  return today_;
  };
  const g = h('<div class="grid g2 plan-grid"></div>');
  let todayEl = makeToday(rec0);
  g.appendChild(todayEl);
  const sm = await soreMapCard(t, { onChange: (rec) => { const n = makeToday(rec); todayEl.replaceWith(n); todayEl = n; } });

  // 今週のプラン
  const target = plan.weeklyTarget || 5, min = plan.weeklyMin || 4;
  const verdict = wk.startsMid ? `計画開始週（${jpDate(plan.adoptedAt)}から）。回数の判定は来週から。` : wk.count >= target ? '<span class="green">週の目標回数を達成</span>' : wk.count + wk.remaining >= target ? `目標まであと${target - wk.count}回（残りの予定日 ${wk.remaining}日）`
    : wk.count + wk.remaining >= min ? `<span class="warn">週${target}回には届かない。最低${min}回は確保できる（残り${wk.remaining}日）</span>` : `<span class="red">今週は最低${min}回にも届かない。休んだ分を詰め込まず、来週立て直す</span>`;
  const week = h(`<div class="card"><h2><span>今週のプラン</span><span class="small"><b class="${wk.count >= min ? 'green' : ''}">${wk.count}</b> / ${target}回</span></h2>
    <div class="progress"><div style="width:${Math.min(100, (wk.count / target) * 100)}%"></div></div>
    <p class="small" style="margin:8px 0">${verdict}</p>
    <div class="week-plan">${wk.days.map((d) => { const [lbl0, cls] = STATUS_TXT[d.status]; const lbl = d.status === 'done' && d.menu && d.menu !== d.plan.title ? `済（${d.menu}）` : lbl0; return `<div class="kv ${d.date === t ? 'wp-today' : ''}"><span>${DOW_JP[dowOf(d.date)]}　${esc(d.plan.title)}${d.plan.optional ? ' <span class="badge">週4なら休み可</span>' : ''}</span><span class="${cls}">${lbl}</span></div>`; }).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">週${target}回が目標、週${min}回でも可。<a href="#training?view=plan">メニュー全体・ルール →</a></p></div>`);
  g.appendChild(sm);
  g.appendChild(week);
  c.appendChild(g);

  // 部位別 週間セット数
  const planned = plannedSetsByPart(plan, exMap);
  const plannedMin = plannedSetsByPart(plan, exMap, { includeOptional: false });
  const mx = Math.max(1, ...FOCUS_PARTS.map((pt) => Math.max(planned[pt].direct, wk.sets[pt].direct + wk.sets[pt].indirect)));
  const setsCard = h(`<div class="card section-gap"><h2><span>部位別 週間セット数（今週）</span></h2>
    ${FOCUS_PARTS.map((pt) => { const a = wk.sets[pt]; return `<div class="ps-row"><span class="bar-label">${pt}</span>
      <div class="bar-track ps-track"><div class="bar-fill" style="width:${(a.direct / mx) * 100}%"></div><div class="ps-ind" style="width:${(a.indirect / mx) * 100}%"></div><div class="ps-goal" style="left:${(planned[pt].direct / mx) * 100}%"></div></div>
      <span class="bar-val">${a.direct}${a.indirect ? `<small class="muted">+${a.indirect}</small>` : ''}<small class="muted"> / ${planned[pt].direct}</small></span></div>`; }).join('')}
    <p class="small muted" style="margin:8px 0 0">左の数字＝直接のセット数、＋は複合種目による間接刺激（1セット＝0.5で換算）、／の右と縦線＝計画のセット数（週5回。週4回なら${FOCUS_PARTS.map((pt) => `${pt}${plannedMin[pt].direct}`).join('・')}）。約4週間の実績を見てから増減する。</p></div>`);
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
}

// ================= 週間メニュー（表示） =================
async function planView(c) {
  const plan = await getPlan();
  const exMap = await exerciseMap();
  const log = await getPlanLog();
  c.appendChild(h(`<div class="page-head"><div><h1>週間メニュー</h1><p>${esc(plan.name)}・${jpDate(plan.adoptedAt)}採用</p></div>
    <div class="row"><a class="btn btn-ghost" href="#training">← 戻る</a><a class="btn btn-primary" href="#training?view=plan&edit_plan=1">メニューを編集</a></div></div>`));
  c.appendChild(h(`<div class="card"><h2><span>方針</span></h2><p style="margin:0 0 6px">上半身の筋肥大と体重増加に集中。重点：${plan.focus.map(esc).join(' → ')}。</p>
    <p style="margin:0 0 6px">強度：<b>${esc((INTENSITY[plan.intensity] || INTENSITY.rir).label)}</b></p>
    <p class="small muted" style="margin:0">週${plan.weeklyTarget}回が目標（週${plan.weeklyMin}回でも可）。トレーニング時間の目標は未設定（実績のみ記録・設定画面で後から設定可）。</p></div>`));
  const g = h('<div class="grid g2 section-gap"></div>');
  const t = today();
  for (const d of WEEK_ORDER) {
    const day = plan.days[d];
    g.appendChild(h(`<div class="card ${dowOf(t) === d ? 'plan-today' : ''}"><h2><span>${DOW_JP[d]}曜日｜${esc(day.title)}</span>${day.rest ? '<span class="badge">休息</span>' : day.optional ? '<span class="badge">週4なら休み可</span>' : ''}</h2>
      <p class="small muted" style="margin:0 0 6px">${esc(day.purpose || '')}</p>
      ${(day.items || []).length ? `<div class="list">${day.items.map((i) => itemLine(i, exMap)).join('')}</div>` : ''}</div>`));
  }
  c.appendChild(g);
  c.appendChild(h(`<div class="card section-gap"><h2><span>ルール（重量・回数・回復）</span></h2><ul class="plan-rules">${planRules(plan).map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`));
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
    <p class="small muted" style="margin:0">70kg達成までは脚トレを標準メニューに入れない方針です。追加する場合は確認が出ます。</p></div>`);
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
        if (ex.part === '脚' && !(await confirmDialog('脚トレを追加しますか？', '70kg達成までは脚トレを標準メニューに入れない方針です。本人の希望として追加する場合のみ続けてください。', '追加する'))) return;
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
