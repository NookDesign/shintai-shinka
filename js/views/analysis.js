import * as db from '../db.js';
import { weightStats, weeklyGroups, sessionVolume, requiredPace } from '../data.js';
import { h, esc, signed, fmt, jpDate, weekStart, addDays, today, avg } from '../util.js';
import { periodChart } from '../charts.js';

export async function renderAnalysis(c) {
  const ws = await weightStats();
  const sessions = await db.getAll('sessions');
  const meals = await db.getAll('meals');
  c.appendChild(h(`<div class="page-head"><div><h1>成長分析</h1><p>週単位で比較。データが足りない項目は「分析不可」と表示します</p></div></div>`));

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
    return { wk, cur, diff: cur && prevWk ? cur.avg - prevWk.avg : null, days, vol, kcal: avg(dayKcal), p: avg(dayP), mealDays: mealDays.length, isThis: i === 0 };
  });
  const tbl = h(`<div class="card section-gap"><h2><span>週次レポート（直近8週）</span></h2><div style="overflow-x:auto"><table class="tbl">
    <thead><tr><th>週（月曜〜）</th><th>平均体重</th><th>前週比</th><th>筋トレ</th><th>ボリューム</th><th>平均kcal</th><th>平均P</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td>${jpDate(r.wk)}${r.isThis ? ' <span class="badge">今週</span>' : ''}</td>
      <td>${r.cur ? `${r.cur.avg.toFixed(1)}kg<span class="muted small">（${r.cur.count}）</span>` : '<span class="muted">分析不可</span>'}</td>
      <td class="${r.diff > 0 ? 'green' : r.diff < 0 ? 'red' : ''}">${r.diff === null ? '<span class="muted">—</span>' : signed(r.diff, 'kg')}</td>
      <td>${r.days}回</td><td>${Math.round(r.vol).toLocaleString()}kg</td>
      <td>${r.kcal !== null ? Math.round(r.kcal) : '<span class="muted">未記録</span>'}</td><td>${r.p !== null ? Math.round(r.p) + 'g' : '<span class="muted">未記録</span>'}</td></tr>`).join('')}</tbody></table></div>
    <p class="small muted" style="margin-bottom:0">平均kcal・平均Pは「食事を記録した日」だけの平均です。記録漏れがあると実際より低く出ます。</p></div>`);
  c.appendChild(tbl);

  // 今週の簡易評価
  const r0 = rows[0], r1 = rows[1];
  const pace = ws.nextGoal && ws.latest ? requiredPace(ws.latest.weight, ws.nextGoal) : null;
  const good = [], bad = [];
  if (r0.cur && r1.cur) { const d = r0.cur.avg - r1.cur.avg; (pace && d >= pace ? good : bad).push(`週平均体重 ${signed(d, 'kg')}（必要ペース ${pace ? signed(pace, 'kg/週', 2) : '—'}）`); }
  else bad.push('体重データが2週分そろっていないため、増加ペースは分析不可');
  if (r0.days >= 3) good.push(`今週の筋トレ ${r0.days}回`); else bad.push(`今週の筋トレは ${r0.days}回。週3回以上を基準にする`);
  if (r0.mealDays) good.push(`食事記録 ${r0.mealDays}日分`); else bad.push('今週の食事記録がない');
  c.appendChild(h(`<div class="card section-gap trainer"><div class="who">今週の評価 <span class="badge badge-todo">簡易版・PHASE 7で本格化</span></div>
    <p><b class="green">良かった点</b></p><ul>${good.length ? good.map((x) => `<li>${esc(x)}</li>`).join('') : '<li class="muted">該当なし</li>'}</ul>
    <p><b class="red">改善点</b></p><ul>${bad.length ? bad.map((x) => `<li>${esc(x)}</li>`).join('') : '<li class="muted">該当なし</li>'}</ul>
    <p class="small muted">睡眠・体調・身体サイズの変化は、それぞれの機能が完成した段階で分析に加えます。</p></div>`));
}
