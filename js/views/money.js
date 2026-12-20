// 人生再構築 — お金・資産管理（概要・収支・口座・借入）。記録は REBUILD と同じ表の形で端末に保存
import { saveRow as putRow, removeRow as deleteRow, rows } from '../rebuild.js';
import { loadMoney, accountsAt, loansAt, monthSummary, history, budgetsFor, shiftMonth, yen, man, ACCOUNT_TYPES, LENDER_TYPES, TX_TYPES } from '../money.js';
import { h, esc, today, jpDate, jpDateFull, toast, modal, confirmDialog } from '../util.js';
import { lineChart, barList } from '../charts.js';
import { getCashflowPlan, saveCashflowPlan, planLeft, monthsLeft } from '../cashflowPlan.js';

const TABS = [['summary', '概要'], ['tx', '収支'], ['accounts', '口座・残高'], ['loans', '借入']];
const ymLabel = (ym) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5, 7))}月`;
const go = (p) => { location.hash = `#money?${new URLSearchParams(p)}`; };

export async function renderMoney(c, params = {}) {
  const tab = params.tab || 'summary';
  const ym = /^\d{4}-\d{2}$/.test(params.m || '') ? params.m : today().slice(0, 7);
  c.appendChild(h(`<div class="page-head"><div><h1>お金・資産管理</h1><p>収入・支出・口座残高・借入を記録から計算します</p></div>
    <button class="btn btn-primary" data-a="add">＋ 収支を記録</button></div>`));
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => go({ tab: b.dataset.t, m: ym }); });
  c.appendChild(seg);
  const m = await loadMoney();
  c.querySelector('[data-a=add]').onclick = () => txForm(m, null, c);
  const body = h('<div></div>');
  c.appendChild(body);
  if (tab === 'summary') body.appendChild(await cashflowCard(m, ym, c));
  if (!m.accounts.length && !m.tx.length) {
    body.appendChild(h(`<div class="card"><h3>まだお金の記録がありません</h3><p class="muted small">REBUILDで記録していた場合は、設定の「REBUILDのデータを取り込む」から読み込めます。新しく始める場合は、まず「口座・残高」で口座を追加してください。</p>
      <div class="row"><a class="btn" href="#settings?to=rebuildImport">取り込み画面へ</a><button class="btn btn-primary" data-a="acc">口座を追加</button></div></div>`));
    body.querySelector('[data-a=acc]').onclick = () => accountForm(m, null, c);
    return;
  }
  if (tab === 'summary') summaryTab(body, m, ym);
  else if (tab === 'tx') txTab(body, m, ym, c);
  else if (tab === 'accounts') accountsTab(body, m, c);
  else if (tab === 'loans') loansTab(body, m, c);
}

function monthNav(ym, tab) {
  const el = h(`<div class="row" style="align-items:center;justify-content:space-between;margin-bottom:12px"><button class="btn btn-sm" data-d="-1">◀ 前の月</button><b>${ymLabel(ym)}</b><button class="btn btn-sm" data-d="1" ${ym >= today().slice(0, 7) ? 'disabled' : ''}>次の月 ▶</button></div>`);
  el.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => go({ tab, m: shiftMonth(ym, Number(b.dataset.d)) }); });
  return el;
}

// ---------- 月間キャッシュフローの計画（本人指定。実績とは分けて表示） ----------
async function cashflowCard(m, ym, c) {
  const p = await getCashflowPlan();
  const left = planLeft(p), t = today();
  const has = m.accounts.length || m.tx.length;
  const s = has ? monthSummary(m, ym) : null;
  const act = s && s.count && s.income ? s : null;
  const ended = p.until && t > p.until;
  const n = monthsLeft(p, t);
  const el = h(`<div class="card full" style="margin-bottom:14px"><h2><span>月間キャッシュフローの計画 <span class="badge badge-init">${p.source === 'manual' ? '本人設定' : '初期設定'}</span></span><button class="btn btn-sm" data-a="edit">計画を変更</button></h2>
    <p class="small muted" style="margin:-4px 0 8px">期間：${p.until ? `${jpDateFull(p.until)}まで` : '期限なし'}${p.note ? `（${esc(p.note)}）` : ''}。計画値です。実績の記録には足していません。</p>
    <div class="cf-grid">
      <div class="stat"><div class="label">月間収入</div><div class="value">${yen(p.income)}</div></div>
      <div class="stat"><div class="label">月間支出（返済含む）</div><div class="value">${yen(p.expense)}</div></div>
      <div class="stat"><div class="label">月間残額</div><div class="value blue">${yen(left)}</div></div>
    </div>
    ${ended ? `<p class="small warn" style="margin:10px 0 0">計画の期間（${jpDateFull(p.until)}まで）が終わりました。「計画を変更」で新しい計画を設定してください。</p>` : `
    <hr class="sep">
    <div class="kv"><span>${ymLabel(ym)}の実績（残ったお金）</span><span>${act ? `<span class="${act.left < 0 ? 'red' : act.left >= left ? 'green' : ''}">${yen(act.left)}</span>（計画の${left > 0 ? Math.round((act.left / left) * 100) : '—'}%）` : '<span class="muted">収入の記録がないため未計算</span>'}</span></div>
    ${act ? `<div class="kv"><span>計画との差</span><span class="${act.left - left < 0 ? 'red' : 'green'}">${act.left - left >= 0 ? '+' : ''}${yen(act.left - left)}</span></div>` : ''}
    <div class="kv"><span>${jpDateFull(p.until)}までに残せる額 <span class="badge badge-pred">予測</span></span><span>${yen(left * n)}（${n}か月 × ${yen(left)}）</span></div>
    <p class="small muted" style="margin:6px 0 0">予測は「今月から計画どおりに残した場合」の計算です。実際の残額は記録から計算します。</p>`}</div>`);
  el.querySelector('[data-a=edit]').onclick = async () => {
    const body = h(`<div><div class="field"><label>月間収入（円）</label><input name="inc" type="number" inputmode="numeric" value="${p.income}"></div>
      <div class="field"><label>月間支出（返済を含む・円）</label><input name="exp" type="number" inputmode="numeric" value="${p.expense}"></div>
      <div class="field"><label>計画の期間（この日まで）</label><input name="until" type="date" value="${esc(p.until || '')}"></div>
      <div class="field"><label>メモ</label><input name="note" value="${esc(p.note || '')}"></div><p class="small red form-err" style="display:none"></p></div>`);
    const r = await modal({ title: '月間キャッシュフローの計画', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
      const inc = Number(w.querySelector('[name=inc]').value), exp = Number(w.querySelector('[name=exp]').value);
      const e = w.querySelector('.form-err');
      if (!Number.isFinite(inc) || !Number.isFinite(exp) || inc < 0 || exp < 0 || w.querySelector('[name=inc]').value === '' || w.querySelector('[name=exp]').value === '') { e.textContent = '収入と支出を0以上の数字で入れてください'; e.style.display = ''; return false; }
      await saveCashflowPlan({ income: Math.round(inc), expense: Math.round(exp), until: w.querySelector('[name=until]').value || null, note: w.querySelector('[name=note]').value.trim() || null, setAt: p.setAt });
      return true;
    } }] });
    if (r) { toast('計画を保存しました'); rerender(c); }
  };
  return el;
}

