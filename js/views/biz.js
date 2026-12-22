// 事業管理（#biz）— 事業ごとの目標・売上・利益・経費、商品・仕入・在庫、タスク、面談記録、学び・振り返り、月間・年間分析
// 記録は REBUILD と同じ表の形で rebuild ストアに保存（js/bizData.js）。事業作業の時間・面談の予定は時間管理が正で、ここでは表示だけ。
import { h, esc, today, addDays, jpDate, toast, modal, confirmDialog } from '../util.js';
import { barChart } from '../charts.js';
import { loadAgenda, agendaBetween, topicOf } from '../agenda.js';
import { rows as rbRows } from '../rebuild.js';
import {
  loadBiz, scope, monthSummary, goalFor, inventory, saveRow, removeRow, costOf, itemProfit, inStock, ensureCategory,
  STATUS_JP, BIZ_STATUS_JP, DEFAULT_EXPENSE_CATS, yen, yenShort, ymAdd, ymJp,
} from '../bizData.js';

const TABS = [['summary', '概要'], ['money', '売上・経費'], ['items', '商品・在庫'], ['mercari', 'メルカリ'], ['goals', '目標'], ['meet', '面談記録'], ['learn', '学び・振り返り'], ['report', '月間・年間分析']];
const CAT_JP = { apparel_resale: '古着物販' }; // REBUILD の内部名 → 表示名
const thisMonth = () => today().slice(0, 7);
const pct = (a, b) => (b > 0 ? Math.max(0, Math.round((a / b) * 100)) : null);
const hm = (m) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`);
const intOrNull = (v) => { const s = String(v ?? '').replace(/[,，\s円¥]/g, ''); if (s === '') return null; const n = Number(s); return Number.isFinite(n) ? Math.round(n) : NaN; };

let state = { b: null };

export async function renderBiz(c, params = {}) {
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : 'summary';
  const d = await loadBiz();
  // 事業の選択（2つ以上ある時だけ表示）。'all' は全事業の合計
  if (params.b) state.b = params.b;
  if (state.b && state.b !== 'all' && !d.businesses.some((b) => b.id === state.b)) state.b = null;
  const bizId = state.b === 'all' ? null : state.b || d.first;
  const cur = d.businesses.find((b) => b.id === bizId) || null;
  c.appendChild(h(`<div class="page-head"><div><h1>事業管理</h1><p>${cur ? `${esc(cur.name)}（${esc(BIZ_STATUS_JP[cur.status] || cur.status)}）` : d.businesses.length ? 'すべての事業の合計' : '事業はまだ登録されていません'}・記録された実績だけで集計します</p></div></div>`));
  if (d.businesses.length > 1) {
    const sel = h(`<div class="chips" style="margin-bottom:10px">${d.businesses.map((b) => `<button class="chip ${b.id === bizId ? 'active' : ''}" data-b="${esc(b.id)}">${esc(b.name)}</button>`).join('')}<button class="chip ${!bizId ? 'active' : ''}" data-b="all">すべて</button></div>`);
    sel.querySelectorAll('[data-b]').forEach((x) => { x.onclick = () => { state.b = x.dataset.b; location.hash = `#biz?tab=${tab}`; }; });
    c.appendChild(sel);
  }
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#biz?tab=${b.dataset.t}`; }; });
  c.appendChild(seg);
  const body = h('<div></div>');
  c.appendChild(body);
  const ctx = { d, bizId, cur, params, rerender: () => { const p = new URLSearchParams(location.hash.split('?')[1] || ''); p.set('tab', tab); const t = `#biz?${p}`; if (location.hash === t) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = t; } };
  if (!d.businesses.length && tab !== 'meet' && tab !== 'learn') { noBusiness(body, ctx); return; }
  if (tab === 'mercari') { const { renderMercari } = await import('./mercari.js'); await renderMercari(body, ctx); return; }
  await ({ summary, money, items, goals, meet, learn, report })[tab](body, ctx);
}

function noBusiness(c, ctx) {
  const card = h(`<div class="card"><h3>まず事業を登録してください</h3>
    <p class="muted">売上・経費・商品・目標は「どの事業のものか」を決めて記録します。REBUILD（BUSINESS OS）を使っていた場合は、設定の「REBUILDのデータを取り込む」で取り込むと、事業と過去の記録がそのまま表示されます。</p>
    <div class="row"><button class="btn btn-primary" data-a="add">＋ 事業を登録</button><a class="btn" href="#settings?to=rebuildImport">取り込み画面を開く</a></div></div>`);
  card.querySelector('[data-a=add]').onclick = async () => { if (await businessForm(ctx.d)) ctx.rerender(); };
  c.appendChild(card);
}

