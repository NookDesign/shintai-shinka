// 自己投資 — 生活管理（#daily）：1日の達成状況・日報と振り返り・目標のチェック・達成の記録。
// タスクと習慣の一覧・チェックは時間管理「今日」に一本化し、ここでは件数だけを出す（v0.21.0）
// 新しい保存場所は作らない。時間管理（tasks / habits / habit_logs）、思考・自己成長（reviews）、
// 人生設計（goals / goal_checkins）と同じ記録をそのまま読み書きする（二重管理・二重計上をしない）。
import { load as loadTime, habitScheduled } from './time.js';
import { loadAll as loadMind, reviewForm, ensureStyle as mindStyle } from './mind.js';
import { loadLife, goalProgress, recurDone, recurNow, saveRecurCheck, RECUR_LABEL, horizonOf, periodLabel as goalPeriod } from '../lifeDesign.js';
import { h, esc, today, addDays, jpDate, weekStart, parseDate } from '../util.js';
import { rows as rbRows } from '../rebuild.js';
import { getPrefs as mercariPrefs, dayLine as mercariDay, isMercari } from '../mercari.js';

const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const DOW = ['日', '月', '火', '水', '木', '金', '土'];
const REVIEW_FIELDS = [['did', 'やったこと'], ['results', '成果'], ['issues', '課題'], ['improvements', '改善'], ['next_goal', '次の目標']];

function style() {
  if (document.getElementById('lm-style')) return;
  const s = document.createElement('style');
  s.id = 'lm-style';
  s.textContent = `
  .lm-stats { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }
  @container main (max-width: 560px) { .lm-stats { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .lm-stat { background: var(--card-sub); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; min-width: 0; }
  a.lm-stat { color: inherit; text-decoration: none; }
  .lm-stat span { display: block; font-size: 12px; color: var(--muted); white-space: nowrap; }
  .lm-stat b { font-size: 22px; font-variant-numeric: tabular-nums; }
  .lm-stat small { font-size: 12px; color: var(--muted); margin-left: 2px; }
  .lm-stat.ok { border-color: rgba(72,201,154,.5); } .lm-stat.ok b { color: var(--ok); }
  .lm-rev .kv span:first-child { color: var(--muted); flex: 0 0 auto; }
  .lm-rev .kv span:last-child { font-weight: 500; text-align: left; white-space: pre-wrap; overflow-wrap: anywhere; }
  .lm-goal { padding: 8px 0; border-bottom: 1px dashed rgba(120,189,232,.175); }
  .lm-goal:last-child { border-bottom: 0; }
  .lm-goal .t { display: flex; justify-content: space-between; gap: 8px; font-weight: 600; }
  .lm-goal .t small { color: var(--muted); font-weight: 500; white-space: nowrap; }
  .lm-items { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
  .lm-hist { width: 100%; border-collapse: collapse; font-size: 13px; }
  .lm-hist th { color: var(--muted); font-weight: 600; text-align: center; padding: 6px 4px; border-bottom: 1px solid var(--line); white-space: nowrap; }
  .lm-hist td { text-align: center; padding: 7px 4px; border-bottom: 1px solid rgba(52,66,88,.6); font-variant-numeric: tabular-nums; white-space: nowrap; }
  .lm-hist td:first-child, .lm-hist th:first-child { text-align: left; }
  .lm-hist .full { color: var(--ok); font-weight: 700; } .lm-hist .part { color: var(--warn); } .lm-hist .none { color: var(--dim); }
  `;
  document.head.appendChild(s);
}

const dayLabel = (d) => { const x = parseDate(d); return `${x.getMonth() + 1}/${x.getDate()}（${DOW[x.getDay()]}）`; };

