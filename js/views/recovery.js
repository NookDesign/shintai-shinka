// 回復・体調（PHASE 6）：夜の睡眠・仮眠（別記録）・疲労感・筋肉痛・体調・意欲・痛み
import * as db from '../db.js';
import { BODY_PARTS, lastTrainedByPart } from '../data.js';
import { h, esc, today, jpDate, jpDateFull, toast, modal, confirmDialog, num, avg, addDays, daysBetween, dayClock, to24, timeSel, bindTimeSel } from '../util.js';
import { SCALE, sleepMinutes, DEFAULT_TRAINER_SETTINGS, safetyRules } from '../trainer.js';
import { loadTrainerContext } from '../trainerUI.js';
import { periodChart } from '../charts.js';
import { soreMapCard, deriveSoreness, LEVELS } from '../soremap.js';

const hm = (m) => (m == null ? '—' : `${Math.floor(m / 60)}時間${Math.round(m % 60) ? `${Math.round(m % 60)}分` : ''}`);

export async function renderRecovery(c, params = {}) {
  const list = await db.getAll('recovery');
  const t = today();
  const ts = { ...DEFAULT_TRAINER_SETTINGS, ...((await db.getSetting('trainerSettings')) || {}) };
  c.appendChild(h(`<div class="page-head"><div><h1>回復・体調</h1><p>夜の睡眠と仮眠は分けて記録。判定は夜の睡眠で行い、合計は参考表示</p></div>
    <button class="btn btn-primary" data-a="new">＋ 今日の記録</button></div>`));
  c.querySelector('[data-a=new]').onclick = async () => { if (await recoveryForm(list.find((r) => r.date === t) || null)) rerender(c); };

  const todayRec = list.find((r) => r.date === t);
  const grid = h('<div class="grid g2"></div>');
  grid.appendChild(await soreMapCard(t, { onChange: () => { clearTimeout(c._rt); c._rt = setTimeout(() => rerender(c), 1500); } }));

  // 今日の調整の提案
  const ctx = await loadTrainerContext();
  const rules = safetyRules(ctx, t, ts);
  const last = await lastTrainedByPart();
  const recent = Object.entries(last).filter(([, d]) => daysBetween(d, t) < 2).map(([p]) => p);
  const sore = todayRec && todayRec.soreness >= 4 ? todayRec.soreParts || [] : [];
  const avoid = [...new Set([...(todayRec?.painParts || []), ...sore, ...recent])];
  const okParts = BODY_PARTS.filter((p) => p !== '全身' && !avoid.includes(p));
  grid.appendChild(h(`<div class="card trainer"><div class="who">トレーナー ／ 今日のトレーニング調整</div>
    ${!todayRec ? '<p class="muted">今日の睡眠・体調が未記録です。記録すると、疲労や痛みに合わせた調整を提案します。</p>' : ''}
    ${rules.length ? rules.map((r) => `<p>⚠ ${esc(r.text)}</p>`).join('') : todayRec ? '<p>安全ルールに当たる記録はありません。予定どおり、フォームを保てる範囲で限界近くまでやろう。</p>' : ''}
    ${recent.length ? `<p class="small">48時間以内に鍛えた部位：${recent.map(esc).join('・')}（回復不足の可能性。目安は推測値）</p>` : ''}
    ${todayRec ? `<p class="small">今日おすすめの部位：<b>${okParts.map(esc).join('・') || '休養'}</b></p>` : ''}
    <p class="small muted" style="margin:6px 0 0">判定は医療的な診断ではありません。痛みが続く・強い場合は医療機関を受診してください。</p></div>`));

  // 直近7日
  const last7 = list.filter((r) => r.date > addDays(t, -7));
  const sl = last7.filter((r) => r.sleepMin != null);
  const naps = last7.filter((r) => r.napMin != null);
  grid.appendChild(h(`<div class="card stat"><h2><span>直近7日</span><span class="small muted">${last7.length}日分の記録</span></h2>
    <div class="label">夜の睡眠（平均）</div><div class="value">${sl.length ? hm(Math.round(avg(sl.map((r) => r.sleepMin)))) : '<span class="muted">—</span>'}</div>
    <div class="sub">${sl.length ? `${ts.sleepMinH}時間未満 ${sl.filter((r) => r.sleepMin < ts.sleepMinH * 60).length}日・目標 ${ts.sleepTargetH}時間` : '睡眠の記録がありません'}</div>
    <div class="sub">仮眠（平均）${naps.length ? `${Math.round(avg(naps.map((r) => r.napMin)))}分（${naps.length}日）` : '未記録'}</div>
    <hr class="sep">
    <div class="row" style="gap:18px">${[['fatigue', '疲労'], ['soreness', '筋肉痛'], ['condition', '体調'], ['motivation', '意欲']].map(([k, l]) => { const a = avg(last7.map((r) => r[k]).filter((x) => x != null)); return `<div><div class="label">${l}</div><b>${a != null ? a.toFixed(1) : '—'}</b></div>`; }).join('')}</div>
    <p class="small muted" style="margin-bottom:0">1〜5段階。疲労・筋肉痛は5が最も強い、体調・意欲は5が最も良い。</p></div>`));

  // 睡眠グラフ
  const ch = h('<div class="card span2"><h2><span>夜の睡眠時間の推移</span><span class="badge badge-real">本人記録</span></h2><div class="pc"></div><p class="small muted" style="margin-bottom:0">線は表示上の補間です。点が実際の記録。</p></div>');
  grid.appendChild(ch);
  c.appendChild(grid);
  periodChart(ch.querySelector('.pc'), () => ({ points: list.filter((r) => r.sleepMin != null).map((r) => ({ date: r.date, value: r.sleepMin / 60 })), unit: '時間', goal: { value: ts.sleepTargetH, label: '目標' }, emptyText: '睡眠の記録がまだありません' }), '1m');

  // 履歴
  const hist = h('<div class="card section-gap"><h2><span>記録の履歴</span></h2><div class="list"></div></div>');
  const ul = hist.querySelector('.list');
  if (!list.length) ul.innerHTML = '<div class="empty">まだ記録がありません。「＋ 今日の記録」から始めましょう。</div>';
  list.slice().reverse().slice(0, 60).forEach((r) => {
    const tags = [r.fatigue && `疲労${r.fatigue}`, r.soreness && `筋肉痛${r.soreness}`, r.condition && `体調${r.condition}`, r.motivation && `意欲${r.motivation}`].filter(Boolean).join('・');
    const row = h(`<div class="li"><div class="grow"><div class="t">${jpDate(r.date)}　夜 ${hm(r.sleepMin)}${r.napMin ? `＋仮眠${r.napMin}分` : ''}${r.pain ? ' <span class="badge" style="color:var(--red);border-color:var(--red)">痛み</span>' : ''}${r.sick ? ' <span class="badge" style="color:var(--red);border-color:var(--red)">体調不良</span>' : ''}</div>
      <div class="s">${r.bedTime && r.wakeTime ? `${dayClock(r.bedTime)}→${dayClock(r.wakeTime)}　` : ''}${tags || '体調は未記録'}${r.note ? `　${esc(r.note)}` : ''}</div></div>
      <button class="icon-btn" data-a="e">✎</button><button class="icon-btn" data-a="d">🗑</button></div>`);
    row.querySelector('[data-a=e]').onclick = async () => { if (await recoveryForm(r)) rerender(c); };
    row.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('記録を削除', `${jpDateFull(r.date)}の睡眠・体調の記録を削除します。`)) { await db.del('recovery', r.id); toast('削除しました'); rerender(c); } };
    ul.appendChild(row);
  });
  c.appendChild(hist);
  if (params.new) { history.replaceState(null, '', '#recovery'); c.querySelector('[data-a=new]').click(); }
}