// ============ 概要 ============
async function summary(c, ctx) {
  const { d, bizId } = ctx;
  const s = scope(d, bizId);
  const m = thisMonth();
  const ms = monthSummary(s, m), prev = monthSummary(s, ymAdd(m, -1));
  const goal = bizId ? goalFor(d.goals, bizId, m) : null;
  const inv = inventory(s.items);
  const quick = h(`<div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin-bottom:14px">
    <button class="btn btn-primary" data-a="sale" style="padding:11px 4px">＋売上</button><button class="btn" data-a="exp" style="padding:11px 4px">＋経費</button><button class="btn" data-a="item" style="padding:11px 4px">＋仕入</button><button class="btn" data-a="task" style="padding:11px 4px">＋タスク</button></div>`);
  quick.querySelector('[data-a=sale]').onclick = async () => { if (await saleEntry(ctx)) ctx.rerender(); };
  quick.querySelector('[data-a=exp]').onclick = async () => { if (await txForm(ctx, null, 'expense')) ctx.rerender(); };
  quick.querySelector('[data-a=item]').onclick = async () => { if (await itemForm(ctx)) ctx.rerender(); };
  quick.querySelector('[data-a=task]').onclick = async () => { if (await taskForm(ctx)) ctx.rerender(); };
  c.appendChild(quick);

  const g = h('<div class="grid g4"></div>');
  const salesPct = goal?.sales_target ? pct(ms.sales, goal.sales_target) : null;
  const profitPct = goal?.profit_target > 0 ? pct(ms.profit, goal.profit_target) : null;
  const stat = (label, value, sub, p = null) => `<div class="card stat"><div class="label">${label}</div><div class="value" style="font-size:24px">${value}</div><div class="sub">${sub}</div>${p != null ? `<div class="progress"><div style="width:${Math.min(100, p)}%"></div></div>` : ''}</div>`;
  g.appendChild(h(stat(`今月の売上（${Number(m.slice(5))}月）`, yen(ms.sales), goal?.sales_target ? `目標 ${yen(goal.sales_target)}・達成率 ${salesPct}%` : bizId ? '目標は未設定' : `${ms.soldCount}件販売`, salesPct)));
  g.appendChild(h(stat('今月の利益', `<span style="color:${ms.profit < 0 ? 'var(--danger)' : 'inherit'}">${yen(ms.profit)}</span>`, goal?.profit_target != null ? `目標 ${yen(goal.profit_target)}${profitPct != null ? `・達成率 ${profitPct}%` : ''}` : '目標は未設定', profitPct)));
  g.appendChild(h(stat('先月の実績', yen(prev.sales), `利益 ${yen(prev.profit)}・${prev.soldCount}件販売`)));
  g.appendChild(h(stat('在庫', `${inv.count}<small>点</small>`, `仕入額 ${yen(inv.amount)}（出品中 ${inv.listed}・保管中 ${inv.stock}）`)));
  c.appendChild(g);
  if (ms.costMissing) c.appendChild(h(`<p class="small" style="margin:8px 2px 0;color:var(--warn)">今月売れた商品のうち ${ms.costMissing}点は仕入れ値が未入力です（仕入れ値0円として計算しているため、利益は実際より多く出ています）。</p>`));
  if (ms.initial) c.appendChild(h(`<p class="small muted" style="margin:8px 2px 0">今月の初期費用 ${yen(ms.initial)} は利益の計算から分けています。</p>`));

  const g2 = h('<div class="grid g2 section-gap"></div>');
  // 事業作業の時間（記録は時間管理）
  const wk = weekRange(today());
  const logs = d.bizLogs.filter((l) => l.date >= wk[0] && l.date <= wk[1]);
  const mins = logs.reduce((a, l) => a + (Number(l.min) || 0), 0);
  const monthMin = d.bizLogs.filter((l) => (l.date || '').startsWith(m)).reduce((a, l) => a + (Number(l.min) || 0), 0);
  g2.appendChild(h(`<div class="card"><h2><span>事業作業の時間</span><a class="small" href="#schedule">時間管理で記録 →</a></h2>
    <div class="kv"><span>今週（月〜日）</span><span>${mins ? hm(mins) : '未記録'}</span></div>
    <div class="kv"><span>今月</span><span>${monthMin ? hm(monthMin) : '未記録'}</span></div>
    <p class="small muted" style="margin:8px 0 0">作業時間は時間管理の記録をそのまま表示しています。</p></div>`));
  // タスク
  const open = d.tasks.filter((t) => t.status !== 'done').sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999') || (a.priority || 2) - (b.priority || 2));
  const done = d.tasks.filter((t) => t.status === 'done' && (t.done_on || '') >= addDaysStr(today(), -7));
  const tc = h(`<div class="card"><h2><span>事業のタスク</span><span class="small muted">未完了 ${open.length}件</span></h2><div class="list"></div></div>`);
  const tl = tc.querySelector('.list');
  if (!open.length && !done.length) tl.appendChild(h('<div class="empty">タスクはまだありません</div>'));
  [...open.slice(0, 8), ...done.slice(0, 3)].forEach((t) => {
    const late = t.status !== 'done' && t.due_date && t.due_date < today();
    const li = h(`<div class="li"><button class="btn btn-sm ${t.status === 'done' ? 'btn-primary' : ''}" data-a="tg" aria-label="完了">${t.status === 'done' ? '✓' : '○'}</button>
      <div class="grow"><div class="t" style="${t.status === 'done' ? 'text-decoration:line-through;color:var(--muted)' : ''}">${esc(t.title)}</div><div class="s">${t.due_date ? `期限 ${jpDate(t.due_date)}` : '期限なし'}${late ? ' ・<span style="color:var(--danger)">期限切れ</span>' : ''}${t.priority === 1 ? ' ・重要' : ''}</div></div>
      <button class="btn btn-sm btn-ghost" data-a="ed">編集</button></div>`);
    li.querySelector('[data-a=tg]').onclick = async () => { const isDone = t.status === 'done'; await saveRow('tasks', { ...t, status: isDone ? 'todo' : 'done', done_on: isDone ? null : today() }); ctx.rerender(); };
    li.querySelector('[data-a=ed]').onclick = async () => { if (await taskForm(ctx, t)) ctx.rerender(); };
    tl.appendChild(li);
  });
  g2.appendChild(tc);
  // 最近の面談
  const recent = d.meetings.filter((x) => x.date <= today()).sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start)).slice(0, 3);
  const noteOf = (mt) => d.notes.find((n) => n.meeting_id === mt.id);
  g2.appendChild(h(`<div class="card"><h2><span>最近の面談</span><a class="small" href="#biz?tab=meet">面談記録 →</a></h2>
    ${recent.length ? recent.map((mt) => `<div class="kv"><span>${jpDate(mt.date)} ${esc(mt.with)}</span><span>${noteOf(mt) ? '記録あり' : '<span class="muted">内容が未記録</span>'}</span></div>`).join('') : '<div class="empty">面談の予定・記録はまだありません</div>'}</div>`));
  // 未実装の項目
  g2.appendChild(h(`<div class="card todo-box"><h3>外注化・業務管理 <span class="badge badge-todo">未実装</span></h3><p class="muted small" style="margin:0">何を管理したいか（外注先・依頼内容・費用・マニュアル化した業務など）を決めてから作ります。</p></div>`));
  c.appendChild(g2);
  { const slot = h('<div class="section-gap"></div>'); c.appendChild(slot);
    import('./calSync.js').then(async (m) => { const overlapDates = new Set(((await (await import('../db.js')).getSetting('bizLogs', [])) || []).map((x) => x.date)); const card = await m.calRefCard({ cats: ['biz', 'meet'], kind: 'month', title: '今月のカレンダー記録（事業作業・面談）', overlapDates }); if (card) slot.appendChild(card); else slot.remove(); }).catch(() => slot.remove()); }

  if (ctx.cur) {
    const bc = h(`<div class="card section-gap"><h2><span>事業の情報</span><span class="row" style="gap:6px"><button class="btn btn-sm" data-a="ed">編集</button><button class="btn btn-sm" data-a="add">＋ 事業を追加</button></span></h2>
      <div class="kv"><span>事業名</span><span>${esc(ctx.cur.name)}</span></div><div class="kv"><span>種類</span><span>${esc(CAT_JP[ctx.cur.category] || ctx.cur.category || '—')}</span></div>
      <div class="kv"><span>状態</span><span>${esc(BIZ_STATUS_JP[ctx.cur.status] || ctx.cur.status)}</span></div><div class="kv"><span>開始日</span><span>${ctx.cur.started_on ? jpDate(ctx.cur.started_on) : '未設定'}</span></div></div>`);
    bc.querySelector('[data-a=ed]').onclick = async () => { if (await businessForm(d, ctx.cur)) ctx.rerender(); };
    bc.querySelector('[data-a=add]').onclick = async () => { if (await businessForm(d)) ctx.rerender(); };
    c.appendChild(bc);
  }
}

const addDaysStr = (s, n) => { const [y, m, dd] = s.split('-').map(Number); const x = new Date(y, m - 1, dd + n); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`; };
function weekRange(s) { const [y, m, dd] = s.split('-').map(Number); const dow = (new Date(y, m - 1, dd).getDay() + 6) % 7; const st = addDaysStr(s, -dow); return [st, addDaysStr(st, 6)]; }

// ============ 売上・経費（月ごと） ============
async function money(c, ctx) {
  const { d, bizId, params } = ctx;
  const m = /^\d{4}-\d{2}$/.test(params.m || '') ? params.m : thisMonth();
  const s = scope(d, bizId);
  const ms = monthSummary(s, m);
  const nav = h(`<div class="row" style="margin-bottom:14px;gap:8px;align-items:center;flex-wrap:wrap;row-gap:8px"><button class="btn btn-sm" data-k="-1" aria-label="前の月">←</button><b style="font-size:17px;white-space:nowrap">${ymJp(m)}</b><button class="btn btn-sm" data-k="1" aria-label="次の月">→</button>
    <span style="flex:1"></span><button class="btn btn-sm btn-primary" data-a="sale">＋売上</button><button class="btn btn-sm" data-a="exp">＋経費</button></div>`);
  nav.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { location.hash = `#biz?tab=money&m=${ymAdd(m, Number(b.dataset.k))}`; }; });
  nav.querySelector('[data-a=sale]').onclick = async () => { if (await saleEntry(ctx)) ctx.rerender(); };
  nav.querySelector('[data-a=exp]').onclick = async () => { if (await txForm(ctx, null, 'expense')) ctx.rerender(); };
  c.appendChild(nav);
  const g = h('<div class="grid g2"></div>');
  g.appendChild(h(`<div class="card"><h2><span>${ymJp(m)}の収支</span><span class="badge badge-real">実績</span></h2>
    <div class="kv"><span>売上（商品 ${ms.soldCount}件）</span><span>${yen(ms.itemSales)}</span></div>
    <div class="kv"><span>売上（商品以外）</span><span>${yen(ms.unlinked)}</span></div>
    <div class="kv"><span>販売の手数料・送料</span><span>${yen(-ms.itemFees)}</span></div>
    <div class="kv"><span>売れた商品の仕入原価</span><span>${yen(-ms.itemCost)}</span></div>
    <div class="kv"><span>経費</span><span>${yen(-ms.expense)}</span></div>
    <div class="kv" style="font-size:16px"><span><b>利益</b></span><span style="color:${ms.profit < 0 ? 'var(--danger)' : 'var(--green)'}">${yen(ms.profit)}</span></div>
    ${ms.initial ? `<div class="kv"><span>初期費用（利益とは別）</span><span>${yen(ms.initial)}</span></div>` : ''}
    <div class="kv"><span>この月の仕入</span><span>${ms.purchaseCount}点・${yen(ms.purchaseAmount)}</span></div>
    <p class="small muted" style="margin:8px 0 0">仕入れた月ではなく、売れた月に仕入原価を引いて利益を出します（REBUILDと同じ計算）。</p></div>`));
  // 経費の分類別
  const exp = s.txs.filter((t) => t.type === 'expense' && (t.date || '').startsWith(m));
  const byCat = {};
  exp.forEach((t) => { const k = d.catName[t.category_id] || '未分類'; byCat[k] = (byCat[k] || 0) + Number(t.amount || 0); });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  g.appendChild(h(`<div class="card"><h2><span>経費の内訳</span><span class="small muted">${exp.length}件</span></h2>${cats.length ? cats.map(([k, v]) => `<div class="kv"><span>${esc(k)}</span><span>${yen(v)}</span></div>`).join('') : '<div class="empty">この月の経費は未記録です</div>'}</div>`));
  c.appendChild(g);

  // 明細（販売した商品＋売上・経費）
  const rows = [
    ...s.items.filter((i) => i.status === 'sold' && (i.sold_on || '').startsWith(m)).map((i) => ({ kind: 'sold', date: i.sold_on, r: i })),
    ...s.txs.filter((t) => (t.date || '').startsWith(m)).map((t) => ({ kind: t.type, date: t.date, r: t })),
  ].sort((a, b) => b.date.localeCompare(a.date) || String(b.r.created_at).localeCompare(String(a.r.created_at)));
  const card = h(`<div class="card section-gap"><h2><span>明細</span><span class="small muted">${rows.length}件</span></h2><div class="list"></div></div>`);
  const list = card.querySelector('.list');
  if (!rows.length) list.appendChild(h('<div class="empty">この月の売上・経費はまだありません</div>'));
  rows.forEach(({ kind, date, r }) => {
    let title, sub, val, color;
    if (kind === 'sold') { title = r.name; sub = `販売${r.channel ? `（${esc(r.channel)}）` : ''}・利益 ${yen(itemProfit(r))}`; val = yen(r.sale_price); color = 'var(--green)'; }
    else if (kind === 'sales_unlinked') { title = r.memo || d.catName[r.category_id] || '売上'; sub = `売上（商品以外）・${esc(d.catName[r.category_id] || '')}`; val = yen(r.amount); color = 'var(--green)'; }
    else { title = r.memo || d.catName[r.category_id] || '経費'; sub = `経費・${esc(d.catName[r.category_id] || '未分類')}${Number(r.is_initial) ? '・初期費用' : ''}${r.payment_method ? `・${esc(r.payment_method)}` : ''}`; val = `${yen(-r.amount)}`; color = 'inherit'; }
    const li = h(`<div class="li"><div class="grow"><div class="t">${esc(title)}</div><div class="s">${jpDate(date)}・${sub}${r.source && r.source !== 'manual' ? ' ・REBUILDから' : ''}</div></div><span class="v" style="color:${color}">${val}</span><button class="btn btn-sm btn-ghost">編集</button></div>`);
    li.querySelector('button').onclick = async () => { const ok = kind === 'sold' ? await sellForm(ctx, r) : await txForm(ctx, r); if (ok) ctx.rerender(); };
    list.appendChild(li);
  });
  c.appendChild(card);

  // 事業資金の移動（REBUILDの記録。表示のみ。口座の管理はお金・資産管理）
  const tf = d.transfers.filter((t) => (t.date || '').startsWith(m) && (!bizId || t.from_business_id === bizId || t.to_business_id === bizId));
  if (tf.length) c.appendChild(h(`<div class="card section-gap"><h2><span>事業資金の移動</span><span class="small muted">表示のみ</span></h2>${tf.map((t) => `<div class="kv"><span>${jpDate(t.date)} ${t.from_kind === 'personal' ? '個人→事業' : t.to_kind === 'personal' ? '事業→個人' : '事業→事業'}${t.memo ? `・${esc(t.memo)}` : ''}</span><span>${yen(t.amount)}</span></div>`).join('')}</div>`));
}