// ある日の達成状況（記録されたものだけで数える。対象がなければ null＝対象なし）
export function dayStatus(d, t, m, L) {
  const tasks = t.tasks.filter((x) => x.due_date === d);
  const tasksDone = tasks.filter((x) => x.status === 'done').length;
  const hbs = t.habits.filter((hb) => habitScheduled(hb, d));
  const hbDone = hbs.filter((hb) => t.logs.some((l) => l.habit_id === hb.id && l.date === d && l.status === 'done')).length;
  const report = m.reviews.find((r) => r.period_type === 'day' && r.period_start === d) || null;
  const daily = L.goals.filter((g) => g.recur === 'day' && g.status === 'active' && Array.isArray(g.checklist) && g.checklist.length);
  let gDone = 0, gTotal = 0;
  for (const g of daily) { const { ids } = recurDone(g, d); gTotal += g.checklist.length; gDone += g.checklist.filter((x) => ids.includes(x.id)).length; }
  return {
    tasks: tasks.length ? { done: tasksDone, total: tasks.length } : null,
    habits: hbs.length ? { done: hbDone, total: hbs.length } : null,
    goals: gTotal ? { done: gDone, total: gTotal } : null,
    report,
  };
}
// その日の学習時間（learning_logs：学び・読書と Audible。Audible は経過時間からの推定を含む）
const learnMin = (m, d) => Math.round(m.learns.filter((x) => x.date === d).reduce((a, x) => a + (x.seconds ? x.seconds / 60 : Number(x.minutes) || 0), 0));
const hmin = (v) => (v >= 60 ? `${Math.floor(v / 60)}時間${v % 60 ? `${v % 60}分` : ''}` : `${v}分`);
const frac = (x) => (x ? `<span class="${x.done >= x.total ? 'full' : x.done ? 'part' : 'none'}">${x.done}/${x.total}</span>` : '<span class="none">—</span>');

