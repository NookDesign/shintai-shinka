// ホーム「現在地」：身体・事業・思考（読書・Audible）・メルカリ・お金・生活と時間を2列の小さなカードで見る。
// ここでは何も保存しない。各分野の正本（身体管理・事業管理・本棚・お金・時間管理）を読んで、要点の数字だけを出す。
// 記録が無い分野は「未記録」「データなし」と出し、数値を作らない。カード全体をタップすると各画面へ移動する。
import * as db from '../db.js';
import { h, esc, today, jpDate, jpDateFull, addDays, weekStart, signed, daysBetween } from '../util.js';
import { weightStats, monthlyStats } from '../data.js';
import { moneyHomeData } from './money.js';
import { yen } from '../money.js';
import { getCashflowPlan, planLeft } from '../cashflowPlan.js';
import { loadBiz, scope, monthSummary as bizMonth, goalFor } from '../bizData.js';
import { loadLife, goalProgress, milestoneProgress } from '../lifeDesign.js';
import { loadLifeData, weekSummary, bizDone } from '../life.js';
import { getPlan } from '../plan.js';
import { rows } from '../rebuild.js';
import { listBooks, sumMinutes } from '../books.js';
import { load as loadTime } from './time.js';
import { loadAll as loadMind } from './mind.js';
import { dayStatus } from './lifeMgmt.js';

const safe = async (fn) => { try { return await fn(); } catch (e) { console.warn('[home summary]', e); return null; } };
const bar = (pct) => (pct == null ? '' : `<div class="progress hd-bar"><div style="width:${Math.max(0, Math.min(100, pct))}%"></div></div>`);
const none = (msg) => `<div class="hd-none">${msg}</div>`;
const hmin = (v) => { v = Math.round(v || 0); return v >= 60 ? `${Math.floor(v / 60)}時間${v % 60 ? `${v % 60}分` : ''}` : `${v}分`; };
const line = (label, value) => `<div class="hd-kv"><span>${label}</span><b>${value}</b></div>`;
const muted = (s) => `<span class="muted">${s}</span>`;
const ago = (iso) => {
  if (!iso) return '';
  const t = new Date(iso); if (isNaN(t)) return '';
  const min = Math.round((Date.now() - t.getTime()) / 60000);
  if (min < 60) return `${Math.max(1, min)}分前`;
  if (min < 1440) return `${Math.round(min / 60)}時間前`;
  return `${Math.round(min / 1440)}日前`;
};