// ---------- 概要 ----------
function summaryTab(body, m, ym) {
  body.appendChild(monthNav(ym, 'summary'));
  const s = monthSummary(m, ym);
  const isNow = ym === today().slice(0, 7);
  const day = isNow ? today() : s.to;
  const a = accountsAt(m, day), l = loansAt(m, day);
  const g = h('<div class="grid g2"></div>');
  g.appendChild(h(`<div class="card stat hero"><h2><span>${ymLabel(ym)}の収支</span><span class="small muted">${s.count}件の記録から</span></h2>
    <div class="label">収入 − 支出（返済を含む）</div><div class="value ${s.left < 0 ? 'red' : ''}">${yen(s.left)}</div>
    <div class="sub">${s.income ? `収入の${s.leftPct}%が残っています` : '収入の記録がないため割合は出せません'}</div></div>`));
  g.appendChild(h(`<div class="card"><h2><span>内訳</span></h2>
    <div class="kv"><span>収入</span><span class="green">${yen(s.income)}</span></div>
    <div class="kv"><span>支出</span><span>${yen(s.expense)}</span></div>
    <div class="kv"><span>　うち固定費</span><span>${yen(s.fixed)}</span></div>
    <div class="kv"><span>　うち変動費</span><span>${yen(s.variable)}</span></div>
    <div class="kv"><span>借入の返済</span><span>${yen(s.repayment)}</span></div>
    <div class="kv"><span>支出の合計</span><span>${yen(s.spend)}${s.spendPct !== null ? `（${s.spendPct}%）` : ''}</span></div>
    ${s.plan ? `<p class="small muted" style="margin:8px 0 0">月の計画：手取り ${yen(s.plan.take_home)}・生活費 ${yen(s.plan.living_cost)}（計画値。実績には足していません）</p>` : ''}</div>`));
  g.appendChild(h(`<div class="card"><h2><span>資産（${isNow ? '今日' : jpDate(day)}時点）</span><a class="small" href="#money?tab=accounts">口座へ</a></h2>
    <div class="kv"><span>口座の合計</span><span>${yen(a.total)}</span></div>
    <div class="kv"><span>貯金</span><span>${a.savingsSet ? yen(a.savings) : '未設定'}</span></div>
    <div class="kv"><span>借入残高</span><span class="${l.total ? 'red' : ''}">${yen(l.total)}</span></div>
    <div class="kv"><span>純資産（口座 − 借入）</span><span>${yen(a.total - l.total)}</span></div>
    ${a.notRecorded.length ? `<p class="small muted" style="margin:8px 0 0">残高が未記録の口座（合計に入れていません）：${esc(a.notRecorded.join('・'))}</p>` : ''}
    ${l.pending ? '<p class="small muted" style="margin:4px 0 0">元本・利息の内訳が未入力の返済があります（その分は借入残高を減らしていません）</p>' : ''}</div>`));
  const cat = h(`<div class="card money-bars"><h2><span>支出の内訳</span></h2><div class="bars"></div></div>`);
  g.appendChild(cat);
  barList(cat.querySelector('.bars'), s.byCat.slice(0, 10).map((x) => ({ label: x.name, value: x.amount })), '円');
  cat.querySelectorAll('.bar-val').forEach((el) => { el.textContent = yen(Number(el.textContent.replace('円', ''))); });
  const hist = history(m, 12);
  const ch = h(`<div class="card span2 full"><h2><span>資産の推移（月末時点）</span></h2><div class="c1"></div><h2 style="margin-top:14px"><span>借入残高の推移</span></h2><div class="c2"></div></div>`);
  const rc = h('<div class="card span2 full"></div>');
  g.appendChild(rc);
  recurringCard(rc, m, ym);
  g.appendChild(ch);
  c2Charts(ch, hist);
  body.appendChild(g);
}
function c2Charts(ch, hist) {
  const opt = { unit: '円', height: 180, axisFmt: man, valFmt: yen, legend: '月末の残高（記録から計算）' };
  lineChart(ch.querySelector('.c1'), { ...opt, points: hist.filter((x) => x.assets !== null).map((x) => ({ date: x.date, value: x.assets, note: x.net !== null ? `純資産 ${yen(x.net)}` : '' })), emptyText: '口座の残高がまだ記録されていません' });
  lineChart(ch.querySelector('.c2'), { ...opt, color: '#EF7777', points: hist.filter((x) => x.debt !== null).map((x) => ({ date: x.date, value: x.debt })), emptyText: '借入の記録がありません' });
}

