import * as db from '../db.js';
import { BODY_PARTS, EQUIPMENT, exerciseMap, lastRecord, personalBest, suggestNext, detectPR, entryVolume, sessionVolume, monthlyStats, partFrequency, lastTrainedByPart, epley, repRange, setRpe } from '../data.js';
import { h, esc, today, addDays, jpDate, num, toast, modal, confirmDialog, daysBetween } from '../util.js';
import { periodChart, barList } from '../charts.js';

export async function renderTraining(c, params = {}) {
  if (params.new || params.edit) return editor(c, params.edit || null);
  if (params.view === 'exercises') return exerciseManager(c);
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
    <div class="row"><a class="btn btn-ghost" href="#training?view=exercises">種目管理</a><a class="btn btn-primary" href="#training?new=1">＋ トレーニングを記録</a></div></div>`));

  const monthMin = month.sessions.reduce((a, s) => a + (Number(s.durationMin) || 0), 0);
  const g = h('<div class="grid g3"></div>');
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング</div><div class="value">${month.count}<small>回</small></div><div class="sub">総ボリューム ${Math.round(month.volume).toLocaleString()}kg</div></div>`));
  g.appendChild(h(`<div class="card stat"><div class="label">今月のトレーニング時間（実績）</div><div class="value">${monthMin}<small>分</small></div>
    <div class="sub">${timeGoal ? `1回の目標 ${timeGoal}分` : '目標時間：未設定（設定から変更可）'}</div></div>`));
  const partsHtml = BODY_PARTS.filter((p) => p !== '全身').map((p) => { const d = lastPart[p] ? daysBetween(lastPart[p], today()) : null; return `<div class="kv"><span>${p}</span><span class="${d === null ? 'muted' : d <= 1 ? 'purple' : d <= 3 ? '' : 'green'}">${d === null ? '記録なし' : d === 0 ? '今日' : `${d}日前`}</span></div>`; }).join('');
  g.appendChild(h(`<div class="card"><h2><span>部位別 最終トレーニング</span></h2><div style="max-height:180px;overflow:auto">${partsHtml}</div><p class="small muted" style="margin:6px 0 0">目安：同じ部位は48〜72時間空けると回復しやすい</p></div>`));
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
async function editor(c, editId) {
  const sessions = await db.getAll('sessions');
  let exMap = await exerciseMap();
  const original = editId ? sessions.find((s) => s.id === editId) : null;
  if (editId && !original) { c.innerHTML = '<div class="card">記録が見つかりません。<a href="#training">戻る</a></div>'; return; }
  const state = original ? JSON.parse(JSON.stringify(original)) : { date: today(), durationMin: null, note: '', entries: [] };

  c.appendChild(h(`<div class="page-head"><div><h1>${original ? 'トレーニングを編集' : 'トレーニングを記録'}</h1><p>実際に行ったセットだけを記録してください</p></div><a class="btn btn-ghost" href="#training">← 戻る</a></div>`));
  const meta = h(`<div class="card"><div class="row">
    <div class="field"><label>日付</label><input type="date" name="date" value="${state.date}" max="${today()}"></div>
    <div class="field"><label>トレーニング時間（分・任意）</label><input type="number" inputmode="numeric" name="dur" placeholder="未入力可" value="${state.durationMin ?? ''}"></div></div>
    <div class="field" style="margin:0"><label>メモ（任意）</label><input name="note" value="${esc(state.note || '')}" placeholder="例 調子良い・肩に違和感"></div></div>`);
  c.appendChild(meta);
  const list = h('<div class="section-gap"></div>');
  c.appendChild(list);
  const actions = h(`<div class="row section-gap"><button class="btn" data-a="add" style="flex:1">＋ 種目を追加</button><button class="btn btn-primary" data-a="save" style="flex:1">保存する</button></div>`);
  c.appendChild(actions);
  meta.querySelector('[name=date]').onchange = (e) => { state.date = e.target.value; draw(); };

  function draw() {
    list.innerHTML = '';
    if (!state.entries.length) list.appendChild(h('<div class="card empty">「＋ 種目を追加」から今日行った種目を選んでください</div>'));
    state.entries.forEach((entry, idx) => {
      const ex = exMap[entry.exerciseId] || { name: '削除された種目', part: '', equipment: '' };
      const last = lastRecord(sessions, entry.exerciseId, { beforeDate: state.date, excludeId: original?.id });
      const pb = personalBest(sessions, entry.exerciseId, { excludeId: original?.id });
      const sug = suggestNext(last, ex);
      const [rLo, rHi] = repRange(ex);
      const card = h(`<div class="ex-card"><div class="ex-head"><span class="name">${esc(ex.name)}</span><span class="badge">${esc(ex.part)}</span><span class="badge">${esc(ex.equipment)}</span><button class="icon-btn" data-a="rm" aria-label="種目を外す">✕</button></div>
        <div class="ex-info">${last ? `前回（${jpDate(last.date)}）：<b>${last.sets.map((s) => `${s.weight ? s.weight + 'kg' : '自重'}×${s.reps}${setRpe(s) != null ? `@${setRpe(s)}` : ''}`).join(' / ')}</b>` : '前回の記録：なし（初回）'}
        <br>目標回数：<b>${rLo}〜${rHi}回</b>${ex.repLo ? '' : '<span class="muted">（初期値・種目管理で変更可）</span>'}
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
      card.querySelector('[data-a=addset]').onclick = () => { const p = entry.sets[entry.sets.length - 1]; entry.sets.push(p ? { weight: p.weight, reps: p.reps, rpe: null } : { weight: null, reps: null, rpe: null }); drawSets(); };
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
    const entries = state.entries.map((e) => ({ ...e, sets: e.sets.filter((s) => Number(s.reps) > 0).map((s) => (s.rpe != null ? { weight: Number(s.weight) || 0, reps: Number(s.reps), rpe: Number(s.rpe) } : { weight: Number(s.weight) || 0, reps: Number(s.reps) })) })).filter((e) => e.sets.length);
    if (!entries.length) return toast('回数が入力されたセットがありません', 'err');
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