// 売上の入力：在庫の商品が売れた／商品以外の売上
async function saleEntry(ctx) {
  const s = scope(ctx.d, ctx.bizId);
  const stock = s.items.filter(inStock).sort((a, b) => (a.status === 'listed' ? 0 : 1) - (b.status === 'listed' ? 0 : 1) || b.purchased_on.localeCompare(a.purchased_on));
  if (!stock.length) return txForm(ctx, null, 'sales_unlinked');
  const body = h(`<div><p class="muted small" style="margin-top:0">売れた商品を選んでください。在庫に無い売上は「商品以外の売上」で記録します。</p>
    <div class="field"><input class="inp" placeholder="商品名・ブランドで検索" data-q></div>
    <div class="list" style="max-height:46vh;overflow:auto">${stock.map((i) => `<button type="button" class="li" data-id="${esc(i.id)}" style="background:none;border:0;border-bottom:1px solid rgba(120,189,232,0.15);text-align:left;width:100%;color:inherit;cursor:pointer"><div class="grow"><div class="t">${esc(i.name)}</div><div class="s">${esc(STATUS_JP[i.status])}・仕入 ${yen(costOf(i))}${i.brand ? `・${esc(i.brand)}` : ''}</div></div><span class="v">${i.planned_price != null ? yen(i.planned_price) : ''}</span></button>`).join('')}</div></div>`);
  let picked = null;
  body.querySelector('[data-q]').oninput = (e) => { const q = e.target.value.trim().toLowerCase(); body.querySelectorAll('[data-id]').forEach((b) => { b.style.display = !q || b.textContent.toLowerCase().includes(q) ? '' : 'none'; }); };
  const r = await new Promise((resolve) => {
    body.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => { picked = stock.find((i) => i.id === b.dataset.id); document.querySelector('.modal-wrap.show .modal-actions .btn')?.click(); resolve('item'); }; });
    modal({ title: '売上を記録', body, actions: [{ label: 'キャンセル', value: null }, { label: '商品以外の売上', value: 'other' }] }).then((v) => resolve(picked ? 'item' : v));
  });
  if (r === 'item' && picked) return sellForm(ctx, picked);
  if (r === 'other') return txForm(ctx, null, 'sales_unlinked');
  return false;
}

// 経費・商品以外の売上（biz_tx）
async function txForm(ctx, t = null, type = t?.type || 'expense') {
  const d = ctx.d;
  const kind = type === 'expense' ? 'biz_expense' : 'biz_sales';
  const names = [...new Set([...(type === 'expense' ? DEFAULT_EXPENSE_CATS : []), ...d.cats.filter((x) => x.kind === kind).sort((a, b) => (a.sort || 0) - (b.sort || 0)).map((x) => x.name)])];
  const curName = t ? d.catName[t.category_id] : null;
  const bizSel = bizSelect(ctx, t?.business_id);
  const body = h(`<div>
    ${bizSel}
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>日付</label><input type="date" name="date" value="${t?.date || today()}"></div>
    <div class="field" style="flex:1 1 0"><label>金額（円）</label><input type="text" inputmode="numeric" name="amount" value="${t?.amount ?? ''}" placeholder="例 1200"></div></div>
    <div class="field"><label>分類</label>${names.length ? `<div class="chips" style="margin-bottom:6px">${names.map((n) => `<button type="button" class="chip ${n === curName ? 'active' : ''}" data-c="${esc(n)}">${esc(n)}</button>`).join('')}</div>` : ''}<input name="cat" value="${esc(curName || '')}" placeholder="${type === 'expense' ? '例 送料' : '例 相談料'}"></div>
    <div class="field"><label>内容（任意）</label><input name="memo" value="${esc(t?.memo || '')}" placeholder="例 梱包用の袋"></div>
    ${type === 'expense' ? `<div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>支払方法（任意）</label><input name="pay" value="${esc(t?.payment_method || '')}" placeholder="例 現金"></div>
    <label class="field" style="flex:1 1 0;flex-direction:row;align-items:center;gap:8px;margin-top:18px"><input type="checkbox" name="initial" ${Number(t?.is_initial) ? 'checked' : ''} style="width:auto"> 初期費用（毎月の利益とは別に集計）</label></div>` : ''}</div>`);
  body.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { body.querySelector('[name=cat]').value = b.dataset.c; body.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('active', x === b)); }; });
  const actions = [{ label: 'キャンセル', value: false }];
  if (t) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('記録を削除', `${jpDate(t.date)} ${yen(t.amount)} の記録を削除します。`))) return false; await removeRow('biz_tx', t); toast('削除しました'); } });
  actions.push({ label: t ? '保存' : '記録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`)?.value.trim() ?? '';
    const amount = intOrNull(v('amount')), cat = v('cat');
    if (!v('date') || !(amount > 0) || amount > 100000000) { toast('日付と金額（1円以上）を入力してください', 'err'); return false; }
    if (!cat) { toast('分類を選ぶか入力してください', 'err'); return false; }
    const business_id = w.querySelector('[name=biz]')?.value || ctx.bizId || ctx.d.first;
    const category_id = await ensureCategory(d, kind, cat.slice(0, 30));
    await saveRow('biz_tx', { ...(t || {}), date: v('date'), type, amount, category_id, memo: v('memo') || null, business_id, item_id: t?.item_id ?? null,
      payment_method: type === 'expense' ? v('pay') || null : null, is_initial: type === 'expense' && w.querySelector('[name=initial]')?.checked ? 1 : 0, source: t?.source || 'manual', deleted_at: null });
    toast(t ? '保存しました' : type === 'expense' ? '経費を記録しました' : '売上を記録しました');
  } });
  return modal({ title: `${t ? '編集：' : ''}${type === 'expense' ? '経費' : '売上（商品以外）'}`, body, actions, draftKey: t ? null : `biz-${type}` });
}

