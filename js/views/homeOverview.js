// ホーム司令塔：今日やること・事業・お金・長期目標を1枚にまとめる（各画面へのリンク付き）
// 表示するのは記録された値だけ。記録が無い分野は「記録なし」と出し、数値は作らない。
import { h, esc, today, jpDate, jpDateFull } from '../util.js';
import { timeHomeData, timeLabel } from './time.js';
import { moneyHomeData } from './money.js';
import { yen as yenM } from '../money.js';
import { getCashflowPlan, planLeft } from '../cashflowPlan.js';
import { loadBiz, scope, monthSummary as bizMonth, goalFor } from '../bizData.js';
import { loadLife, goalProgress, milestoneProgress } from '../lifeDesign.js';

const safe = async (fn) => { try { return await fn(); } catch (e) { console.warn('[home overview]', e); return null; } };
const empty = (msg) => `<p class="muted small" style="margin:4px 0 0">${msg}</p>`;
const bar = (pct) => (pct == null ? '' : `<div class="progress" style="height:6px;margin-top:4px"><div style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>`);

export async function overviewCard() {
  const t = today(), ym = t.slice(0, 7);
  const [time, money, biz, life] = await Promise.all([safe(timeHomeData), safe(moneyHomeData), safe(loadBiz), safe(loadLife)]);
  const card = h(`<div class="card full home-overview"><h2><span>全体の状況</span><span class="small muted">${jpDate(t)}</span></h2><div class="ov-grid"></div></div>`);
  const grid = card.querySelector('.ov-grid');
  const tile = (title, href, body) => grid.appendChild(h(`<div class="ov-tile"><div class="ov-head"><b>${title}</b><a href="${href}" class="small">開く →</a></div>${body}</div>`));

  // ① 今日やること（時間管理）
  if (time) {
    const ev = time.events, tk = time.tasks;
    const lines = [
      ...ev.slice(0, 2).map((e) => `<div class="kv"><span>${esc(e.title)}</span><span>${e.start_time ? timeLabel(e.start_time) : '終日'}</span></div>`),
      ...tk.slice(0, 3).map((x) => `<div class="kv"><span>${esc(x.title)}</span><span class="${x.due_date && x.due_date < t ? 'red' : ''}">${x.due_date ? (x.due_date < t ? '期限切れ' : '今日まで') : '最優先'}</span></div>`),
    ];
    const more = ev.length + tk.length - lines.length;
    tile('今日やること', '#schedule?tab=today', `
      <div class="ov-nums"><span>予定 <b>${ev.length}</b></span><span>やること <b>${tk.length}</b></span><span>習慣 <b>${time.habitsTotal ? `${time.habitsDone}/${time.habitsTotal}` : '—'}</b></span></div>
      ${lines.length ? `<div class="ov-list">${lines.join('')}</div>${more > 0 ? `<p class="small muted" style="margin:4px 0 0">ほか${more}件</p>` : ''}` : empty('今日の予定・期限のタスクはありません。')}`);
  }

  // ② 事業（今月・全事業の合計）
  if (biz) {
    if (!biz.businesses.length) tile('事業（今月）', '#biz', empty('事業が未登録です。'));
    else {
      const ms = bizMonth(scope(biz, null), ym);
      let salesT = 0, profitT = 0, hasS = false, hasP = false;
      for (const b of biz.businesses) {
        const g = goalFor(biz.goals, b.id, ym);
        if (g?.sales_target) { salesT += Number(g.sales_target); hasS = true; }
        if (g?.profit_target > 0) { profitT += Number(g.profit_target); hasP = true; }
      }
      const sp = hasS ? Math.round((ms.sales / salesT) * 100) : null;
      const pp = hasP ? Math.round((ms.profit / profitT) * 100) : null;
      tile('事業（今月）', '#biz', ms.hasPL || hasS ? `
        <div class="ov-list">
          <div class="kv"><span>売上</span><span>${yenM(ms.sales)}</span></div>${hasS ? `<div class="small muted">目標 ${yenM(salesT)}（${sp}%）</div>${bar(sp)}` : ''}
          <div class="kv"><span>利益</span><span class="${ms.profit < 0 ? 'red' : ms.profit > 0 ? 'green' : ''}">${yenM(ms.profit)}</span></div>${hasP ? `<div class="small muted">目標 ${yenM(profitT)}（${pp}%）</div>${bar(pp)}` : ''}
        </div>${ms.hasPL ? '' : empty('今月の売上・経費は未記録です。')}` : empty('今月の売上・経費は未記録です。'));
    }
  }

  // ③ お金（今月の収支・資産）
  {
    const cf = await getCashflowPlan().catch(() => null);
    const cfLine = cf && (!cf.until || today() <= cf.until) ? `<div class="kv"><span>計画の残額（毎月）</span><span>${yenM(planLeft(cf))}</span></div><div class="small muted">収入${yenM(cf.income)}・支出${yenM(cf.expense)}${cf.until ? `（${Number(cf.until.slice(5, 7))}/${Number(cf.until.slice(8))}まで）` : ''}の計画値</div>` : '';
    if (!money) tile('お金（今月）', '#money', `<div class="ov-list">${cfLine}</div>${empty('口座・収支の記録がありません。')}`);
    else {
      const m = money.month, a = money.accounts, l = money.loans;
      tile('お金（今月）', '#money', `<div class="ov-list">
        ${m.count ? `<div class="kv"><span>収入</span><span>${yenM(m.income)}</span></div>
        <div class="kv"><span>支出の合計</span><span>${yenM(m.spend)}</span></div>
        <div class="kv"><span>残ったお金</span><span class="${m.left < 0 ? 'red' : 'green'}">${yenM(m.left)}</span></div>` : '<div class="small muted">今月の収支は未記録です。</div>'}
        <div class="kv"><span>資産の合計</span><span>${a.list.some((x) => x.balance !== null) ? yenM(a.total) : '記録なし'}</span></div>
        ${a.savingsSet ? `<div class="kv"><span>貯金</span><span>${a.savings === null ? '記録なし' : yenM(a.savings)}</span></div>` : ''}
        ${cfLine}
        ${l.list.length ? `<div class="kv"><span>借入の残り</span><span>${l.list.some((x) => x.balance !== null) ? yenM(l.total) : '記録なし'}${l.pending ? ' <span class="badge badge-todo">内訳待ち</span>' : ''}</span></div>` : ''}
      </div>`);
    }
  }

  // ④ 長期目標（人生設計）
  if (life) {
    const ms = life.long.filter((x) => x.status === 'active').slice(0, 2).map((x) => ({ title: x.title, sub: x.target_date ? `${jpDateFull(x.target_date)}まで` : '', p: milestoneProgress(x) }));
    const gs = life.goals.filter((g) => g.status === 'active').slice(0, Math.max(0, 3 - ms.length)).map((g) => ({ title: g.title, sub: '', p: goalProgress(g) }));
    const items = [...ms, ...gs];
    tile('長期目標', '#life', items.length ? `<div class="ov-list">${items.map((x) => `<div class="ov-goal"><div class="kv"><span>${esc(x.title || '（名前なし）')}</span><span>${x.p.pct != null ? `${x.p.pct}%` : '<span class="muted small">未記録</span>'}</span></div>${x.sub ? `<div class="small muted">${x.sub}</div>` : ''}${bar(x.p.pct)}</div>`).join('')}</div>` : empty('進行中の目標はありません。'));
  }

  if (!grid.children.length) return null;
  return card;
}