// ---------- 収支 ----------
function txTab(body, m, ym, c) {
  body.appendChild(monthNav(ym, 'tx'));
  const from = `${ym}-01`, to = `${ym}-31`;
  const items = [
    ...m.tx.filter((t) => t.date >= from && t.date <= to).map((t) => ({ kind: 'tx', r: t })),
    ...m.payments.filter((p) => p.date >= from && p.date <= to).map((p) => ({ kind: 'pay', r: p })),
    ...m.draws.filter((d) => d.date >= from && d.date <= to).map((d) => ({ kind: 'draw', r: d })),
  ].sort((a, b) => b.r.date.localeCompare(a.r.date) || String(b.r.created_at || '').localeCompare(String(a.r.created_at || '')));
  const card = h(`<div class="card"><h2><span>${ymLabel(ym)}の記録</span><span class="small muted">${items.length}件</span></h2><div class="list"></div></div>`);
  const list = card.querySelector('.list');
  if (!items.length) list.innerHTML = '<p class="muted small">この月の記録はありません。</p>';
  let last = '';
  for (const it of items) {
    if (it.r.date !== last) { list.appendChild(h(`<div class="small muted" style="margin:10px 0 2px">${jpDate(it.r.date)}</div>`)); last = it.r.date; }
    const r = it.r, acc = m.accMap[r.account_id]?.name || '口座不明';
    let label, amt, cls = '';
    if (it.kind === 'tx') {
      const cat = m.catMap[r.category_id]?.name;
      label = r.type === 'transfer' ? `振替 ${acc} → ${m.accMap[r.to_account_id]?.name || '口座不明'}` : `${cat || 'カテゴリなし'}・${acc}`;
      amt = r.type === 'income' ? `+${yen(r.amount)}` : r.type === 'expense' ? `−${yen(r.amount)}` : yen(r.amount);
      cls = r.type === 'income' ? 'green' : '';
    } else if (it.kind === 'pay') {
      label = `返済：${m.loans.find((l) => l.id === r.loan_id)?.name || '借入'}・${acc}`; amt = `−${yen(r.amount)}`;
    } else { label = `借入：${m.loans.find((l) => l.id === r.loan_id)?.name || '借入'}・${acc}`; amt = `+${yen(r.amount)}`; }
    const row = h(`<div class="kv" style="cursor:pointer"><span>${esc(label)}${r.memo ? `<br><span class="small muted">${esc(r.memo)}</span>` : ''}</span><span class="${cls}">${amt}</span></div>`);
    row.onclick = () => (it.kind === 'tx' ? txForm(m, r, c) : it.kind === 'pay' ? paymentForm(m, m.loans.find((l) => l.id === r.loan_id), r, c) : toast('借入の記録の編集は「借入」から行えます'));
    list.appendChild(row);
  }
  body.appendChild(card);
}

const opts = (list, sel, empty = '') => `${empty ? `<option value="">${esc(empty)}</option>` : ''}${list.map((x) => `<option value="${esc(x.id)}" ${x.id === sel ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}`;
const activeAccounts = (m) => m.accounts.filter((a) => !a.archived_at);
const intOrNull = (v) => { const n = Number(String(v).replace(/[,，円\s]/g, '')); return v !== '' && Number.isInteger(n) ? n : null; };
const rerender = (c) => window.dispatchEvent(new HashChangeEvent('hashchange'));

async function txForm(m, ex, c) {
  if (!activeAccounts(m).length) { toast('先に「口座・残高」で口座を追加してください', 'err'); return; }
  const t = ex || { type: 'expense', date: today(), amount: '', account_id: activeAccounts(m)[0].id, category_id: '', to_account_id: '', memo: '' };
  const cats = (k) => m.categories.filter((x) => x.kind === k && !x.archived_at).sort((a, b) => (a.sort || 0) - (b.sort || 0));
  const body = h(`<div>
    <div class="seg" style="margin-bottom:12px">${Object.entries(TX_TYPES).map(([k, l]) => `<button type="button" data-k="${k}" class="${k === t.type ? 'active' : ''}">${l}</button>`).join('')}</div>
    <div class="row"><div class="field" style="flex:1"><label>日付</label><input name="date" type="date" value="${esc(t.date)}"></div><div class="field" style="flex:1"><label>金額（円）</label><input name="amount" inputmode="numeric" value="${esc(t.amount)}"></div></div>
    <div class="field f-cat"><label>カテゴリ</label><select name="cat"></select></div>
    <div class="field"><label class="l-acc">口座</label><select name="acc">${opts(activeAccounts(m), t.account_id)}</select></div>
    <div class="field f-to"><label>移動先の口座</label><select name="to">${opts(activeAccounts(m), t.to_account_id, '選んでください')}</select></div>
    <div class="field"><label>メモ（任意）</label><input name="memo" value="${esc(t.memo || '')}"></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  let type = t.type;
  const sync = () => {
    body.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('active', b.dataset.k === type));
    body.querySelector('.f-cat').style.display = type === 'transfer' ? 'none' : '';
    body.querySelector('.f-to').style.display = type === 'transfer' ? '' : 'none';
    body.querySelector('.l-acc').textContent = type === 'transfer' ? '移動元の口座' : type === 'income' ? '入金した口座' : '支払った口座';
    const list = cats(type === 'income' ? 'income' : 'expense');
    body.querySelector('[name=cat]').innerHTML = opts(list, t.category_id, list.length ? 'カテゴリを選ぶ' : 'カテゴリがありません（新しく作る）') + '<option value="__new">＋ 新しいカテゴリ</option>';
  };
  body.querySelectorAll('.seg button').forEach((b) => { b.onclick = () => { type = b.dataset.k; sync(); }; });
  sync();
  const err = (msg) => { const e = body.querySelector('.form-err'); e.textContent = msg; e.style.display = ''; return false; };
  const actions = [{ label: 'キャンセル', value: false }];
  if (ex) actions.push({ label: '削除', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value;
    const amount = intOrNull(v('amount'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('date'))) return err('日付を入れてください');
    if (!amount || amount <= 0) return err('金額は1円以上の整数で入れてください');
    let cat = v('cat');
    if (type !== 'transfer') {
      if (cat === '__new') {
        const name = (prompt('新しいカテゴリの名前') || '').trim();
        if (!name) return err('カテゴリを選んでください');
        const kind = type === 'income' ? 'income' : 'expense';
        const dup = m.categories.find((x) => x.kind === kind && x.name === name);
        cat = dup ? dup.id : (await putRow('categories', { kind, name, cost_type: kind === 'expense' ? 'variable' : null, domain_code: null, color: null, sort: 0, archived_at: null })).id;
      }
      if (!cat) return err('カテゴリを選んでください');
    } else if (!v('to') || v('to') === v('acc')) return err('移動先には、移動元と別の口座を選んでください');
    await putRow('money_tx', { ...(ex || { recurring_id: null, recurring_month: null, wish_id: null, deleted_at: null, source: 'manual' }),
      date: v('date'), type, amount, account_id: v('acc'), to_account_id: type === 'transfer' ? v('to') : null, category_id: type === 'transfer' ? null : cat, memo: v('memo').trim() || null });
    return true;
  } });
  const r = await modal({ title: ex ? '収支を編集' : '収支を記録', body, actions });
  if (r === 'del') {
    if (!(await confirmDialog('この記録を削除', `${jpDate(ex.date)} ${yen(ex.amount)} の記録を削除します。`))) return;
    await deleteRow('money_tx', ex); toast('削除しました');
  } else if (r) toast('保存しました');
  if (r) rerender(c);
}