function bizSelect(ctx, selected) {
  const list = ctx.d.businesses;
  if (list.length < 2) return '';
  const sel = selected || ctx.bizId || ctx.d.first;
  return `<div class="field"><label>事業</label><select name="biz">${list.map((b) => `<option value="${esc(b.id)}" ${b.id === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>`;
}

// ============ 商品・在庫 ============
async function items(c, ctx) {
  const { d, bizId, params } = ctx;
  const s = scope(d, bizId);
  const f = ['stock', 'listed', 'sold', 'discarded', 'inv'].includes(params.f) ? params.f : 'inv';
  const inv = inventory(s.items);
  const top = h(`<div class="row" style="margin-bottom:14px;gap:8px"><button class="btn btn-primary">＋ 仕入れを登録</button></div>`);
  top.querySelector('button').onclick = async () => { if (await itemForm(ctx)) ctx.rerender(); };
  c.appendChild(top);
  const g = h('<div class="grid g4"></div>');
  [['在庫', `${inv.count}<small>点</small>`, `仕入額 ${yen(inv.amount)}`], ['出品中', `${inv.listed}<small>点</small>`, '販売待ち'], ['保管中', `${inv.stock}<small>点</small>`, '未出品'],
    ['販売予定額の合計', yen(inv.planned), inv.unplanned ? `${inv.unplanned}点は予定額が未設定` : '在庫すべて設定済み']]
    .forEach(([l, v, sub]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:24px">${v}</div><div class="sub">${sub}</div></div>`)));
  c.appendChild(g);
  const F = [['inv', '在庫'], ['listed', '出品中'], ['stock', '保管中'], ['sold', '販売済み'], ['discarded', '廃棄']];
  const fs = h(`<div class="chips section-gap" style="margin-bottom:10px">${F.map(([k, l]) => `<button class="chip ${k === f ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>`);
  fs.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => { location.hash = `#biz?tab=items&f=${b.dataset.f}`; }; });
  c.appendChild(fs);
  const list = s.items.filter((i) => (f === 'inv' ? inStock(i) : i.status === f))
    .sort((a, b) => (f === 'sold' ? (b.sold_on || '').localeCompare(a.sold_on || '') : b.purchased_on.localeCompare(a.purchased_on)));
  const card = h(`<div class="card"><h2><span>${esc(F.find((x) => x[0] === f)[1])}</span><span class="small muted">${list.length}点</span></h2><div class="list"></div></div>`);
  const ul = card.querySelector('.list');
  if (!list.length) ul.appendChild(h('<div class="empty">該当する商品はありません</div>'));
  const t0 = today();
  list.slice(0, 200).forEach((i) => {
    const days = inStock(i) ? Math.max(0, Math.round((new Date(t0) - new Date(i.purchased_on)) / 86400000)) : null;
    const sub = i.status === 'sold' ? `${jpDate(i.sold_on)} 販売・利益 ${yen(itemProfit(i))}` : `${jpDate(i.purchased_on)} 仕入・${yen(costOf(i))}${days != null ? `・${days}日経過` : ''}`;
    const li = h(`<div class="li"><div class="grow"><div class="t">${esc(i.name)}</div><div class="s">${esc([i.brand, d.catName[i.category_id], i.size].filter(Boolean).join('・'))}${i.brand || i.category_id || i.size ? '・' : ''}${sub}</div></div>
      <span class="v">${i.status === 'sold' ? yen(i.sale_price) : i.planned_price != null ? `<span class="muted small">予定</span> ${yen(i.planned_price)}` : ''}</span><button class="btn btn-sm" data-a="ed">編集</button><button class="btn btn-sm btn-ghost" data-a="op">操作</button></div>`);
    li.querySelector('[data-a=op]').onclick = async () => { if (await itemActions(ctx, i)) ctx.rerender(); };
    li.querySelector('[data-a=ed]').onclick = async () => { if (await itemForm(ctx, i)) ctx.rerender(); };
    ul.appendChild(li);
  });
  if (list.length > 200) ul.appendChild(h(`<p class="small muted">新しい順に200点まで表示しています（全${list.length}点）</p>`));
  c.appendChild(card);
  const rc = h(`<div class="card section-gap"><h2><span>仕入れ記録の初期化</span></h2><p class="small muted" style="margin:0 0 8px">お試しで入れた仕入れなどを消して、0からやり直すときに使います。消した記録は「削除済み」の印が付くだけなので、ここから元に戻せます。</p>
    <div class="row" style="gap:8px"><button class="btn btn-sm btn-danger" data-a="reset">初期化する</button><button class="btn btn-sm" data-a="undo">初期化を元に戻す</button></div></div>`);
  rc.querySelector('[data-a=reset]').onclick = async () => { if (await resetPurchases(ctx)) ctx.rerender(); };
  rc.querySelector('[data-a=undo]').onclick = async () => { if (await undoReset(ctx)) ctx.rerender(); };
  c.appendChild(rc);
}

// 仕入れ記録の初期化。scope: items=商品・仕入れの記録ごと / price=仕入れ値だけ空に / all=記録＋経費の仕入関連費用
// 元に戻せるように、どの初期化で変えたか（reset_batch）と変える前の値（reset_prev）を行に残す
async function resetPurchases(ctx) {
  const { d, bizId } = ctx;
  const s = scope(d, bizId);
  const live = s.items;
  const purCat = d.cats.find((x) => x.kind === 'biz_expense' && x.name === '仕入関連費用')?.id;
  const purTx = purCat ? s.txs.filter((t) => t.type === 'expense' && t.category_id === purCat) : [];
  const body = h(`<div><p class="small" style="margin-top:0">対象：${ctx.cur ? esc(ctx.cur.name) : 'すべての事業'}の商品 ${live.length}点${purTx.length ? `・仕入関連費用の経費 ${purTx.length}件` : ''}</p>
    <label class="field" style="flex-direction:row;gap:8px;align-items:flex-start"><input type="radio" name="sc" value="items" checked style="width:auto"> 仕入れた商品の記録ごと消す（在庫・仕入額・販売の利益も0から）</label>
    <label class="field" style="flex-direction:row;gap:8px;align-items:flex-start"><input type="radio" name="sc" value="price" style="width:auto"> 仕入れ値（仕入値・仕入の送料・その他）だけ空にする（商品は残る）</label>
    <label class="field" style="flex-direction:row;gap:8px;align-items:flex-start"><input type="radio" name="sc" value="all" style="width:auto"> 商品の記録に加えて、経費の「仕入関連費用」も消す</label>
    <p class="small muted">念のため、先にバックアップを書き出してください（設定の「バックアップ」と同じファイルです）。</p>
    <button type="button" class="btn btn-sm" data-a="bk">バックアップを書き出す</button></div>`);
  body.querySelector('[data-a=bk]').onclick = async () => {
    const [{ exportAll }, { download }] = await Promise.all([import('../db.js'), import('../util.js')]);
    download(`jiko-toushi-backup-${today()}.json`, JSON.stringify(await exportAll(), null, 1)); toast('バックアップを書き出しました');
  };
  let sc = null;
  const ok = await modal({ title: '仕入れ記録の初期化', body, actions: [{ label: 'キャンセル', value: false }, { label: '初期化する', cls: 'btn-danger', value: true, onClick: (w) => { sc = w.querySelector('[name=sc]:checked').value; return true; } }] });
  if (!ok || !sc) return false;
  if (!(await confirmDialog('最終確認', sc === 'price' ? `${live.length}点の仕入れ値を空にします。` : `${live.length}点の商品${sc === 'all' ? `と仕入関連費用 ${purTx.length}件` : ''}を削除済みにします。`, '初期化する'))) return false;
  const batch = `reset-${Date.now()}`, at = nowIsoLocal();
  for (const i of live) {
    if (sc === 'price') await saveRow('biz_items', { ...i, reset_batch: batch, reset_prev: { purchase_price: i.purchase_price ?? null, purchase_shipping: i.purchase_shipping ?? null, purchase_other: i.purchase_other ?? null }, purchase_price: null, purchase_shipping: 0, purchase_other: 0 });
    else await saveRow('biz_items', { ...i, reset_batch: batch, deleted_at: at });
  }
  if (sc === 'all') for (const t of purTx) await saveRow('biz_tx', { ...t, reset_batch: batch, deleted_at: at });
  localStorage.setItem('jikotoshi.lastPurchaseReset', batch);
  toast('初期化しました（「初期化を元に戻す」で戻せます）');
  return true;
}
async function undoReset() {
  const batch = localStorage.getItem('jikotoshi.lastPurchaseReset');
  if (!batch) { toast('元に戻せる初期化はありません', 'err'); return false; }
  const [items, txs] = await Promise.all([rbRows('biz_items', { includeDeleted: true }), rbRows('biz_tx', { includeDeleted: true })]);
  const hit = [...items.map((r) => ['biz_items', r]), ...txs.map((r) => ['biz_tx', r])].filter(([, r]) => r.reset_batch === batch);
  if (!hit.length) { toast('元に戻せる初期化はありません', 'err'); return false; }
  if (!(await confirmDialog('初期化を元に戻す', `${hit.length}件を初期化の前の状態に戻します。`, '元に戻す'))) return false;
  for (const [t, r] of hit) {
    const { reset_batch, reset_prev, ...rest } = r;
    await saveRow(t, reset_prev ? { ...rest, ...reset_prev } : { ...rest, deleted_at: null });
  }
  localStorage.removeItem('jikotoshi.lastPurchaseReset');
  toast('元に戻しました');
  return true;
}
const nowIsoLocal = () => new Date().toISOString();