// show：js/homeLayout.js の表示設定。普段は1分野3〜4行に絞り、detail の時だけ細かい数字（more）も出す。
// 記録がまだ無い分野はカードにせず、下に名前だけ並べる（記録すると自動でカードになる）。
export async function domainSummary(show) {
  const t = today(), ym = t.slice(0, 7);
  const card = h(`<div class="card full home-domains"><h2><span>現在地</span><span class="small muted">タップで各画面へ</span></h2><div class="hd-grid"></div><div class="hd-goals"></div></div>`);
  const grid = card.querySelector('.hd-grid');
  const more = (s) => (show.detail ? s : '');
  const blank = [];
  const tile = (cls, title, href, body, foot = '', noData = false) => {
    if (!show[cls.slice(3)]) return;
    if (noData && !show.empty) { blank.push([title, href]); return; }
    const el = h(`<a class="hd-tile ${cls}" href="${href}"><div class="hd-head"><b>${title}</b><span class="hd-go">›</span></div>${body}${foot ? `<div class="hd-foot">${foot}</div>` : ''}</a>`);
    grid.appendChild(el);
  };
  const [ws, month, meas, biz, life, plan, books, learns, money, cf, timeD, mind, lifeGoals, mercari] = await Promise.all([
    safe(weightStats), safe(monthlyStats), safe(() => db.getAll('measurements')), safe(loadBiz), safe(loadLifeData), safe(getPlan),
    safe(listBooks), safe(() => rows('learning_logs')), safe(moneyHomeData), safe(getCashflowPlan), safe(loadTime), safe(loadMind), safe(loadLife), safe(mercariData),
  ]);
  const week = life && plan ? safe(() => weekSummary(life, plan, t, t)) : null;
  const wk = await week;

  // ① 身体（体重の正本は身体管理。ホームで体重を出すのはここだけ）
  {
    const L = ws?.latest, fg = ws?.finalGoal, ng = ws?.nextGoal;
    let body;
    if (!ws) body = none('読み込めませんでした');
    else {
      const old = L && L.date !== t ? `${jpDate(L.date)}・${daysBetween(L.date, t)}日前` : '今日';
      const base = ws.list?.length > 1 ? [...ws.list].reverse().find((w) => w.date <= addDays(L.date, -28)) : null;
      const lastMeas = (meas || []).map((m) => m.date).sort().pop();
      body = `${L ? `<div class="hd-big">${L.weight.toFixed(1)}<small>kg</small> <span class="badge badge-real">実測</span></div><div class="hd-sub">${old}${ws.diffPrev != null ? `・前回比 <span class="${ws.diffPrev > 0 ? 'green' : ws.diffPrev < 0 ? 'red' : ''}">${signed(ws.diffPrev, 'kg')}</span>` : ''}</div>`
        : `<div class="hd-big muted">—</div><div class="hd-sub">体重は未記録</div>`}
        ${ng && L ? line(`${ng.weight}kgまで`, `あと${Math.max(0, ng.weight - L.weight).toFixed(1)}kg`) : line('目標', ng ? `${ng.weight}kg` : muted('未設定'))}
        ${fg ? `${line(`${fg.weight}kg達成率`, ws.progress != null ? `${ws.progress.toFixed(0)}%` : muted('未記録'))}${bar(ws.progress)}` : ''}
        ${line('今月の筋トレ', month ? `${month.count}回` : '—')}
        ${more(line('4週の変化', base ? `<span class="${L.weight - base.weight > 0 ? 'green' : L.weight - base.weight < 0 ? 'red' : ''}">${signed(L.weight - base.weight, 'kg')}</span>` : muted('データ不足')))}
        ${more(line('最新の身体測定', lastMeas ? jpDate(lastMeas) : muted('未記録')))}`;
    }
    tile('hd-body', '身体', '#body', body);
  }

  // ② 事業（売上・利益の正本は事業管理、作業時間は生活スケジュールの事業作業）
  {
    let body;
    if (!biz) body = none('読み込めませんでした');
    else if (!biz.businesses.length) body = none('事業が未登録です');
    else {
      const ms = bizMonth(scope(biz, null), ym);
      let salesT = 0, profitT = 0, hasS = false, hasP = false;
      for (const b of biz.businesses) {
        const g = goalFor(biz.goals, b.id, ym);
        if (g?.sales_target) { salesT += Number(g.sales_target); hasS = true; }
        if (g?.profit_target > 0) { profitT += Number(g.profit_target); hasP = true; }
      }
      const sp = hasS && salesT ? Math.round((ms.sales / salesT) * 100) : null;
      const pp = hasP && profitT ? Math.round((ms.profit / profitT) * 100) : null;
      body = `<div class="hd-big">${ms.hasPL ? yen(ms.sales) : '<span class="muted">—</span>'}</div><div class="hd-sub">今月の売上${ms.hasPL ? '' : '（未記録）'}</div>
        ${line('営業利益', ms.hasPL ? `<span class="${ms.profit < 0 ? 'red' : ms.profit > 0 ? 'green' : ''}">${yen(ms.profit)}</span>` : muted('未記録'))}
        ${sp != null ? `${line('売上目標', `${sp}%`)}${bar(sp)}` : line('目標達成率', muted('目標なし'))}${pp != null ? more(`${line('利益目標', `${pp}%`)}${bar(pp)}`) : ''}`;
    }
    const wkLine = wk ? `${line('今週の作業', hmin(wk.bizMin))}<div class="hd-sub">目標 ${hmin(wk.bizTarget)}</div>` : '';
    tile('hd-biz', '事業', '#biz', body + wkLine, '', !!biz && !biz.businesses.length && !wk?.bizMin);
  }

  // ③ 思考・自己成長（読書・Audible の正本は本棚と learning_logs）
  {
    let body;
    if (!books) body = none('読み込めませんでした');
    else {
      const L = (learns || []).filter((x) => Number(x.minutes) > 0 || Number(x.seconds) > 0);
      const lastUse = (b) => L.filter((x) => x.book_id === b.id).map((x) => x.ended_at || x.started_at || x.date).sort().pop() || null;
      const reading = books.filter((b) => b.status === 'reading').map((b) => ({ b, at: lastUse(b) || b.updated_at || '' })).sort((x, y) => String(y.at).localeCompare(String(x.at)));
      const cur = reading[0];
      const bookMin = sumMinutes(L.filter((x) => x.kind === 'book' && x.source !== 'audible' && x.date.slice(0, 7) === ym));
      const aud = L.filter((x) => x.source === 'audible');
      const audMonth = sumMinutes(aud.filter((x) => x.date.slice(0, 7) === ym));
      const audAll = sumMinutes(aud);
      const audEst = aud.some((x) => x.time_basis === 'elapsed');
      const lastAud = aud.slice().sort((a, b) => String(b.started_at || b.date).localeCompare(String(a.started_at || a.date)))[0];
      const doneMonth = books.filter((b) => b.status === 'done' && String(b.finished_on || '').slice(0, 7) === ym).length;
      const pct = cur && cur.b.progress != null ? Math.round(Number(cur.b.progress) * 100) : null;
      const at = cur?.at ? new Date(cur.at) : null;
      body = `${cur ? `<div class="hd-book"><div class="hd-book-t">${esc(cur.b.title || '（書名なし）')}</div><div class="hd-sub">${cur.b.author ? `${esc(cur.b.author)}・` : ''}${pct != null ? `${pct}%` : ''}${at && !isNaN(at) ? `・${at.getMonth() + 1}/${at.getDate()} ${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}` : ''}</div>${bar(pct)}</div>`
        : `<div class="hd-sub">${books.length ? '読書中の本はありません' : '本棚に本がありません'}</div>`}
        ${more(line('登録書籍', `${books.length}冊`))}
        ${line('今月の読書', bookMin ? hmin(bookMin) : muted('記録なし'))}
        ${more(line('今月の読了', `${doneMonth}冊`))}
        ${line('Audible 今月', audMonth ? `${hmin(audMonth)}${audEst ? ' <span class="badge badge-est">推定含む</span>' : ''}` : muted('記録なし'))}
        ${more(line('Audible 累計', audAll ? hmin(audAll) : muted('記録なし')))}
        ${lastAud && show.detail ? `<div class="hd-sub">直近：${esc(lastAud.title || '')}（${jpDate(lastAud.date)}）</div>` : ''}`;
    }
    tile('hd-mind', '思考・自己成長', '#mind?tab=books', body, more('Audibleの時間はアプリで計測した値（再生データではありません）'), !!books && !books.length && !(learns || []).length);
  }

  // ④ メルカリ（商品情報の正本は事業管理の商品。自動取得はしない）
  {
    let body;
    const m = mercari;
    if (!m) body = none('データなし（メルカリ管理の準備中）');
    else if (!m.count) body = none('メルカリの商品は未登録です');
    else {
      const upd = m.lastUpdated ? `${ago(m.lastUpdated)}${(Date.now() - Date.parse(m.lastUpdated)) > 3 * 86400000 ? ' <span class="badge badge-todo">古いデータ</span>' : ''}` : muted('未更新');
      body = `<div class="hd-big">${m.listed}<small>件</small></div><div class="hd-sub">出品中${m.trading ? `・取引中 ${m.trading}件` : ''}</div>
        ${more(line('売却済み', `${m.sold}件`))}
        ${more(line('在庫', `${m.stock}件`))}
        ${line('今月の売上', m.monthSold ? yen(m.monthSales) : muted('0件'))}
        ${line('今月の純利益', m.monthProfit == null ? muted(m.monthSold ? '原価未入力' : '—') : `<span class="${m.monthProfit < 0 ? 'red' : 'green'}">${yen(m.monthProfit)}</span>`)}${m.monthMissing ? `<div class="hd-sub">原価未入力の${m.monthMissing}件は利益から除外</div>` : ''}
        ${m.recent?.[0] && show.detail ? `<div class="hd-sub">直近の売却：${esc(m.recent[0].name || m.recent[0].mgmt_no || '')}${m.recent[0].sold_on ? `（${jpDate(m.recent[0].sold_on)}）` : ''}</div>` : ''}
        ${line('最終更新', upd)}`;
    }
    tile('hd-mercari', 'メルカリ', '#biz?tab=mercari', body, more('本人が入力した数値です（自動取得はしていません）'), !!m && !m.count);
  }

  // ⑤ お金（資産・収支の正本はお金管理。計画値は実績と分けて表示）
  {
    const cfOn = cf && (!cf.until || t <= cf.until);
    let body;
    if (!money) body = `${none('口座・収支の記録がありません')}${cfOn ? line('残額（計画）', yen(planLeft(cf))) : ''}`;
    else {
      const mm = money.month, a = money.accounts, l = money.loans;
      body = `<div class="hd-big">${a.savingsSet ? (a.savings == null ? '<span class="muted">—</span>' : yen(a.savings)) : a.list.some((x) => x.balance !== null) ? yen(a.total) : '<span class="muted">—</span>'}</div><div class="hd-sub">${a.savingsSet ? '現在の貯金' : '資産の合計'}</div>
        ${a.savingsSet && show.detail ? line('総資産', a.list.some((x) => x.balance !== null) ? yen(a.total) : muted('記録なし')) : ''}
        ${l.list.length && show.detail ? line('借入残高', l.list.some((x) => x.balance !== null) ? yen(l.total) : muted('記録なし')) : ''}
        ${line('今月の収入', mm.count ? yen(mm.income) : muted('未記録'))}
        ${line('今月の支出', mm.count ? yen(mm.spend) : muted('未記録'))}
        ${cfOn ? line('残額（計画）', yen(planLeft(cf))) : ''}`;
    }
    tile('hd-money', 'お金', '#money', body, '', !money && !cfOn);
  }

  // ⑥ 生活・時間（タスク・習慣は時間管理、作業時間は事業作業、学習は learning_logs）
  {
    let body;
    if (!timeD || !mind || !lifeGoals) body = none('読み込めませんでした');
    else {
      const st = dayStatus(t, timeD, mind, lifeGoals);
      const tp = st.tasks ? Math.round((st.tasks.done / st.tasks.total) * 100) : null;
      const ws0 = weekStart(t), we = addDays(ws0, 6);
      const inW = (d) => d >= ws0 && d <= we;
      const L = learns || [];
      const learnMonth = sumMinutes(L.filter((x) => String(x.date).slice(0, 7) === ym));
      const sessions = life?.sessions || [];
      const tl = await safe(() => rows('time_logs')) || [];
      const weekMin = tl.filter((x) => inW(x.date)).reduce((a, x) => a + (Number(x.minutes) || 0), 0)
        + (life?.bizLogs || []).filter((x) => inW(x.date)).reduce((a, x) => a + (Number(x.min) || 0), 0)
        + sessions.filter((x) => inW(x.date)).reduce((a, x) => a + (Number(x.durationMin) || 0), 0)
        + sumMinutes(L.filter((x) => inW(x.date)));
      const todayBiz = life ? bizDone(life, t) : 0;
      body = `<div class="hd-big">${tp != null ? `${tp}<small>%</small>` : '<span class="muted" style="font-size:18px">対象なし</span>'}</div><div class="hd-sub">今日のタスク達成率${st.tasks ? `（${st.tasks.done}/${st.tasks.total}）` : ''}</div>${bar(tp)}
        ${line('習慣', st.habits ? `${st.habits.done}/${st.habits.total}` : muted('対象なし'))}
        ${more(line('今日の作業時間', todayBiz ? hmin(todayBiz) : muted('0分')))}
        ${more(line('今月の学習', learnMonth ? hmin(learnMonth) : muted('記録なし')))}
        ${line('今週の活動時間', weekMin ? hmin(weekMin) : muted('記録なし'))}`;
    }
    tile('hd-life', '生活・時間', '#schedule?tab=report', body, '', !!timeD && !timeD.tasks.length && !timeD.habits.length);
  }

  // 人生の目標（人生設計の長期目標）— 1行ずつ
  if (lifeGoals && show.goals) {
    const ms = lifeGoals.long.filter((x) => x.status === 'active').slice(0, 2).map((x) => ({ title: x.title, sub: x.target_date ? `${jpDateFull(x.target_date)}まで` : '', p: milestoneProgress(x) }));
    const gs = lifeGoals.goals.filter((g) => g.status === 'active').slice(0, Math.max(0, 3 - ms.length)).map((g) => ({ title: g.title, sub: '', p: goalProgress(g) }));
    const items = [...ms, ...gs];
    const goals = card.querySelector('.hd-goals');
    goals.appendChild(h(`<a class="hd-goal-box" href="#life"><div class="hd-head"><b>人生の目標</b><span class="hd-go">›</span></div>
      ${items.length ? items.map((x) => `<div class="hd-goal"><div class="hd-kv"><span>${esc(x.title || '（名前なし）')}${x.sub ? `<small class="muted">・${x.sub}</small>` : ''}</span><b>${x.p.pct != null ? `${x.p.pct}%` : muted('未記録')}</b></div>${bar(x.p.pct)}</div>`).join('') : none('進行中の目標はありません')}</a>`));
  }
  if (blank.length) card.appendChild(h(`<div class="hd-blank small"><span class="muted">まだ記録がない分野</span>${blank.map(([n, href]) => `<a href="${href}">${n} ›</a>`).join('')}</div>`));
  if (!grid.children.length) grid.remove();
  return card.querySelector('.hd-tile, .hd-goal-box, .hd-blank') ? card : null;
}

// メルカリ管理（js/mercari.js）の集計を読む。まだ公開前なら null（＝データなし表示）
async function mercariData() {
  const m = await import('../mercari.js').catch(() => null);
  if (!m || typeof m.homeSummary !== 'function') return null;
  const items = await rows('biz_items');
  const prefs = typeof m.getPrefs === 'function' ? await m.getPrefs() : {};
  return m.homeSummary(items, prefs, today());
}