// ---------- 口座 ----------
function accountsTab(body, m, c) {
  const a = accountsAt(m);
  const card = h(`<div class="card"><h2><span>口座の残高（今日）</span><button class="btn btn-sm" data-a="new">＋ 口座を追加</button></h2><div class="list"></div>
    <div class="kv" style="margin-top:6px"><span><b>合計</b>（残高を記録した口座）</span><span><b>${yen(a.total)}</b></span></div>
    <p class="small muted" style="margin:8px 0 0">残高は「最後に記録した残高＋その後の収支」で計算します。銀行アプリなどで確認した残高を時々記録すると、ずれを直せます。</p></div>`);
  const list = card.querySelector('.list');
  for (const x of a.list) {
    const tags = [ACCOUNT_TYPES[x.type] || x.type, x.is_savings === 1 && x.type !== 'saving' ? '貯金用' : '', x.is_business === 1 ? '事業用' : ''].filter(Boolean).join('・');
    const row = h(`<div class="kv"><span>${esc(x.name)}<br><span class="small muted">${esc(tags)}${x.snapDate ? `・残高の記録 ${jpDate(x.snapDate)}` : ''}</span></span>
      <span>${x.balance === null ? '<span class="muted">記録なし</span>' : yen(x.balance)}<br><button class="btn btn-sm" data-a="bal">残高を記録</button> <button class="btn btn-sm btn-ghost" data-a="edit">編集</button></span></div>`);
    row.querySelector('[data-a=bal]').onclick = () => balanceForm(m, x, c);
    row.querySelector('[data-a=edit]').onclick = () => accountForm(m, x, c);
    list.appendChild(row);
  }
  if (!a.list.length) list.innerHTML = '<p class="muted small">口座がありません。</p>';
  card.querySelector('[data-a=new]').onclick = () => accountForm(m, null, c);
  body.appendChild(card);
}