async function itemActions(ctx, i) {
  const acts = [];
  if (inStock(i)) acts.push(['sell', '売れた（販売を記録）', 'btn-primary']);
  if (i.status === 'stock') acts.push(['list', '出品した']);
  if (i.status === 'listed') acts.push(['unlist', '保管中に戻す']);
  if (i.status === 'sold') acts.push(['sold', '販売内容を直す']);
  acts.push(['edit', '商品・仕入れの内容を直す']);
  if (inStock(i)) acts.push(['discard', '廃棄にする']);
  if (i.status === 'discarded') acts.push(['restock', '保管中に戻す']);
  if (i.status !== 'sold') acts.push(['del', '削除', 'btn-danger']);
  const body = h(`<div><p class="muted small" style="margin-top:0">${esc(STATUS_JP[i.status])}・仕入 ${jpDate(i.purchased_on)} ${yen(costOf(i))}</p><div style="display:flex;flex-direction:column;gap:8px">${acts.map(([k, l, cls]) => `<button class="btn ${cls || ''}" data-k="${k}">${l}</button>`).join('')}</div></div>`);
  let chosen = null;
  const p = modal({ title: i.name, body, actions: [{ label: '閉じる', value: null }] });
  body.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { chosen = b.dataset.k; body.closest('.modal-wrap').querySelector('.modal-actions .btn').click(); }; });
  await p;
  if (!chosen) return false;
  if (chosen === 'sell' || chosen === 'sold') return sellForm(ctx, i);
  if (chosen === 'edit') return itemForm(ctx, i);
  if (chosen === 'list') { await saveRow('biz_items', { ...i, status: 'listed', listed_on: today() >= i.purchased_on ? today() : i.purchased_on }); toast('出品中にしました'); return true; }
  if (chosen === 'unlist' || chosen === 'restock') { await saveRow('biz_items', { ...i, status: 'stock', listed_on: null }); toast('保管中にしました'); return true; }
  if (chosen === 'discard') { if (!(await confirmDialog('廃棄にする', `${i.name} を廃棄にします（在庫から外れます。あとで保管中に戻せます）。`, '廃棄にする'))) return false; await saveRow('biz_items', { ...i, status: 'discarded' }); toast('廃棄にしました'); return true; }
  if (chosen === 'del') { if (!(await confirmDialog('商品を削除', `${i.name} を削除します。`))) return false; await removeRow('biz_items', i); toast('削除しました'); return true; }
  return false;
}

async function itemForm(ctx, i = null) {
  const d = ctx.d;
  const icats = d.cats.filter((x) => x.kind === 'biz_item').map((x) => x.name);
  const v0 = (k, def = '') => esc(i?.[k] ?? def);
  const body = h(`<div>
    ${bizSelect(ctx, i?.business_id)}
    <div class="field"><label>商品名</label><input name="name" value="${v0('name')}" placeholder="例 ナイキ スウェット"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>ブランド（任意）</label><input name="brand" value="${v0('brand')}"></div>
    <div class="field" style="flex:1 1 0"><label>種類（任意）</label><input name="cat" list="bizItemCats" value="${esc(i ? d.catName[i.category_id] || '' : '')}" placeholder="例 トップス"><datalist id="bizItemCats">${icats.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>サイズ（任意）</label><input name="size" value="${v0('size')}"></div><div class="field" style="flex:1 1 0"><label>状態（任意）</label><input name="condition" value="${v0('condition')}" placeholder="例 美品"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>仕入日</label><input type="date" name="purchased_on" value="${v0('purchased_on', today())}"></div><div class="field" style="flex:1 1 0"><label>仕入先（任意）</label><input name="purchase_source" value="${v0('purchase_source')}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>仕入値（円）</label><input inputmode="numeric" name="purchase_price" value="${v0('purchase_price')}"></div><div class="field" style="flex:1 1 0"><label>仕入の送料</label><input inputmode="numeric" name="purchase_shipping" value="${v0('purchase_shipping', '0')}"></div><div class="field" style="flex:1 1 0"><label>その他</label><input inputmode="numeric" name="purchase_other" value="${v0('purchase_other', '0')}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>販売予定額（任意）</label><input inputmode="numeric" name="planned_price" value="${v0('planned_price')}"></div>
    ${i ? '' : `<div class="field" style="flex:1 1 0"><label>個数</label><input inputmode="numeric" name="qty" value="1"></div>`}</div>
    ${i ? '' : `<label class="field" style="flex-direction:row;align-items:center;gap:8px"><input type="checkbox" name="listed" style="width:auto"> すぐ出品した</label>`}
    <div class="field"><label>メモ（任意）</label><input name="memo" value="${v0('memo')}"></div>
    ${i ? '' : '<p class="small muted" style="margin:0">同じ物を複数仕入れた時は個数を入れると1点ずつ登録します（REBUILDと同じ）。</p>'}</div>`);
  return modal({ title: i ? '商品・仕入れを編集' : '仕入れを登録', body, draftKey: i ? null : 'biz-item', actions: [{ label: 'キャンセル', value: false }, { label: i ? '保存' : '登録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`)?.value.trim() ?? '';
    const price = intOrNull(v('purchase_price')), ship = intOrNull(v('purchase_shipping')) ?? 0, other = intOrNull(v('purchase_other')) ?? 0, planned = intOrNull(v('planned_price'));
    if (!v('name')) { toast('商品名を入力してください', 'err'); return false; }
    if (!v('purchased_on') || price == null || !(price >= 0) || !(ship >= 0) || !(other >= 0) || Number.isNaN(planned) || (planned != null && planned < 0)) { toast('仕入日と金額（0円以上の数字）を確認してください', 'err'); return false; }
    if (i?.sold_on && v('purchased_on') > i.sold_on) { toast('仕入日は販売日より前にしてください', 'err'); return false; }
    const qty = i ? 1 : Math.max(1, Math.min(50, Number(v('qty')) || 1));
    const category_id = v('cat') ? await ensureCategory(d, 'biz_item', v('cat').slice(0, 30)) : null;
    const business_id = w.querySelector('[name=biz]')?.value || i?.business_id || ctx.bizId || d.first;
    const listed = !i && w.querySelector('[name=listed]')?.checked;
    const base = { name: v('name').slice(0, 100), brand: v('brand') || null, category_id, size: v('size') || null, condition: v('condition') || null, purchased_on: v('purchased_on'), purchase_source: v('purchase_source') || null,
      purchase_price: price, purchase_shipping: ship, purchase_other: other, planned_price: planned, memo: v('memo') || null, business_id };
    if (i) await saveRow('biz_items', { ...i, ...base });
    else for (let k = 0; k < qty; k++) await saveRow('biz_items', { ...base, status: listed ? 'listed' : 'stock', listed_on: listed ? base.purchased_on : null, sold_on: null, sale_price: null, sales_fee: null, shipping_fee: null, channel: null, source: 'manual', deleted_at: null });
    toast(i ? '保存しました' : `${qty}点を登録しました`);
  } }] });
}

