import * as db from '../db.js';
import { weightStats, weeklyGroups, sessionVolume, requiredPace } from '../data.js';
import { h, esc, signed, fmt, jpDate, weekStart, addDays, today, avg } from '../util.js';
import { periodChart } from '../charts.js';
import { loadTrainerContext, weeklyCard } from '../trainerUI.js';

export async function renderAnalysis(c, params = {}) {
  if (params.tab === 'cal') {
    c.appendChild(h(`<div class="page-head"><div><h1>成長分析</h1><p>記録カレンダー：毎日の記録と継続を確認</p></div></div>`));
    c.appendChild(tabsEl('cal'));
    const body = h('<div></div>'); c.appendChild(body);
    await (await import('./calendar.js')).calendarTab(body, params);
    return;
  }
  const ws = await weightStats();
  const sessions = await db.getAll('sessions');
  const meals = await db.getAll('meals');
  const recs = await db.getAll('recovery');
  c.appendChild(h(`<div class="page-head"><div><h1>成長分析</h1><p>週単位で比較。データが足りない項目は「分析不可」と表示します</p></div></div>`));
  c.appendChild(tabsEl('week'));

  const weekly = weeklyGroups(ws.list, (w) => w.weight);
  const chart = h('<div class="card"><h2><span>週間平均体重</span><span class="badge badge-pred">実測値から計算</span></h2><div class="pc"></div></div>');
  c.appendChild(chart);
  periodChart(chart.querySelector('.pc'), () => ({ points: weekly.map((w) => ({ date: w.week, value: w.avg, note: `${w.count}件の平均` })), unit: 'kg', goal: ws.nextGoal ? { value: ws.nextGoal.weight, label: '目標' } : null, emptyText: '体重の記録がまだありません' }), 'all');

  // 直近8週の表
  const thisWeek = weekStart(today());
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(thisWeek, -7 * i));
  const byWeek = Object.fromEntries(weekly.map((w) => [w.week, w]));
  const rows = weeks.map((wk, i) => {
    const prevWk = byWeek[addDays(wk, -7)];
    const cur = byWeek[wk];
    const ss = sessions.filter((s) => weekStart(s.date) === wk);
    const days = new Set(ss.map((s) => s.date)).size;
    const vol = ss.reduce((a, s) => a + sessionVolume(s), 0);
    const md = meals.filter((m) => weekStart(m.date) === wk);
    const mealDays = [...new Set(md.map((m) => m.date))];
    const dayKcal = mealDays.map((d) => md.filter((m) => m.date === d).reduce((a, m) => a + (Number(m.kcal) || 0), 0));
    const dayP = mealDays.map((d) => md.filter((m) => m.date === d).reduce((a, m) => a + (Number(m.p) || 0), 0));
    const sl = recs.filter((r) => weekStart(r.date) === wk && r.sleepMin != null).map((r) => r.sleepMin);
    return { sleep: avg(sl), wk, cur, diff: cur && prevWk && cur.count >= 4 && prevWk.count >= 4 ? cur.avg - prevWk.avg : null, days, vol, kcal: avg(dayKcal), p: avg(dayP), mealDays: mealDays.length, isThis: i === 0 };
  });
  const tbl = h(`<div class="card section-gap"><h2><span>週次レポート（直近8週）</span><span class="small muted">前週比は両週とも4日以上の記録がある場合のみ</span></h2><div style="overflow-x:auto"><table class="tbl">
    <thead><tr><th>週（月曜〜）</th><th>平均体重</th><th>前週比</th><th>筋トレ</th><th>ボリューム</th><th>平均kcal</th><th>平均P</th><th>平均睡眠</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${jpDate(r.wk)}${r.isThis ? ' <span class="badge">今週</span>' : ''}</td>
      <td>${r.cur ? `${r.cur.avg.toFixed(1)}kg<span class="muted small">（${r.cur.count}）</span>` : '<span class="muted">分析不可</span>'}</td>
      <td class="${r.diff > 0 ? 'green' : r.diff < 0 ? 'red' : ''}">${r.diff === null ? '<span class="muted">—</span>' : signed(r.diff, 'kg')}</td>
      <td>${r.days}回</td><td>${Math.round(r.vol).toLocaleString()}kg</td>
      <td>${r.kcal !== null ? Math.round(r.kcal) : '<span class="muted">未記録</span>'}</td><td>${r.p !== null ? Math.round(r.p) + 'g' : '<span class="muted">未記録</span>'}</td><td>${r.sleep !== null ? `${Math.floor(r.sleep / 60)}h${String(Math.round(r.sleep % 60)).padStart(2, '0')}m` : '<span class="muted">未記録</span>'}</td></tr>`).join('')}</tbody></table></div>
    <p class="small muted" style="margin-bottom:0">平均kcal・平均Pは「食事を記録した日」だけの平均です。記録漏れがあると実際より低く出ます。</p></div>`);
  c.appendChild(tbl);

  // 週次分析（専属トレーナー）
  const ctx = await loadTrainerContext();
  const holder = h('<div class="section-gap"></div>');
  const show = (wk) => holder.replaceChildren(weeklyCard(ctx, wk, { onNav: show }));
  show(weekStart(today()));
  c.appendChild(holder);
}

function tabsEl(cur) {
  const seg = h(`<div class="seg tabs">${[['week', '週次分析'], ['cal', '記録カレンダー']].map(([id, l]) => `<button data-t="${id}" class="${id === cur ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = b.dataset.t === 'cal' ? '#analysis?tab=cal' : '#analysis'; }; });
  return seg;
}
