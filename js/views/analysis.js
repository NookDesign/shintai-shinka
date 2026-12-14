import * as db from '../db.js';
import { weightStats, sessionVolume } from '../data.js';
import { h, esc, signed, jpDate, weekStart, addDays, today, avg, monthKey } from '../util.js';
import { lineChart, barChart } from '../charts.js';
import { dayNutrition, DEFAULT_TRAINER_SETTINGS } from '../trainer.js';
import { weeklyCard, loadTrainerContext } from '../trainerUI.js';

const hm = (m) => (m == null ? '—' : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}m`);

// 期間（週 or 月）ごとの集計。未記録の期間は null（0にしない）
function buildPeriods(mode, n, data) {
  const t = today();
  const keys = [];
  if (mode === 'week') { const w = weekStart(t); for (let i = n - 1; i >= 0; i--) keys.push(addDays(w, -7 * i)); }
  else { const d = new Date(Number(t.slice(0, 4)), Number(t.slice(5, 7)) - 1, 1); for (let i = n - 1; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); keys.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); } }
  const keyOf = mode === 'week' ? weekStart : monthKey;
  return keys.map((k, i) => {
    const inP = (x) => keyOf(x.date) === k;
    const ws = data.weights.filter(inP).map((w) => w.weight);
    const ss = data.sessions.filter(inP);
    const mealDays = {};
    for (const m of data.meals.filter(inP)) (mealDays[m.date] = mealDays[m.date] || []).push(m);
    const dn = Object.values(mealDays).map(dayNutrition).filter(Boolean);
    const sl = data.recovery.filter((r) => inP(r) && r.sleepMin != null).map((r) => r.sleepMin);
    const label = mode === 'week' ? `${Number(k.slice(5, 7))}/${Number(k.slice(8))}` : `${Number(k.slice(5))}月`;
    const full = mode === 'week' ? `${jpDate(k)}〜の週` : `${k.slice(0, 4)}年${Number(k.slice(5))}月`;
    return {
      key: k, label, full, isCur: i === keys.length - 1,
      weight: avg(ws), weightN: ws.length,
      kcal: avg(dn.map((d) => d.kcal)), p: avg(dn.map((d) => d.p)), mealDays: dn.length,
      volume: ss.length ? ss.reduce((a, s) => a + sessionVolume(s), 0) : null, trainDays: new Set(ss.map((s) => s.date)).size,
      sleep: avg(sl), sleepN: sl.length,
    };
  });
}

function trendSection(data, targets, ts) {
  const card = h(`<div class="card"><div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px"><h2 style="margin:0"><span>推移と比較</span></h2>
    <div class="seg" data-k="mode"><button data-v="week">週ごと</button><button data-v="month">月ごと</button></div></div>
    <div class="cmp"></div><div class="grid g2 tcharts"></div>
    <p class="small muted" style="margin:10px 0 0">平均は記録がある日だけで計算します（未記録の日は0として数えません）。棒が無い期間は未記録です。カロリー・タンパク質は食品表示値と推定値が混ざります。</p></div>`);
  let mode = 'week';
  const draw = () => {
    card.querySelectorAll('[data-k=mode] button').forEach((b) => b.classList.toggle('active', b.dataset.v === mode));
    const P = buildPeriods(mode, mode === 'week' ? 8 : 6, data);
    const cur = P[P.length - 1], prev = P[P.length - 2];
    const unitP = mode === 'week' ? '週' : '月';
    // 今期 vs 前期
    const row = (label, c, p, fmtV, unit, d = 1, better = 1) => {
      const diff = c != null && p != null ? c - p : null;
      const cls = diff == null || diff === 0 ? '' : diff * better > 0 ? 'green' : 'red';
      return `<div class="cmp-item"><span>${label}</span><b>${c == null ? '<span class="muted">未記録</span>' : fmtV(c)}</b><small class="${cls}">${diff == null ? `前${unitP} ${p == null ? '未記録' : fmtV(p)}` : `前${unitP}比 ${signed(diff, unit, d)}`}</small></div>`;
    };
    card.querySelector('.cmp').innerHTML = `<p class="small muted" style="margin:0 0 8px">今${unitP}（${esc(cur.label)}〜・途中）と前${unitP}の比較</p><div class="cmp-grid">
      ${row('平均体重', cur.weight, prev.weight, (v) => v.toFixed(1) + 'kg', 'kg', 1, 1)}
      ${row('平均カロリー', cur.kcal, prev.kcal, (v) => Math.round(v).toLocaleString(), 'kcal', 0, 1)}
      ${row('平均タンパク質', cur.p, prev.p, (v) => Math.round(v) + 'g', 'g', 0, 1)}
      ${row('総挙上量', cur.volume, prev.volume, (v) => Math.round(v).toLocaleString() + 'kg', 'kg', 0, 1)}
      ${row('筋トレ回数', cur.trainDays || null, prev.trainDays || null, (v) => v + '回', '回', 0, 1)}
      ${row('平均睡眠（夜）', cur.sleep, prev.sleep, hm, '分', 0, 1)}</div>`;
    const charts = card.querySelector('.tcharts');
    charts.innerHTML = '';
    const box = (title, badge, full) => { const b = h(`<div class="card sub-card${full ? ' full' : ''}"><h3 class="mini-h">${title}${badge ? ` <span class="badge badge-pred">${badge}</span>` : ''}</h3><div class="cc"></div></div>`); charts.appendChild(b); return b.querySelector('.cc'); };
    const wpts = P.filter((p) => p.weight != null).map((p) => ({ date: p.key + (mode === 'month' ? '-01' : ''), value: p.weight, note: `${p.full}・${p.weightN}件の平均` }));
    lineChart(box(`平均体重（${unitP}ごと）`, '実測値から計算'), { points: wpts, unit: 'kg', height: 180, emptyText: '体重の記録がありません' });
    const bars = (f, nf) => P.map((p) => ({ label: p.label, full: p.full, value: f(p), note: nf ? nf(p) : '', highlight: p.isCur }));
    barChart(box('平均摂取カロリー（1日）'), { bars: bars((p) => (p.kcal == null ? null : Math.round(p.kcal)), (p) => `${p.mealDays}日分`), unit: 'kcal', target: targets?.kcal ? { value: targets.kcal, label: '目標' } : null, emptyText: '食事の記録がありません' });
    barChart(box('平均タンパク質（1日）'), { bars: bars((p) => (p.p == null ? null : Math.round(p.p)), (p) => `${p.mealDays}日分`), unit: 'g', target: targets?.p ? { value: targets.p, label: '目標' } : null, emptyText: '食事の記録がありません' });
    barChart(box(`筋トレ 総挙上量（${unitP}合計）`), { bars: bars((p) => (p.volume == null ? null : Math.round(p.volume)), (p) => `${p.trainDays}回`), unit: 'kg', color: '#84c0bc', emptyText: '筋トレの記録がありません' });
    barChart(box('平均睡眠（夜・1日）', '', true), { bars: bars((p) => (p.sleep == null ? null : Math.round(p.sleep / 6) / 10), (p) => `${p.sleepN}日分`), unit: '時間', digits: 1, target: { value: ts.sleepTargetH, label: '目標' }, color: '#9cd8d4', emptyText: '睡眠の記録がありません' });
  };
  card.querySelectorAll('[data-k=mode] button').forEach((b) => { b.onclick = () => { mode = b.dataset.v; draw(); }; });
  requestAnimationFrame(draw);
  return card;
}

export async function renderAnalysis(c, params = {}) {
  if (params.tab === 'cal') {
    c.appendChild(h(`<div class="page-head"><div><h1>成長分析</h1><p>記録カレンダー：毎日の記録と継続を確認</p></div></div>`));
    c.appendChild(tabsEl('cal'));
    const body = h('<div></div>'); c.appendChild(body);
    await (await import('./calendar.js')).calendarTab(body, params);
    return;
  }
  const ws = await weightStats();
  const [sessions, meals, recovery] = await Promise.all(['sessions', 'meals', 'recovery'].map((s) => db.getAll(s)));
  const targets = await db.getSetting('nutritionTargets', null);
  const ts = { ...DEFAULT_TRAINER_SETTINGS, ...((await db.getSetting('trainerSettings', null)) || {}) };
  c.appendChild(h(`<div class="page-head"><div><h1>成長分析</h1><p>週ごと・月ごとに比較。データが足りない項目は「未記録」「分析不可」と表示します</p></div></div>`));
  c.appendChild(tabsEl('week'));
  c.appendChild(trendSection({ weights: ws.list, sessions, meals, recovery }, targets, ts));

  // 直近8週の表
  const P = buildPeriods('week', 8, { weights: ws.list, sessions, meals, recovery }).reverse();
  const rows = P.map((r, i) => {
    const prev = P[i + 1];
    const diff = prev && r.weightN >= 4 && prev.weightN >= 4 ? r.weight - prev.weight : null;
    return `<tr><td>${jpDate(r.key)}${r.isCur ? ' <span class="badge">今週</span>' : ''}</td>
      <td>${r.weight != null ? `${r.weight.toFixed(1)}kg<span class="muted small">（${r.weightN}）</span>` : '<span class="muted">分析不可</span>'}</td>
      <td class="${diff > 0 ? 'green' : diff < 0 ? 'red' : ''}">${diff === null ? '<span class="muted">—</span>' : signed(diff, 'kg')}</td>
      <td>${r.trainDays}回</td><td>${r.volume != null ? Math.round(r.volume).toLocaleString() + 'kg' : '<span class="muted">—</span>'}</td>
      <td>${r.kcal != null ? Math.round(r.kcal).toLocaleString() : '<span class="muted">未記録</span>'}</td><td>${r.p != null ? Math.round(r.p) + 'g' : '<span class="muted">未記録</span>'}</td><td>${r.sleep != null ? hm(r.sleep) : '<span class="muted">未記録</span>'}</td></tr>`;
  }).join('');
  c.appendChild(h(`<div class="card section-gap"><h2><span>週次レポート（直近8週）</span><span class="small muted">前週比は両週とも4日以上の記録がある場合のみ</span></h2><div style="overflow-x:auto"><table class="tbl">
    <thead><tr><th>週（月曜〜）</th><th>平均体重</th><th>前週比</th><th>筋トレ</th><th>総挙上量</th><th>平均kcal</th><th>平均P</th><th>平均睡眠</th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="small muted" style="margin-bottom:0">平均kcal・平均Pは「食事を記録した日」だけの平均です。記録漏れがあると実際より低く出ます。</p></div>`));

  // 週次分析（専属トレーナー）
  const ctx = await loadTrainerContext();
  const holder = h('<div class="section-gap"></div>');
  const show = (wk) => holder.replaceChildren(weeklyCard(ctx, wk, { onNav: show }));
  show(weekStart(today()));
  c.appendChild(holder);
}

function tabsEl(cur) {
  const seg = h(`<div class="seg tabs">${[['week', '推移・週次分析'], ['cal', '記録カレンダー']].map(([id, l]) => `<button data-t="${id}" class="${id === cur ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = b.dataset.t === 'cal' ? '#analysis?tab=cal' : '#analysis'; }; });
  return seg;
}