async function sellForm(ctx, i) {
  const was = i.status === 'sold';
  const body = h(`<div><p class="muted small" style="margin-top:0">${esc(i.name)}・仕入原価 ${yen(costOf(i))}</p>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>販売日</label><input type="date" name="sold_on" value="${i.sold_on || today()}"></div><div class="field" style="flex:1 1 0"><label>販売先（任意）</label><input name="channel" value="${esc(i.channel || '')}" placeholder="例 メルカリ"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>販売価格（円）</label><input inputmode="numeric" name="sale_price" value="${i.sale_price ?? i.planned_price ?? ''}"></div><div class="field" style="flex:1 1 0"><label>販売手数料</label><input inputmode="numeric" name="sales_fee" value="${i.sales_fee ?? ''}"></div><div class="field" style="flex:1 1 0"><label>送料</label><input inputmode="numeric" name="shipping_fee" value="${i.shipping_fee ?? ''}"></div></div>
    <div class="kv"><span>この販売の利益</span><span data-p>—</span></div></div>`);
  const calc = () => { const g = (n) => intOrNull(body.querySelector(`[name=${n}]`).value) || 0; body.querySelector('[data-p]').textContent = yen(g('sale_price') - g('sales_fee') - g('shipping_fee') - Number(i.sale_other || 0) - costOf(i)); };
  body.querySelectorAll('input').forEach((x) => { x.oninput = calc; }); calc();
  const actions = [{ label: 'キャンセル', value: false }];
  if (was) actions.push({ label: '販売を取り消す', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('販売を取り消す', `${i.name} を出品中に戻します（売上から外れます）。`, '取り消す'))) return false; await saveRow('biz_items', { ...i, status: 'listed', sold_on: null, sale_price: null, sales_fee: null, shipping_fee: null, listed_on: i.listed_on || i.purchased_on }); toast('出品中に戻しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value.trim();
    const sp = intOrNull(v('sale_price')), fee = intOrNull(v('sales_fee')) ?? 0, sh = intOrNull(v('shipping_fee')) ?? 0;
    if (!v('sold_on') || sp == null || !(sp >= 0) || !(fee >= 0) || !(sh >= 0)) { toast('販売日と金額（0円以上の数字）を入力してください', 'err'); return false; }
    if (v('sold_on') < i.purchased_on) { toast('販売日は仕入日以降にしてください', 'err'); return false; }
    await saveRow('biz_items', { ...i, status: 'sold', sold_on: v('sold_on'), sale_price: sp, sales_fee: fee, shipping_fee: sh, channel: v('channel') || null, listed_on: i.listed_on && i.listed_on <= v('sold_on') ? i.listed_on : null });
    toast(was ? '保存しました' : '販売を記録しました');
  } });
  return modal({ title: was ? '販売内容を編集' : '販売を記録', body, actions });
}

// ============ 目標 ============
async function goals(c, ctx) {
  const { d, bizId } = ctx;
  if (!bizId) { c.appendChild(h('<div class="card"><p class="muted" style="margin:0">目標は事業ごとに設定します。上で事業を選んでください。</p></div>')); return; }
  const s = scope(d, bizId);
  const m = thisMonth();
  const top = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 月の目標を設定</button></div>`);
  top.querySelector('button').onclick = async () => { if (await goalForm(ctx)) ctx.rerender(); };
  c.appendChild(top);
  const card = h(`<div class="card"><h2><span>月ごとの目標と実績</span><span class="small muted">直近12か月</span></h2><div class="list"></div><p class="small muted" style="margin:8px 0 0">目標を入れていない月は、それより前で一番新しい月の目標を使います（REBUILDと同じ）。</p></div>`);
  const ul = card.querySelector('.list');
  for (let k = 0; k < 12; k++) {
    const ym = ymAdd(m, -k);
    const g = goalFor(d.goals, bizId, ym), ms = monthSummary(s, ym);
    const own = g && g.month === `${ym}-01`;
    const sp = g?.sales_target ? pct(ms.sales, g.sales_target) : null, pp = g?.profit_target > 0 ? pct(ms.profit, g.profit_target) : null;
    const li = h(`<div class="li"><div class="grow"><div class="t">${ymJp(ym)}${k === 0 ? ' <span class="badge badge-init">今月</span>' : ''}</div>
      <div class="s">売上 ${yen(ms.sales)}${g?.sales_target ? ` / 目標 ${yen(g.sales_target)}（${sp}%）` : ''}・利益 ${yen(ms.profit)}${g?.profit_target != null ? ` / 目標 ${yen(g.profit_target)}${pp != null ? `（${pp}%）` : ''}` : ''}${g && !own ? '・前の月の目標を使用' : ''}${!g ? '・目標なし' : ''}</div></div>
      <button class="btn btn-sm btn-ghost">${own ? '編集' : '設定'}</button></div>`);
    li.querySelector('button').onclick = async () => { if (await goalForm(ctx, own ? g : null, ym)) ctx.rerender(); };
    ul.appendChild(li);
  }
  c.appendChild(card);
}

async function goalForm(ctx, g = null, ym = thisMonth()) {
  const body = h(`<div><div class="field"><label>月</label><input type="month" name="month" value="${g ? g.month.slice(0, 7) : ym}" ${g ? 'disabled' : ''}></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>売上目標（円）</label><input inputmode="numeric" name="sales" value="${g?.sales_target ?? ''}"></div><div class="field" style="flex:1 1 0"><label>利益目標（円）</label><input inputmode="numeric" name="profit" value="${g?.profit_target ?? ''}"></div></div>
    <p class="small muted" style="margin:0">どちらか一方だけでも設定できます。</p></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (g) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('目標を削除', `${ymJp(g.month.slice(0, 7))}の目標を削除します。`))) return false; await removeRow('business_goals', g); toast('削除しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const month = `${(w.querySelector('[name=month]').value || ym)}-01`;
    const sales = intOrNull(w.querySelector('[name=sales]').value), profit = intOrNull(w.querySelector('[name=profit]').value);
    if (Number.isNaN(sales) || Number.isNaN(profit) || (sales != null && sales <= 0) || (sales == null && profit == null)) { toast('売上目標（1円以上）か利益目標を入力してください', 'err'); return false; }
    // 同じ事業・同じ月の目標は1つだけ（既にあれば上書き）
    const exist = g || ctx.d.goals.find((x) => x.business_id === ctx.bizId && x.month === month && !x.deleted_at);
    await saveRow('business_goals', { ...(exist || {}), business_id: ctx.bizId, month, sales_target: sales, profit_target: profit });
    toast('目標を保存しました');
  } });
  return modal({ title: '月の目標', body, actions });
}

async function businessForm(d, b = null) {
  const body = h(`<div><div class="field"><label>事業名</label><input name="name" value="${esc(b?.name || '')}" placeholder="例 古着物販"></div>
    <div class="field"><label>種類</label><input name="category" value="${esc(b?.category || '')}" placeholder="例 物販・サービス・発信 など"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>状態</label><select name="status">${Object.entries(BIZ_STATUS_JP).map(([k, l]) => `<option value="${k}" ${(b?.status || 'active') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field" style="flex:1 1 0"><label>開始日（任意）</label><input type="date" name="started_on" value="${esc(b?.started_on || '')}"></div></div></div>`);
  return modal({ title: b ? '事業を編集' : '事業を登録', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value.trim();
    if (!v('name') || v('name').length > 40) { toast('事業名を入力してください（40文字まで）', 'err'); return false; }
    if (!v('category')) { toast('種類を入力してください', 'err'); return false; }
    if (d.businesses.some((x) => x.name === v('name') && x.id !== b?.id)) { toast('同じ名前の事業があります', 'err'); return false; }
    await saveRow('businesses', { ...(b || { features: '["items"]', fund_account_id: null, sort: d.businesses.length, archived_at: null }), name: v('name'), category: v('category').slice(0, 30), status: v('status'), started_on: v('started_on') || null });
    toast('保存しました');
  } }] });
}

async function taskForm(ctx, t = null) {
  const body = h(`<div><div class="field"><label>タスク</label><input name="title" value="${esc(t?.title || '')}" placeholder="例 新しい仕入先を3つ探す"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>期限（任意）</label><input type="date" name="due" value="${esc(t?.due_date || '')}"></div>
    <div class="field" style="flex:1 1 0"><label>優先度</label><select name="pri">${[[1, '高'], [2, '中'], [3, '低']].map(([k, l]) => `<option value="${k}" ${(t?.priority || 2) === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="field"><label>メモ（任意）</label><input name="memo" value="${esc(t?.memo || '')}"></div></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (t) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('タスクを削除', `「${t.title}」を削除します。`))) return false; await removeRow('tasks', t); toast('削除しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (n) => w.querySelector(`[name=${n}]`).value.trim();
    if (!v('title') || v('title').length > 100) { toast('タスクを入力してください（100文字まで）', 'err'); return false; }
    await saveRow('tasks', { ...(t || { status: 'todo', done_on: null, domain_code: 'BUSINESS', category_id: null, goal_id: null, milestone_id: null, source: 'manual', deleted_at: null }), title: v('title'), due_date: v('due') || null, priority: Number(v('pri')), memo: v('memo') || null });
    toast('保存しました');
  } });
  return modal({ title: t ? 'タスクを編集' : '事業のタスクを追加', body, actions, draftKey: t ? null : 'biz-task' });
}