async function accountForm(m, ex, c) {
  const a = ex || { name: '', type: 'bank', is_savings: 0, is_business: 0 };
  const body = h(`<div><div class="field"><label>口座の名前</label><input name="name" value="${esc(a.name)}" placeholder="例 〇〇銀行"></div>
    <div class="field"><label>種類</label><select name="type">${Object.entries(ACCOUNT_TYPES).map(([k, l]) => `<option value="${k}" ${k === a.type ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>役割</label><select name="role"><option value="">ふつうの口座</option><option value="s" ${a.is_savings === 1 ? 'selected' : ''}>貯金用</option><option value="b" ${a.is_business === 1 ? 'selected' : ''}>事業用（今月の収支に入れない）</option></select></div>
    ${ex ? '' : '<div class="field"><label>今日の残高（円・分かれば）</label><input name="bal" inputmode="numeric" placeholder="空欄なら「記録なし」"></div>'}
    <p class="small red form-err" style="display:none"></p></div>`);
  const err = (msg) => { const e = body.querySelector('.form-err'); e.textContent = msg; e.style.display = ''; return false; };
  const actions = [{ label: 'キャンセル', value: false }];
  if (ex) actions.push({ label: '使わない口座にする', cls: 'btn-danger', value: 'arch' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const name = body.querySelector('[name=name]').value.trim();
    if (!name) return err('名前を入れてください');
    if (m.accounts.some((x) => x.name === name && x.id !== ex?.id)) return err('同じ名前の口座があります');
    const role = body.querySelector('[name=role]').value;
    const bal = ex ? '' : body.querySelector('[name=bal]').value.trim();
    if (bal !== '' && intOrNull(bal) === null) return err('残高は整数で入れてください');
    const saved = await putRow('accounts', { ...(ex || { sort: m.accounts.length, archived_at: null }), name, type: body.querySelector('[name=type]').value, is_savings: role === 's' ? 1 : 0, is_business: role === 'b' ? 1 : 0 });
    if (bal !== '') await putRow('asset_snapshots', { account_id: saved.id, date: today(), balance: intOrNull(bal) });
    return true;
  } });
  const r = await modal({ title: ex ? '口座を編集' : '口座を追加', body, actions });
  if (r === 'arch') {
    if (!(await confirmDialog('使わない口座にする', `「${ex.name}」を一覧と合計から外します。過去の記録は消えません。`, '外す'))) return;
    await putRow('accounts', { ...ex, archived_at: new Date().toISOString() });
  }
  if (r) rerender(c);
}

async function balanceForm(m, acc, c) {
  const body = h(`<div><p class="small muted">銀行アプリなどで確認した残高を入れてください。その日の終わりの残高として記録します（同じ日に記録し直すと上書き）。</p>
    <div class="row"><div class="field" style="flex:1"><label>日付</label><input name="date" type="date" value="${today()}"></div><div class="field" style="flex:1"><label>残高（円）</label><input name="bal" inputmode="numeric" value="${acc.balance ?? ''}"></div></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  const r = await modal({ title: `${acc.name}の残高を記録`, body, actions: [{ label: 'キャンセル', value: false }, { label: '記録', cls: 'btn-primary', value: true, onClick: async () => {
    const date = body.querySelector('[name=date]').value, bal = intOrNull(body.querySelector('[name=bal]').value.trim());
    const e = body.querySelector('.form-err');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || bal === null) { e.textContent = '日付と残高（整数）を入れてください'; e.style.display = ''; return false; }
    const same = m.snaps.find((s) => s.account_id === acc.id && s.date === date);
    await putRow('asset_snapshots', { ...(same || {}), account_id: acc.id, date, balance: bal });
    return true;
  } }] });
  if (r) { toast('残高を記録しました'); rerender(c); }
}

// ---------- 借入 ----------
function loansTab(body, m, c) {
  const l = loansAt(m);
  const card = h(`<div class="card"><h2><span>借入残高（今日）</span><button class="btn btn-sm" data-a="new">＋ 借入を追加</button></h2><div class="list"></div>
    <div class="kv" style="margin-top:6px"><span><b>合計</b></span><span class="${l.total ? 'red' : ''}"><b>${yen(l.total)}</b></span></div>
    ${l.pending ? '<p class="small muted" style="margin:8px 0 0">元本・利息の内訳が未入力の返済は、借入残高を減らしていません（推測で減らさないため）。返済を開いて内訳を入れてください。</p>' : ''}</div>`);
  const list = card.querySelector('.list');
  for (const x of l.list) {
    const pays = m.payments.filter((p) => p.loan_id === x.id).sort((a, b) => b.date.localeCompare(a.date));
    const row = h(`<div style="padding:8px 0;border-bottom:1px dashed rgba(120,189,232,0.175)"><div class="kv" style="border:0;padding:0"><span>${esc(x.name)}<br><span class="small muted">${esc(LENDER_TYPES[x.lender_type] || x.lender_type)}${x.scope === 'business' ? '・事業' : ''}${x.monthly_payment ? `・毎月 ${yen(x.monthly_payment)}` : ''}${x.payment_day ? `（${x.payment_day}日）` : ''}${x.closed_on ? '・完済' : ''}</span></span>
      <span>${x.balance === null ? '<span class="muted">記録なし</span>' : yen(x.balance)}${x.pending ? '<br><span class="small muted">内訳待ちあり</span>' : ''}</span></div>
      <div class="row" style="margin-top:6px"><button class="btn btn-sm btn-primary" data-a="pay">返済を記録</button><button class="btn btn-sm" data-a="bal">残高を記録</button><button class="btn btn-sm btn-ghost" data-a="hist">返済履歴（${pays.length}件）</button></div>
      <div class="hist" style="display:none"></div></div>`);
    row.querySelector('[data-a=pay]').onclick = () => paymentForm(m, x, null, c);
    row.querySelector('[data-a=bal]').onclick = () => loanBalanceForm(m, x, c);
    row.querySelector('[data-a=hist]').onclick = () => {
      const hEl = row.querySelector('.hist');
      hEl.style.display = hEl.style.display === 'none' ? '' : 'none';
      hEl.innerHTML = pays.length ? pays.slice(0, 60).map((p) => `<div class="kv small" data-id="${esc(p.id)}" style="cursor:pointer"><span>${jpDate(p.date)}${p.principal_part != null ? `<br><span class="muted">元本 ${yen(p.principal_part)}・利息等 ${yen(p.interest_part)}</span>` : '<br><span class="muted">内訳未入力</span>'}</span><span>${yen(p.amount)}</span></div>`).join('') : '<p class="small muted">返済の記録はありません。</p>';
      hEl.querySelectorAll('[data-id]').forEach((el) => { el.onclick = () => paymentForm(m, x, pays.find((p) => p.id === el.dataset.id), c); });
    };
    list.appendChild(row);
  }
  if (!l.list.length) list.innerHTML = '<p class="muted small">借入の記録はありません。</p>';
  card.querySelector('[data-a=new]').onclick = () => loanForm(m, c);
  body.appendChild(card);
}

async function paymentForm(m, loan, ex, c) {
  if (!activeAccounts(m).length) { toast('先に口座を追加してください', 'err'); return; }
  const p = ex || { date: today(), amount: loan.monthly_payment || '', account_id: activeAccounts(m)[0].id, principal_part: '', interest_part: '', memo: '' };
  const body = h(`<div><div class="row"><div class="field" style="flex:1"><label>日付</label><input name="date" type="date" value="${esc(p.date)}"></div><div class="field" style="flex:1"><label>返済額（円）</label><input name="amount" inputmode="numeric" value="${esc(p.amount)}"></div></div>
    <div class="field"><label>支払った口座</label><select name="acc">${opts(activeAccounts(m), p.account_id)}</select></div>
    <div class="row"><div class="field" style="flex:1"><label>うち元本（任意）</label><input name="pr" inputmode="numeric" value="${esc(p.principal_part ?? '')}"></div><div class="field" style="flex:1"><label>うち利息・手数料（任意）</label><input name="in" inputmode="numeric" value="${esc(p.interest_part ?? '')}"></div></div>
    <p class="small muted">内訳は明細を見て両方入れてください。未入力のままだと、借入残高はその分を減らしません。</p>
    <div class="field"><label>メモ（任意）</label><input name="memo" value="${esc(p.memo || '')}"></div><p class="small red form-err" style="display:none"></p></div>`);
  const err = (msg) => { const e = body.querySelector('.form-err'); e.textContent = msg; e.style.display = ''; return false; };
  const actions = [{ label: 'キャンセル', value: false }];
  if (ex) actions.push({ label: '削除', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value.trim();
    const amount = intOrNull(v('amount')), pr = v('pr') === '' ? null : intOrNull(v('pr')), it = v('in') === '' ? null : intOrNull(v('in'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('date')) || !amount || amount <= 0) return err('日付と返済額（1円以上の整数）を入れてください');
    if ((pr === null) !== (it === null)) return err('元本と利息・手数料は両方入れるか、両方空にしてください');
    if (pr !== null && pr + it !== amount) return err('元本＋利息・手数料が返済額と一致しません');
    await putRow('loan_payments', { ...(ex || { loan_id: loan.id, recurring_id: null, recurring_month: null, deleted_at: null, source: 'manual' }), date: v('date'), amount, account_id: v('acc'), principal_part: pr, interest_part: it, memo: v('memo') || null });
    return true;
  } });
  const r = await modal({ title: `${loan.name}の返済`, body, actions });
  if (r === 'del') {
    if (!(await confirmDialog('返済の記録を削除', `${jpDate(ex.date)} ${yen(ex.amount)} の返済を削除します。`))) return;
    await deleteRow('loan_payments', ex);
  }
  if (r) { toast(r === 'del' ? '削除しました' : '保存しました'); rerender(c); }
}