export async function renderLifeMgmt(c) {
  style(); mindStyle();
  const t0 = today();
  const [t, m, L, bizItems, mp] = await Promise.all([loadTime(), loadMind(), loadLife(), rbRows('biz_items').catch(() => []), mercariPrefs().catch(() => null)]);
  const mItems = bizItems.filter(isMercari);
  const md = mp && mItems.length ? mercariDay(mItems, t0, mp) : null;
  const st = dayStatus(t0, t, m, L);
  c.appendChild(h(`<div class="page-head"><div><h1>生活管理</h1><p>1日の達成状況と、日報・振り返り・目標のチェック</p></div></div>`));

  // 今日の達成状況
  const stat = (label, x, unit = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="lm-stat ${x && x.done >= x.total ? 'ok' : ''}"><span>${label}${href ? ' ›' : ''}</span>${x ? `<b>${x.done}</b><small>/ ${x.total}${unit}</small>` : '<b class="muted" style="font-size:16px">対象なし</b>'}</${href ? 'a' : 'div'}>`;
  const top = h(`<div class="card full"><h2><span>今日の達成状況</span><span class="small muted">${jpDate(t0)}</span></h2>
    <div class="lm-stats">${stat('今日期限のタスク', st.tasks, '', '#schedule?tab=today')}${stat('今日の習慣', st.habits, '', '#schedule?tab=today')}${stat('毎日の目標', st.goals, '項目')}
    <div class="lm-stat ${st.report ? 'ok' : ''}"><span>日報</span><b style="font-size:16px">${st.report ? '記入済み' : '未記入'}</b></div></div>
    <div class="kv" style="margin-top:10px"><span>今日の学習時間</span><span>${learnMin(m, t0) ? `${hmin(learnMin(m, t0))}${m.learns.some((x) => x.date === t0 && x.time_basis === 'elapsed') ? ' <span class="badge badge-est">推定を含む</span>' : ''}` : '<span class="muted">記録なし</span>'} <a class="small" href="#mind?tab=audible" style="margin-left:6px">Audible ›</a></span></div>
    ${md ? `<div class="kv"><span>今日のメルカリ</span><span>出品 ${md.listed}点・売れた ${md.sold}点${md.sold ? `・売上 ¥${md.sales.toLocaleString('ja-JP')}・利益 ¥${md.profit.toLocaleString('ja-JP')}${md.missing ? '（原価未入力を除く）' : ''}` : ''} <a class="small" href="#biz?tab=mercari" style="margin-left:6px">メルカリ ›</a></span></div>` : ''}
    <p class="small muted" style="margin:8px 0 0">記録された内容だけで数えています。登録がない項目は「対象なし」と表示し、未達成には数えません。学習時間は「学び・読書」とAudibleの記録の合計です。</p></div>`);

  const g = h('<div class="grid g2"></div>');
  g.appendChild(top);

  // 日報と週・月の振り返り（思考・自己成長の「振り返り」と同じ記録）
  const rep = st.report, wk = weekStart(t0), mo = `${t0.slice(0, 7)}-01`;
  const find = (type, start) => m.reviews.find((r) => r.period_type === type && r.period_start === start) || null;
  const rc = h(`<div class="card lm-rev"><h2><span>日報・振り返り</span><a class="small" href="#mind?tab=review">過去の記録 ›</a></h2>
    ${[['day', '今日の日報', rep], ['week', `今週（${jpDate(wk)}〜）`, find('week', wk)], ['month', `今月（${Number(t0.slice(5, 7))}月）`, find('month', mo)]]
    .map(([k, l, r]) => `<div class="kv" style="align-items:center"><span>${l}</span><span><button class="btn btn-sm ${r || k !== 'day' ? '' : 'btn-primary'}" data-r="${k}">${r ? '記入済み・編集' : '書く'}</button></span></div>${k === 'day' && r ? REVIEW_FIELDS.filter(([f]) => r[f]).map(([f, fl]) => `<div class="kv"><span>${fl}</span><span>${esc(String(r[f]).length > 120 ? String(r[f]).slice(0, 120) + '…' : r[f])}</span></div>`).join('') : ''}`).join('')}</div>`);
  const revs = { day: rep, week: find('week', wk), month: find('month', mo) };
  rc.querySelectorAll('[data-r]').forEach((b) => { b.onclick = async () => { if (await reviewForm(m, revs[b.dataset.r], b.dataset.r)) rerender(); }; });
  g.appendChild(rc);

  // 目標（人生設計の毎日・毎週・毎月の目標＝チェック項目、と進行中の短期目標）
  const recur = L.goals.filter((x) => x.recur && x.status === 'active' && Array.isArray(x.checklist) && x.checklist.length)
    .sort((a, b) => ({ day: 1, week: 2, month: 3 }[a.recur] || 9) - ({ day: 1, week: 2, month: 3 }[b.recur] || 9));
  const short = L.goals.filter((x) => !x.recur && x.status === 'active' && horizonOf(x) === 'short').slice(0, 5);
  const gc = h(`<div class="card"><h2><span>目標</span><a class="small" href="#life?tab=goals">目標の追加・編集 ›</a></h2><div class="gl"></div></div>`);
  const gl = gc.querySelector('.gl');
  for (const goal of recur) {
    const { ids } = recurDone(goal);
    const el = h(`<div class="lm-goal"><div class="t"><span>${esc(goal.title)}</span><small>${RECUR_LABEL[goal.recur] || ''}・${recurNow(goal)} ${goal.checklist.filter((x) => ids.includes(x.id)).length}/${goal.checklist.length}</small></div>
      <div class="lm-items">${goal.checklist.map((x) => `<button type="button" class="chip ${ids.includes(x.id) ? 'active' : ''}" data-id="${esc(x.id)}">${ids.includes(x.id) ? '✓ ' : ''}${esc(x.label)}</button>`).join('')}</div></div>`);
    el.querySelectorAll('[data-id]').forEach((b) => { b.onclick = async () => {
      const id = b.dataset.id;
      const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
      await saveRecurCheck(goal, next); rerender();
    }; });
    gl.appendChild(el);
  }
  for (const goal of short) {
    const p = goalProgress(goal);
    gl.appendChild(h(`<div class="lm-goal"><div class="t"><span>${esc(goal.title)}</span><small>${esc(goalPeriod(goal) || '')}</small></div>
      <div class="small muted">${p.pct != null ? `${p.pct}%` : ''}${p.label ? `${p.pct != null ? '・' : ''}${esc(p.label)}` : ''}</div>
      ${p.pct != null ? `<div class="progress" style="height:6px;margin-top:4px"><div style="width:${p.pct}%"></div></div>` : ''}</div>`));
  }
  if (!recur.length && !short.length) gl.innerHTML = '<p class="muted small">進行中の毎日・毎週・毎月の目標と短期目標はありません。人生設計の「目標」で追加できます。</p>';
  g.appendChild(gc);

  // 達成・未達成の記録（直近14日）
  const days = Array.from({ length: 14 }, (_, i) => addDays(t0, -i));
  const hist = h(`<div class="card full"><h2><span>達成の記録（直近14日）</span></h2><div class="tbl-wrap"><table class="lm-hist"><thead><tr><th>日付</th><th>タスク</th><th>習慣</th><th>毎日の目標</th><th>日報</th><th>学習</th></tr></thead><tbody>
    ${days.map((d) => { const s = dayStatus(d, t, m, L); return `<tr><td>${dayLabel(d)}</td><td>${frac(s.tasks)}</td><td>${frac(s.habits)}</td><td>${frac(s.goals)}</td><td>${s.report ? '<span class="full">✓</span>' : '<span class="none">—</span>'}</td><td>${learnMin(m, d) ? hmin(learnMin(m, d)) : '<span class="none">—</span>'}</td></tr>`; }).join('')}
    </tbody></table></div><p class="small muted" style="margin:8px 0 0">分母は「その日が期限のタスク」「その曜日に予定の習慣」「毎日の目標のチェック項目」です。— は対象または記録がない日です。</p></div>`);
  g.appendChild(hist);

  c.appendChild(g);
}