// ============ 面談記録 ============
async function meet(c, ctx) {
  const { d } = ctx;
  const live = d.notes.filter((n) => !n.deleted_at);
  const top = h(`<div class="row" style="margin-bottom:14px;gap:8px"><a class="btn" href="#schedule?tab=plan">面談の予定を追加（時間管理）</a><button class="btn btn-primary">＋ 予定なしで記録</button></div>`);
  top.querySelector('button').onclick = async () => { if (await noteForm(ctx, null, null)) ctx.rerender(); };
  c.appendChild(top);
  c.appendChild(h('<p class="small muted" style="margin:-6px 2px 12px">面談の日時・相手は時間管理の予定をそのまま使い、ここでは内容・気づき・次の行動だけを記録します（同じ面談を二重に登録しません）。</p>'));
  // 予定（時間管理）と記録を1つの一覧に
  // Taska から届いた打ち合わせも同じ一覧に出す（時間管理に登録済みの面談と同じものは1件にまとめる）
  const ag = await loadAgenda();
  const list = [...d.meetings, ...agendaBetween(ag, addDays(today(), -60), addDays(today(), 60)).plans.filter((p) => p.src === 'taska' && p.meet)
    .map((p) => ({ id: p.id, date: p.date, start: p.t || '', with: p.with || p.title, title: p.with ? `${topicOf(p)}（Taska）` : 'Taska' }))];
  const noteOf = (m) => live.find((x) => x.meeting_id === m.id || (m.calId && x.meeting_id === `cal:${m.calId}`));
  const rows = list.map((m) => ({ date: m.date, start: m.start, m, n: noteOf(m) }));
  live.filter((n) => !rows.some((r) => r.n === n)).forEach((n) => rows.push({ date: n.date, start: '', m: null, n }));
  rows.sort((a, b) => (b.date + (b.start || '')).localeCompare(a.date + (a.start || '')));
  const card = h(`<div class="card"><h2><span>面談の一覧</span><span class="small muted">記録 ${live.length}件</span></h2><div class="list"></div></div>`);
  const ul = card.querySelector('.list');
  if (!rows.length) ul.appendChild(h('<div class="empty">面談の予定・記録はまだありません</div>'));
  const t0 = today();
  rows.forEach(({ m, n }) => {
    const who = m?.with || n?.partner || '相手未設定';
    const future = m && m.date > t0;
    const li = h(`<div class="li" style="align-items:flex-start"><div class="grow"><div class="t">${jpDate(m?.date || n.date)}${m?.start ? ` ${esc(m.start)}` : ''} ${esc(who)}${m?.title || n?.title ? `・${esc(m?.title || n.title)}` : ''}</div>
      ${n ? `${n.content ? `<div class="s" style="white-space:pre-wrap;overflow:visible">${esc(n.content)}</div>` : ''}${n.insights ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--blue)">気づき</b> ${esc(n.insights)}</div>` : ''}${n.next_action ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--green)">次の行動</b> ${esc(n.next_action)}</div>` : ''}`
        : `<div class="s">${future ? '予定' : '内容は未記録'}</div>`}</div>
      <button class="btn btn-sm ${n || future ? 'btn-ghost' : ''}">${n ? '編集' : '記録する'}</button></div>`);
    li.querySelector('button').onclick = async () => { if (await noteForm(ctx, m, n)) ctx.rerender(); };
    ul.appendChild(li);
  });
  c.appendChild(card);
}

async function noteForm(ctx, m, n) {
  const body = h(`<div>
    ${m ? `<p class="muted small" style="margin-top:0">${jpDate(m.date)} ${esc(m.start || '')} ${esc(m.with)}（予定は時間管理で変更できます）</p>` : `<div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>日付</label><input type="date" name="date" value="${esc(n?.date || today())}"></div><div class="field" style="flex:1 1 0"><label>相手</label><input name="partner" value="${esc(n?.partner || '')}"></div></div>`}
    ${bizSelect(ctx, n?.business_id)}
    <div class="field"><label>テーマ（任意）</label><input name="title" value="${esc(n?.title || m?.title || '')}" placeholder="例 仕入れの相談"></div>
    <div class="field"><label>話した内容</label><textarea name="content" rows="4">${esc(n?.content || '')}</textarea></div>
    <div class="field"><label>気づき・学び</label><textarea name="insights" rows="3">${esc(n?.insights || '')}</textarea></div>
    <div class="field"><label>次の行動</label><textarea name="next" rows="2" placeholder="例 来週までに見積もりを出す">${esc(n?.next_action || '')}</textarea></div></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (n) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('面談の記録を削除', '内容・気づき・次の行動を削除します（予定は時間管理に残ります）。'))) return false; await removeRow('meeting_notes', n); toast('削除しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (k) => w.querySelector(`[name=${k}]`)?.value.trim() ?? '';
    if (!v('content') && !v('insights') && !v('next')) { toast('内容・気づき・次の行動のどれかを入力してください', 'err'); return false; }
    if (!m && !v('date')) { toast('日付を入力してください', 'err'); return false; }
    await saveRow('meeting_notes', { ...(n || { deleted_at: null }), meeting_id: m?.id || n?.meeting_id || null, date: m?.date || v('date'), partner: m?.with || v('partner') || null,
      title: v('title') || null, business_id: w.querySelector('[name=biz]')?.value || n?.business_id || ctx.bizId || null, content: v('content') || null, insights: v('insights') || null, next_action: v('next') || null });
    toast('保存しました');
  } });
  return modal({ title: n ? '面談の記録を編集' : '面談の内容を記録', body, actions, draftKey: n ? null : `biz-note-${m?.id || 'free'}` });
}

// ============ 学び・振り返り ============
async function learn(c, ctx) {
  const { d, bizId } = ctx;
  const rv = (await rbRows('biz_reviews')).filter((r) => !bizId || !r.business_id || r.business_id === bizId).sort((a, b) => b.month.localeCompare(a.month));
  const top = h(`<div class="row" style="margin-bottom:14px;gap:8px"><button class="btn btn-primary" data-a="rv">＋ 今月の振り返り</button><button class="btn" data-a="ln">＋ 事業の学び</button></div>`);
  top.querySelector('[data-a=rv]').onclick = async () => { const ex = rv.find((r) => r.month === `${thisMonth()}-01` && (r.business_id || null) === (bizId || null)); if (await reviewForm(ctx, ex || null)) ctx.rerender(); };
  top.querySelector('[data-a=ln]').onclick = async () => { if (await learnForm(ctx)) ctx.rerender(); };
  c.appendChild(top);
  const g = h('<div class="grid g2"></div>');
  const rc = h(`<div class="card"><h2><span>月の振り返り</span><span class="small muted">${rv.length}件</span></h2><div class="list"></div></div>`);
  const rl = rc.querySelector('.list');
  if (!rv.length) rl.appendChild(h('<div class="empty">振り返りはまだありません。月末に「良かった点・課題・来月やること」を書きましょう。</div>'));
  const s = scope(d, bizId);
  rv.forEach((r) => {
    const ms = monthSummary(s, r.month.slice(0, 7));
    const li = h(`<div class="li" style="align-items:flex-start"><div class="grow"><div class="t">${ymJp(r.month.slice(0, 7))}<span class="small muted">（売上 ${yen(ms.sales)}・利益 ${yen(ms.profit)}）</span></div>
      ${r.good ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--green)">良かった点</b> ${esc(r.good)}</div>` : ''}${r.issues ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--warn)">課題</b> ${esc(r.issues)}</div>` : ''}${r.next ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--blue)">来月やること</b> ${esc(r.next)}</div>` : ''}</div>
      <button class="btn btn-sm btn-ghost">編集</button></div>`);
    li.querySelector('button').onclick = async () => { if (await reviewForm(ctx, r)) ctx.rerender(); };
    rl.appendChild(li);
  });
  g.appendChild(rc);
  const lc = h(`<div class="card"><h2><span>事業の学び</span><span class="small muted">${d.learning.length}件</span></h2><div class="list"></div><p class="small muted" style="margin:8px 0 0">読書・学びの記録のうち、分野が「事業」のものを表示しています。</p></div>`);
  const ll = lc.querySelector('.list');
  if (!d.learning.length) ll.appendChild(h('<div class="empty">事業の学びはまだありません</div>'));
  const KIND = { book: '本', video: '動画', article: '記事', seminar: 'セミナー', other: 'その他' };
  [...d.learning].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 30).forEach((l) => {
    const li = h(`<div class="li" style="align-items:flex-start"><div class="grow"><div class="t">${esc(l.title)}</div><div class="s">${jpDate(l.date)}・${KIND[l.kind] || ''}${l.minutes ? `・${l.minutes}分` : ''}</div>
      ${l.takeaway ? `<div class="s" style="white-space:pre-wrap;overflow:visible">${esc(l.takeaway)}</div>` : ''}${l.next_action ? `<div class="s" style="white-space:pre-wrap;overflow:visible"><b style="color:var(--green)">次の行動</b> ${esc(l.next_action)}</div>` : ''}</div><button class="btn btn-sm btn-ghost">編集</button></div>`);
    li.querySelector('button').onclick = async () => { if (await learnForm(ctx, l)) ctx.rerender(); };
    ll.appendChild(li);
  });
  g.appendChild(lc);
  c.appendChild(g);
}