async function loanBalanceForm(m, loan, c) {
  const body = h(`<div><p class="small muted">明細などで確認した残高を入れてください（同じ日に記録し直すと上書き）。</p>
    <div class="row"><div class="field" style="flex:1"><label>日付</label><input name="date" type="date" value="${today()}"></div><div class="field" style="flex:1"><label>残高（円）</label><input name="bal" inputmode="numeric" value="${loan.balance ?? ''}"></div></div><p class="small red form-err" style="display:none"></p></div>`);
  const r = await modal({ title: `${loan.name}の残高を記録`, body, actions: [{ label: 'キャンセル', value: false }, { label: '記録', cls: 'btn-primary', value: true, onClick: async () => {
    const date = body.querySelector('[name=date]').value, bal = intOrNull(body.querySelector('[name=bal]').value.trim());
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || bal === null || bal < 0) { const e = body.querySelector('.form-err'); e.textContent = '日付と残高（0以上の整数）を入れてください'; e.style.display = ''; return false; }
    const same = m.loanBals.find((b) => b.loan_id === loan.id && b.date === date);
    await putRow('loan_balances', { ...(same || {}), loan_id: loan.id, date, balance: bal });
    return true;
  } }] });
  if (r) { toast('残高を記録しました'); rerender(c); }
}

async function loanForm(m, c) {
  const body = h(`<div><div class="field"><label>名前</label><input name="name" placeholder="例 〇〇カードローン"></div>
    <div class="row"><div class="field" style="flex:1"><label>借入先の種類</label><select name="lt">${Object.entries(LENDER_TYPES).map(([k, l]) => `<option value="${k}">${l}</option>`).join('')}</select></div><div class="field" style="flex:1"><label>区分</label><select name="scope"><option value="personal">個人</option><option value="business">事業</option></select></div></div>
    <div class="row"><div class="field" style="flex:1"><label>借りた金額（円）</label><input name="pr" inputmode="numeric"></div><div class="field" style="flex:1"><label>今日の残高（円）</label><input name="bal" inputmode="numeric"></div></div>
    <div class="row"><div class="field" style="flex:1"><label>毎月の返済額（任意）</label><input name="mp" inputmode="numeric"></div><div class="field" style="flex:1"><label>返済日（任意・日）</label><input name="pd" inputmode="numeric"></div></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  const r = await modal({ title: '借入を追加', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`).value.trim();
    const e = body.querySelector('.form-err'); const err = (s) => { e.textContent = s; e.style.display = ''; return false; };
    const pr = intOrNull(v('pr')), bal = intOrNull(v('bal')), mp = v('mp') === '' ? null : intOrNull(v('mp')), pd = v('pd') === '' ? null : intOrNull(v('pd'));
    if (!v('name')) return err('名前を入れてください');
    if (!pr || pr <= 0 || bal === null || bal < 0) return err('借りた金額と今日の残高を整数で入れてください');
    if (pd !== null && (pd < 1 || pd > 31)) return err('返済日は1〜31で入れてください');
    const loan = await putRow('loans', { name: v('name'), lender_type: v('lt'), scope: v('scope'), purpose: null, borrowed_on: null, principal: pr, opening_balance: bal, opening_date: today(), annual_rate_bp: null, rate_basis: 'unknown', monthly_payment: mp, payment_day: pd, closed_on: null, archived_at: null });
    await putRow('loan_balances', { loan_id: loan.id, date: today(), balance: bal });
    return true;
  } }] });
  if (r) { toast('借入を追加しました'); rerender(c); }
}