function scaleRow(key, label, val) {
  return `<div class="rc-row"><span class="rc-lbl">${label}</span><div class="seg scale" data-k="${key}">${SCALE[key].map((l, i) => `<button type="button" data-v="${i + 1}" class="${val === i + 1 ? 'active' : ''}"><small>${l.replace('非常に強い', '激しい')}</small></button>`).join('')}</div></div>`;
}
function partChips(name, selected = []) {
  return `<div class="chips" data-name="${name}">${BODY_PARTS.map((p) => `<button type="button" class="chip ${selected.includes(p) ? 'active' : ''}" data-v="${esc(p)}">${esc(p)}</button>`).join('')}</div>`;
}

export async function recoveryForm(existing = null) {
  const r = existing || { date: today() };
  const useMap = !!(r.soreMap && Object.keys(r.soreMap).length);
  const body = h(`<div class="compact rc-form">
    <div class="row" style="gap:8px"><div class="field" style="flex:1.3 1 0"><label>日付（起床した日）</label><input type="date" name="date" value="${esc(r.date)}" max="${today()}"></div>
    <div class="field" style="flex:1 1 0"><label>仮眠（分）</label><input type="number" inputmode="numeric" name="nap" placeholder="例 40" value="${r.napMin ?? ''}"></div></div>
    <div class="row rc-time" style="gap:8px"><div class="field" style="flex:1 1 0"><label>就寝</label>${timeSel('bed', r.bedTime, { empty: true, end: true })}</div>
    <div class="field" style="flex:1 1 0"><label>起床</label>${timeSel('wake', r.wakeTime, { empty: true, now: true })}</div>
    <div class="field" style="flex:0.6 1 0"><label>夜の睡眠</label><div class="calc" data-calc>—</div></div></div>
    <p class="small muted" style="margin:0 0 6px">1日は5:00〜29:00です。夜0時以降に寝た時は 24〜28 時（翌1:30 は 25:30）を選びます。</p>
    ${scaleRow('fatigue', '疲労', r.fatigue)}${useMap ? `<div class="rc-row"><span class="rc-lbl">筋肉痛</span><span class="small muted rc-map">身体マップ：${esc(Object.entries(r.soreMap).filter(([, v]) => v >= 1).map(([k, v]) => `${k} ${LEVELS[v]}`).join('・') || 'なし')}</span></div>` : `${scaleRow('soreness', '筋肉痛', r.soreness)}
    <div class="field sore-parts" style="${r.soreness >= 2 ? '' : 'display:none'}"><label>筋肉痛の部位</label>${partChips('soreParts', r.soreParts)}</div>`}
    ${scaleRow('condition', '体調', r.condition)}${scaleRow('motivation', '意欲', r.motivation)}
    <div class="rc-checks"><label class="rc-check"><input type="checkbox" name="pain" ${r.pain ? 'checked' : ''}> 関節・腰の痛み</label><label class="rc-check"><input type="checkbox" name="sick" ${r.sick ? 'checked' : ''}> 発熱・体調不良</label></div>
    <div class="field pain-parts" style="${r.pain ? '' : 'display:none'}"><label>痛みの部位</label>${partChips('painParts', r.painParts)}<input name="painNote" placeholder="具体的な場所・状況（任意）" value="${esc(r.painNote || '')}" style="margin-top:6px"></div>
    <div class="rc-row"><span class="rc-lbl">メモ</span><input class="inp" name="note" value="${esc(r.note || '')}" placeholder="任意（空欄の項目は未記録）"></div>
    <p class="small red form-err" style="display:none;margin:4px 0 0"></p></div>`);
  const vals = { fatigue: r.fatigue ?? null, soreness: r.soreness ?? null, condition: r.condition ?? null, motivation: r.motivation ?? null };
  bindTimeSel(body);
  const calc = () => { const m = sleepMinutes(body.querySelector('[name=bed]').value, body.querySelector('[name=wake]').value); body.querySelector('[data-calc]').textContent = m == null ? '—' : hm(m); return m; };
  body.querySelectorAll('[name=bed],[name=wake]').forEach((i) => i.addEventListener('input', calc)); calc();
  body.querySelectorAll('.scale').forEach((seg) => seg.querySelectorAll('button').forEach((b) => b.onclick = () => {
    const k = seg.dataset.k, v = Number(b.dataset.v);
    vals[k] = vals[k] === v ? null : v; // もう一度押すと未選択に戻す
    seg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', Number(x.dataset.v) === vals[k]));
    if (k === 'soreness' && !useMap) body.querySelector('.sore-parts').style.display = vals.soreness >= 2 ? '' : 'none';
  }));
  body.querySelectorAll('.chip').forEach((b) => b.onclick = () => b.classList.toggle('active'));
  body.querySelector('[name=pain]').onchange = (e) => { body.querySelector('.pain-parts').style.display = e.target.checked ? '' : 'none'; };
  const err = (w, m) => { const e = w.querySelector('.form-err'); e.textContent = m; e.style.display = ''; return false; };
  return modal({
    title: existing ? '睡眠・体調を編集' : '睡眠・体調を記録', body, draftKey: `recovery:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
      const date = w.querySelector('[name=date]').value;
      if (!date || date > today()) return err(w, '日付を正しく入力してください');
      const bed = to24(w.querySelector('[name=bed]').value) || null, wake = to24(w.querySelector('[name=wake]').value) || null;
      if ((bed && !wake) || (!bed && wake)) return err(w, '就寝と起床は両方入力してください（片方だけでは睡眠時間を計算できません）');
      const sleepMin = sleepMinutes(bed, wake);
      if (sleepMin != null && sleepMin > 16 * 60) return err(w, `睡眠時間が${hm(sleepMin)}になります。時刻を確認してください`);
      const nap = num(w.querySelector('[name=nap]').value);
      if (nap != null && (nap < 0 || nap > 300)) return err(w, '仮眠は0〜300分で入力してください');
      const chips = (n) => [...w.querySelectorAll(`[data-name=${n}] .chip.active`)].map((b) => b.dataset.v);
      const pain = w.querySelector('[name=pain]').checked;
      const rec = { ...(existing || {}), date, bedTime: bed, wakeTime: wake, sleepMin, napMin: nap, ...vals,
        soreParts: vals.soreness >= 2 ? chips('soreParts') : [], pain, painParts: pain ? chips('painParts') : [], painNote: pain ? w.querySelector('[name=painNote]').value.trim() : '',
        sick: w.querySelector('[name=sick]').checked, note: w.querySelector('[name=note]').value.trim(), source: 'reported' };
      if (useMap) deriveSoreness(rec);
      const filled = sleepMin != null || nap != null || Object.values(vals).some((v) => v != null) || pain || rec.sick || rec.note;
      if (!filled) return err(w, '少なくとも1つの項目を入力してください');
      const same = (await db.getByDate('recovery', date)).filter((x) => !existing || x.id !== existing.id);
      if (same.length) return err(w, `${jpDateFull(date)}の記録は既にあります。履歴から編集してください。`);
      await db.put('recovery', rec);
      toast('睡眠・体調を記録しました');
    } }],
  });
}

function rerender(c) { c.innerHTML = ''; renderRecovery(c); }