async function reviewForm(ctx, r = null) {
  const body = h(`<div><div class="field"><label>月</label><input type="month" name="month" value="${r ? r.month.slice(0, 7) : thisMonth()}" ${r ? 'disabled' : ''}></div>
    <div class="field"><label>良かった点</label><textarea name="good" rows="3">${esc(r?.good || '')}</textarea></div>
    <div class="field"><label>課題・改善点</label><textarea name="issues" rows="3">${esc(r?.issues || '')}</textarea></div>
    <div class="field"><label>来月やること</label><textarea name="next" rows="3">${esc(r?.next || '')}</textarea></div></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (r) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('振り返りを削除', `${ymJp(r.month.slice(0, 7))}の振り返りを削除します。`))) return false; await removeRow('biz_reviews', r); toast('削除しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (k) => w.querySelector(`[name=${k}]`).value.trim();
    if (!v('good') && !v('issues') && !v('next')) { toast('どれか1つは入力してください', 'err'); return false; }
    await saveRow('biz_reviews', { ...(r || { deleted_at: null, business_id: ctx.bizId || null }), month: `${v('month') || thisMonth()}-01`, good: v('good') || null, issues: v('issues') || null, next: v('next') || null });
    toast('保存しました');
  } });
  return modal({ title: '事業の月の振り返り', body, actions, draftKey: r ? null : 'biz-review' });
}

async function learnForm(ctx, l = null) {
  const KIND = [['book', '本'], ['video', '動画'], ['article', '記事'], ['seminar', 'セミナー'], ['other', 'その他']];
  const body = h(`<div><div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>日付</label><input type="date" name="date" value="${esc(l?.date || today())}"></div>
    <div class="field" style="flex:1 1 0"><label>種類</label><select name="kind">${KIND.map(([k, n]) => `<option value="${k}" ${(l?.kind || 'other') === k ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <div class="field"><label>タイトル</label><input name="title" value="${esc(l?.title || '')}" placeholder="例 本の名前・動画の題名"></div>
    <div class="field"><label>学んだこと</label><textarea name="take" rows="3">${esc(l?.takeaway || '')}</textarea></div>
    <div class="field"><label>次の行動（任意）</label><input name="next" value="${esc(l?.next_action || '')}"></div>
    <div class="field"><label>時間（分・任意）</label><input inputmode="numeric" name="min" value="${l?.minutes ?? ''}"></div></div>`);
  const actions = [{ label: 'キャンセル', value: false }];
  if (l) actions.push({ label: '削除', cls: 'btn-danger', value: true, onClick: async () => { if (!(await confirmDialog('学びを削除', `「${l.title}」を削除します。`))) return false; await removeRow('learning_logs', l); toast('削除しました'); } });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (k) => w.querySelector(`[name=${k}]`).value.trim();
    const min = intOrNull(v('min'));
    if (!v('date') || !v('title')) { toast('日付とタイトルを入力してください', 'err'); return false; }
    if (Number.isNaN(min) || (min != null && (min < 1 || min > 1440))) { toast('時間は1〜1440分で入力してください', 'err'); return false; }
    await saveRow('learning_logs', { ...(l || { domain_code: 'BUSINESS', source: 'manual', deleted_at: null }), date: v('date'), kind: v('kind'), title: v('title'), takeaway: v('take') || null, next_action: v('next') || null, minutes: min });
    toast('保存しました');
  } });
  return modal({ title: l ? '学びを編集' : '事業の学びを記録', body, actions, draftKey: l ? null : 'biz-learn' });
}

// ============ 月間・年間分析 ============
async function report(c, ctx) {
  const { d, bizId, params } = ctx;
  const s = scope(d, bizId);
  const y = /^\d{4}$/.test(params.y || '') ? Number(params.y) : Number(thisMonth().slice(0, 4));
  const months = Array.from({ length: 12 }, (_, k) => `${y}-${String(k + 1).padStart(2, '0')}`);
  const cur = thisMonth();
  const sums = months.map((m) => monthSummary(s, m));
  const nav = h(`<div class="row" style="margin-bottom:14px;gap:8px;align-items:center"><button class="btn btn-sm" data-k="-1">← ${y - 1}年</button><b style="font-size:17px">${y}年</b><button class="btn btn-sm" data-k="1">${y + 1}年 →</button></div>`);
  nav.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { location.hash = `#biz?tab=report&y=${y + Number(b.dataset.k)}`; }; });
  c.appendChild(nav);
  const tot = sums.reduce((a, x) => ({ sales: a.sales + x.sales, profit: a.profit + x.profit, expense: a.expense + x.expense, initial: a.initial + x.initial, sold: a.sold + x.soldCount, purchase: a.purchase + x.purchaseAmount }), { sales: 0, profit: 0, expense: 0, initial: 0, sold: 0, purchase: 0 });
  const recorded = sums.filter((x) => x.hasPL);
  const g = h('<div class="grid g4"></div>');
  [[`${y}年の売上`, yen(tot.sales), `${tot.sold}件販売`], [`${y}年の利益`, yen(tot.profit), tot.initial ? `初期費用 ${yen(tot.initial)} は別` : '経費を引いた後'], ['経費の合計', yen(tot.expense), `仕入 ${yen(tot.purchase)}（在庫を含む）`],
    ['月平均の利益', recorded.length ? yen(Math.round(tot.profit / recorded.length)) : '—', recorded.length ? `売上・経費のある${recorded.length}か月の平均` : '記録がありません']]
    .forEach(([l, v, sub]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:24px">${v}</div><div class="sub">${sub}</div></div>`)));
  c.appendChild(g);
  const future = (m) => m > cur;
  const g2 = h('<div class="grid g2 section-gap"></div>');
  const sc = h(`<div class="card"><h2><span>月別の売上</span><span class="badge badge-real">実績</span></h2><div class="chart-box"></div></div>`);
  const pc = h(`<div class="card"><h2><span>月別の利益</span><span class="badge badge-real">実績</span></h2><div class="chart-box"></div><p class="small muted" style="margin:6px 0 0">赤字の月は0の位置に表示し、金額は下の表で確認できます。</p></div>`);
  g2.appendChild(sc); g2.appendChild(pc);
  c.appendChild(g2);
  const goalLine = bizId ? goalFor(d.goals, bizId, cur) : null;
  barChart(sc.querySelector('.chart-box'), { bars: sums.map((x, k) => ({ label: `${k + 1}月`, full: ymJp(x.month), value: future(x.month) || !x.hasData ? null : x.sales, highlight: x.month === cur })), unit: '円', target: goalLine?.sales_target && y === Number(cur.slice(0, 4)) ? { value: goalLine.sales_target, label: '今月の目標' } : null, emptyText: 'この年の売上は記録がありません' });
  barChart(pc.querySelector('.chart-box'), { bars: sums.map((x, k) => ({ label: `${k + 1}月`, full: ymJp(x.month), value: future(x.month) || !x.hasData ? null : Math.max(0, x.profit), note: x.profit < 0 ? `赤字 ${yen(x.profit)}` : '', highlight: x.month === cur })), unit: '円', color: '#78BDE8', emptyText: 'この年の利益は記録がありません' });
  const tc = h(`<div class="card section-gap"><h2><span>月別の一覧</span></h2><div class="list"></div></div>`);
  const ul = tc.querySelector('.list');
  sums.forEach((x) => {
    if (future(x.month)) return;
    ul.appendChild(h(`<a class="li" href="#biz?tab=money&m=${x.month}" style="color:inherit;text-decoration:none"><div class="grow"><div class="t">${ymJp(x.month)}</div><div class="s">${x.hasData ? `${x.soldCount}件販売・経費 ${yen(x.expense)}` : '記録なし'}</div></div>
      <span class="v" style="text-align:right">${x.hasData ? `${yenShort(x.sales)}<br><span class="small" style="color:${x.profit < 0 ? 'var(--danger)' : 'var(--green)'}">利益 ${yenShort(x.profit)}</span>` : '—'}</span></a>`));
  });
  if (!ul.children.length) ul.appendChild(h('<div class="empty">この年はまだ始まっていません</div>'));
  c.appendChild(tc);
}