// ホーム用：今月の収支と資産のまとめ（記録が無ければ null）
export async function moneyHomeData() {
  const m = await loadMoney();
  if (!m.accounts.length && !m.tx.length) return null;
  const ym = today().slice(0, 7);
  return { month: monthSummary(m, ym), accounts: accountsAt(m), loans: loansAt(m) };
}
export { budgetsFor };

// ---------- 毎月の決まった収支（REBUILD の recurring_items。自動では記録せず、本人が「記録する」を押した分だけ記録する） ----------
const RC_KINDS = { expense: '支出', income: '収入', transfer: '振替（貯金など）', loan_payment: '借入の返済' };
const dueIn = (ym, day) => { const [y, mo] = ym.split('-').map(Number); const last = new Date(y, mo, 0).getDate(); return `${ym}-${String(Math.min(day, last)).padStart(2, '0')}`; };
async function recurringCard(card, m, ym) {
  const items = (await rows('recurring_items')).filter((r) => !r.archived_at).sort((a, b) => a.day_of_month - b.day_of_month);
  const done = new Set([...m.tx, ...m.payments].filter((x) => x.recurring_id && x.recurring_month === ym).map((x) => x.recurring_id));
  const t = today();
  const list = items.map((r) => ({ r, d: dueIn(ym, r.day_of_month) })).filter(({ r, d }) => d >= r.starts_on && (!r.ends_on || d <= r.ends_on));
  card.innerHTML = `<h2><span>毎月の決まった収支（${ymLabel(ym)}）</span><button class="btn btn-sm" data-a="new">＋ 追加</button></h2>
    ${list.length ? '<div class="list"></div>' : `<p class="muted small">${items.length ? 'この月に当てはまる項目はありません。' : '給料・家賃・貯金の振替・返済など、毎月決まった収支を登録しておくと、その日に「記録する」だけで済みます。'}</p>`}
    <p class="small muted" style="margin:8px 0 0">自動では記録しません。実際に入金・支払いがあったら「記録する」を押してください（金額や日付は変えられます）。</p>`;
  card.querySelector('[data-a=new]').onclick = () => recurringForm(m, null);
  const ul = card.querySelector('.list');
  for (const { r, d } of list) {
    const st = done.has(r.id) ? ['記録済み', 'badge-real'] : d <= t ? ['確認待ち', 'badge-todo'] : ['予定', ''];
    const li = h(`<div class="li"><div class="grow" data-a="edit" style="cursor:pointer"><div class="t">${esc(r.label)}　${yen(r.amount)}</div><div class="s">${esc(RC_KINDS[r.kind] || r.kind)}・${jpDate(d)}</div></div>
      <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;flex:0 0 auto"><span class="badge ${st[1]}">${st[0]}</span>${done.has(r.id) ? '' : '<button class="btn btn-sm btn-primary" data-a="rec">記録する</button>'}</div></div>`);
    li.querySelector('[data-a=edit]').onclick = () => recurringForm(m, r);
    li.querySelector('[data-a=rec]')?.addEventListener('click', () => confirmRecurring(m, r, ym, d));
    ul.appendChild(li);
  }
}

async function confirmRecurring(m, r, ym, due) {
  const accs = activeAccounts(m);
  if (!accs.length) { toast('先に「口座・残高」で口座を追加してください', 'err'); return; }
  const isLoan = r.kind === 'loan_payment';
  const body = h(`<div>
    <p class="small muted" style="margin-top:0">${esc(r.label)}（${esc(RC_KINDS[r.kind] || r.kind)}）を${ymLabel(ym)}分として記録します。</p>
    <div class="row"><div class="field" style="flex:1"><label>日付</label><input name="date" type="date" value="${esc(due <= today() ? due : today())}"></div><div class="field" style="flex:1"><label>金額（円）</label><input name="amount" inputmode="numeric" value="${r.amount}"></div></div>
    <div class="field"><label>${r.kind === 'income' ? '入金した口座' : r.kind === 'transfer' ? '移動元の口座' : '支払った口座'}</label><select name="acc">${opts(accs, r.account_id, r.account_id ? '' : '選んでください')}</select></div>
    ${isLoan ? '<div class="row"><div class="field" style="flex:1"><label>うち元本（任意）</label><input name="pr" inputmode="numeric"></div><div class="field" style="flex:1"><label>うち利息（任意）</label><input name="it" inputmode="numeric"></div></div><p class="small muted">元本・利息が分からなければ空欄のままで大丈夫です（その場合、借入残高は減らしません）。</p>' : ''}
    <p class="small red form-err" style="display:none"></p></div>`);
  const err = (msg) => { const e = body.querySelector('.form-err'); e.textContent = msg; e.style.display = ''; return false; };
  const r2 = await modal({ title: '決まった収支を記録', body, actions: [{ label: 'キャンセル', value: false }, { label: '記録する', cls: 'btn-primary', value: true, onClick: async () => {
    const v = (n) => body.querySelector(`[name=${n}]`)?.value ?? '';
    const amount = intOrNull(v('amount'));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('date'))) return err('日付を入れてください');
    if (!amount || amount <= 0) return err('金額は1円以上の整数で入れてください');
    if (!v('acc')) return err('口座を選んでください（口座は推測しません）');
    if (r.kind === 'transfer' && v('acc') === r.to_account_id) return err('移動元と移動先が同じ口座です');
    const fresh = (await rows(isLoan ? 'loan_payments' : 'money_tx')).some((x) => x.recurring_id === r.id && x.recurring_month === ym);
    if (fresh) return err('この月の分はもう記録されています');
    if (isLoan) {
      const pr = v('pr') === '' ? null : intOrNull(v('pr')), it = v('it') === '' ? null : intOrNull(v('it'));
      if ((pr !== null || it !== null) && (pr ?? 0) + (it ?? 0) !== amount) return err('元本と利息の合計を金額と同じにしてください');
      await putRow('loan_payments', { loan_id: r.loan_id, date: v('date'), amount, principal_part: pr, interest_part: it, account_id: v('acc'), recurring_id: r.id, recurring_month: ym, memo: r.label, deleted_at: null, source: 'recurring' });
    } else {
      await putRow('money_tx', { date: v('date'), type: r.kind, amount, account_id: v('acc'), to_account_id: r.kind === 'transfer' ? r.to_account_id : null, category_id: r.kind === 'transfer' ? null : r.category_id,
        recurring_id: r.id, recurring_month: ym, wish_id: null, memo: r.label, deleted_at: null, source: 'recurring' });
    }
    return true;
  } }] });
  if (r2) { toast('記録しました'); rerender(); }
}

async function recurringForm(m, ex) {
  const accs = activeAccounts(m), loans = m.loans.filter((l) => !l.archived_at);
  const cats = (k) => m.categories.filter((x) => x.kind === k && !x.archived_at);
  const r = ex || { label: '', kind: 'expense', amount: '', day_of_month: 25, category_id: '', account_id: '', to_account_id: '', loan_id: '', starts_on: today(), ends_on: '' };
  const body = h(`<div>
    <div class="field"><label>名前（例：給料、家賃、貯金の振替）</label><input name="label" maxlength="40" value="${esc(r.label)}"></div>
    <div class="row"><div class="field" style="flex:1"><label>種類</label><select name="kind">${Object.entries(RC_KINDS).map(([k, l]) => `<option value="${k}" ${k === r.kind ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field" style="flex:1"><label>毎月の日（31＝月末）</label><input name="day" type="number" min="1" max="31" inputmode="numeric" value="${r.day_of_month}"></div></div>
    <div class="field"><label>金額（円）</label><input name="amount" inputmode="numeric" value="${esc(r.amount)}"></div>
    <div class="field f-cat"><label>カテゴリ</label><select name="cat"></select></div>
    <div class="field"><label class="l-acc">口座（任意）</label><select name="acc">${opts(accs, r.account_id, '記録するときに選ぶ')}</select></div>
    <div class="field f-to"><label>移動先の口座</label><select name="to">${opts(accs, r.to_account_id, '選んでください')}</select></div>
    <div class="field f-loan"><label>返済する借入</label><select name="loan">${opts(loans, r.loan_id, '選んでください')}</select></div>
    <div class="row"><div class="field" style="flex:1"><label>開始日</label><input name="start" type="date" value="${esc(r.starts_on)}"></div><div class="field" style="flex:1"><label>終了日（任意）</label><input name="end" type="date" value="${esc(r.ends_on || '')}"></div></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  const v = (n) => body.querySelector(`[name=${n}]`).value;
  const sync = () => {
    const k = v('kind');
    body.querySelector('.f-cat').style.display = ['expense', 'income'].includes(k) ? '' : 'none';
    body.querySelector('.f-to').style.display = k === 'transfer' ? '' : 'none';
    body.querySelector('.f-loan').style.display = k === 'loan_payment' ? '' : 'none';
    const list = cats(k === 'income' ? 'income' : 'expense');
    body.querySelector('[name=cat]').innerHTML = opts(list, r.category_id, 'カテゴリを選ぶ');
  };
  body.querySelector('[name=kind]').onchange = sync; sync();
  const err = (msg) => { const e = body.querySelector('.form-err'); e.textContent = msg; e.style.display = ''; return false; };
  const actions = [{ label: 'キャンセル', value: false }];
  if (ex) actions.push({ label: 'やめる', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    const k = v('kind'), amount = intOrNull(v('amount')), day = Number(v('day'));
    if (!v('label').trim()) return err('名前を入れてください');
    if (!amount || amount <= 0) return err('金額は1円以上の整数で入れてください');
    if (!(Number.isInteger(day) && day >= 1 && day <= 31)) return err('毎月の日は1〜31で入れてください');
    if (['expense', 'income'].includes(k) && !v('cat')) return err('カテゴリを選んでください');
    if (k === 'transfer' && (!v('acc') || !v('to') || v('acc') === v('to'))) return err('振替は移動元と移動先に別々の口座を選んでください');
    if (k === 'loan_payment' && !v('loan')) return err('返済する借入を選んでください');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(v('start'))) return err('開始日を入れてください');
    if (v('end') && v('end') < v('start')) return err('終了日は開始日より後にしてください');
    await putRow('recurring_items', { archived_at: null, ...(ex || {}), label: v('label').trim(), kind: k, amount, day_of_month: day,
      category_id: ['expense', 'income'].includes(k) ? v('cat') : null, account_id: v('acc') || null, to_account_id: k === 'transfer' ? v('to') : null,
      loan_id: k === 'loan_payment' ? v('loan') : null, starts_on: v('start'), ends_on: v('end') || null });
    return true;
  } });
  const res = await modal({ title: ex ? '決まった収支を編集' : '決まった収支を追加', body, actions });
  if (res === 'del') {
    if (!(await confirmDialog('この項目をやめる', `「${ex.label}」を一覧から外します。これまでに記録した収支は残ります。`, 'やめる'))) return;
    await putRow('recurring_items', { ...ex, archived_at: new Date().toISOString() }); toast('一覧から外しました'); rerender(); return;
  }
  if (res) { toast('保存しました'); rerender(); }
}
