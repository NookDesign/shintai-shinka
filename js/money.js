// 人生再構築 — お金・資産管理の計算（REBUILD と同じ数え方。記録は rebuild ストアの表をそのまま使う）
//  - 収入は＋、支出は−、振替は自分の口座どうしの移動（収入にも支出にも数えない）
//  - 借入（loan_draws）：口座のお金も借金も同じ額だけ増える（収入ではない）
//  - 返済（loan_payments）：口座から出ていく。借金が減るのは元本の分だけ。内訳が未入力の返済は借金を減らさない（推測しない）
//  - 口座残高＝その日以前で最後に記録した残高＋その後の動き。残高を一度も記録していない口座は「記録なし」で合計に入れない（0にしない）
//  - 今月の収支：その月の収入記録が100%。支出＝支出記録＋借入の返済。振替・借入は入れない。事業用口座の記録は入れない
import { rows } from './rebuild.js';
import { today } from './util.js';

export const ACCOUNT_TYPES = { cash: '現金', bank: '銀行', saving: '貯金', investment: '投資', other: 'その他' };
export const LENDER_TYPES = { consumer_finance: '消費者金融', bank: '銀行', card: 'カード', family: '家族', other: 'その他' };
export const TX_TYPES = { income: '収入', expense: '支出', transfer: '振替' };

const nf = new Intl.NumberFormat('ja-JP');
export const yen = (n) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n < 0 ? '−' : ''}${nf.format(Math.abs(Math.round(n)))}円`);
export const man = (v) => (Math.abs(v) >= 1000000 ? `${Math.round(v / 10000).toLocaleString('ja-JP')}万` : Math.abs(v) >= 10000 ? `${(v / 10000).toFixed(1)}万` : String(Math.round(v)));

export async function loadMoney() {
  const [accounts, tx, categories, payments, draws, transfers, snaps, loans, loanBals, budgets, plans, bizTx] = await Promise.all([
    rows('accounts'), rows('money_tx'), rows('categories'), rows('loan_payments'), rows('loan_draws'), rows('fund_transfers'),
    rows('asset_snapshots'), rows('loans'), rows('loan_balances'), rows('budgets'), rows('monthly_plans'), rows('biz_tx'),
  ]);
  // 事業経費のための資金移動（id が ft-＋事業取引id）は、その取引が残っている間だけ数える（REBUILD と同じ）
  const liveBiz = new Set(bizTx.map((b) => b.id));
  const liveTransfers = transfers.filter((t) => !String(t.id).startsWith('ft-') || liveBiz.has(String(t.id).slice(3)));
  return { accounts, tx, categories, payments, draws, transfers: liveTransfers, snaps, loans, loanBals, budgets, plans,
    catMap: Object.fromEntries(categories.map((c) => [c.id, c])), accMap: Object.fromEntries(accounts.map((a) => [a.id, a])) };
}

// 口座ごとのお金の動き（日付・増減）
function flows(m) {
  const out = [];
  for (const t of m.tx) {
    out.push({ acc: t.account_id, date: t.date, delta: t.type === 'income' ? t.amount : -t.amount });
    if (t.type === 'transfer' && t.to_account_id) out.push({ acc: t.to_account_id, date: t.date, delta: t.amount });
  }
  for (const p of m.payments) out.push({ acc: p.account_id, date: p.date, delta: -p.amount });
  for (const d of m.draws) out.push({ acc: d.account_id, date: d.date, delta: d.amount });
  for (const f of m.transfers) {
    if (f.from_kind === 'personal') out.push({ acc: f.from_account_id, date: f.date, delta: -f.amount });
    else if (f.to_kind === 'personal') out.push({ acc: f.to_account_id, date: f.date, delta: f.amount });
  }
  return out;
}

// ある日（その日の終わり）の口座残高
export function accountsAt(m, day = today()) {
  const fl = flows(m);
  const list = m.accounts.filter((a) => !a.archived_at).sort((a, b) => (a.sort || 0) - (b.sort || 0) || String(a.name).localeCompare(b.name)).map((a) => {
    const snap = m.snaps.filter((s) => s.account_id === a.id && s.date <= day).sort((x, y) => y.date.localeCompare(x.date))[0];
    const balance = snap ? snap.balance + fl.filter((f) => f.acc === a.id && f.date > snap.date && f.date <= day).reduce((s, f) => s + f.delta, 0) : null;
    return { ...a, snapDate: snap?.date || null, snapBalance: snap?.balance ?? null, balance };
  });
  const rec = list.filter((a) => a.balance !== null);
  const sum = (xs) => xs.reduce((s, a) => s + a.balance, 0);
  const savingsAcc = list.filter((a) => a.is_savings === 1);
  return {
    list, total: sum(rec),
    personal: sum(rec.filter((a) => a.is_business !== 1)),
    cash: sum(rec.filter((a) => ['cash', 'bank', 'saving'].includes(a.type))),
    investment: sum(rec.filter((a) => a.type === 'investment')),
    notRecorded: list.filter((a) => a.balance === null).map((a) => a.name),
    savings: savingsAcc.length === 0 || savingsAcc.some((a) => a.balance === null) ? null : sum(savingsAcc),
    savingsSet: savingsAcc.length > 0,
  };
}

// ある日の借入残高
export function loansAt(m, day = today()) {
  const list = m.loans.filter((l) => !l.archived_at).map((l) => {
    const base = m.loanBals.filter((b) => b.loan_id === l.id && b.date <= day).sort((x, y) => y.date.localeCompare(x.date))[0];
    if (!base) return { ...l, balance: null, baseDate: null, pending: false };
    const draws = m.draws.filter((d) => d.loan_id === l.id && d.date > base.date && d.date <= day).reduce((s, d) => s + d.amount, 0);
    const after = m.payments.filter((p) => p.loan_id === l.id && p.date > base.date && p.date <= day);
    const principal = after.filter((p) => p.principal_part != null).reduce((s, p) => s + p.principal_part, 0);
    return { ...l, balance: base.balance + draws - principal, baseDate: base.date, baseBalance: base.balance, pending: after.some((p) => p.principal_part == null) };
  }).sort((a, b) => (a.lender_type === 'family') - (b.lender_type === 'family') || String(a.name).localeCompare(b.name));
  const counted = list.filter((l) => l.balance !== null);
  return { list, total: counted.reduce((s, l) => s + l.balance, 0), pending: list.some((l) => l.pending), notRecorded: list.filter((l) => l.balance === null).map((l) => l.name) };
}

const monthEnd = (ym) => { const [y, mo] = ym.split('-').map(Number); return `${ym}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`; };
export const shiftMonth = (ym, n) => { const [y, mo] = ym.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };

// その月（カレンダー月）の収支。個人の口座だけ
export function monthSummary(m, ym) {
  const from = `${ym}-01`, to = monthEnd(ym);
  const personal = (accId) => m.accMap[accId]?.is_business !== 1;
  const inMonth = (d) => d >= from && d <= to;
  const tx = m.tx.filter((t) => inMonth(t.date) && personal(t.account_id));
  const income = tx.filter((t) => t.type === 'income');
  const expense = tx.filter((t) => t.type === 'expense');
  const pays = m.payments.filter((p) => inMonth(p.date) && personal(p.account_id));
  const sum = (xs) => xs.reduce((s, x) => s + x.amount, 0);
  const inc = sum(income), exp = sum(expense), rep = sum(pays);
  const byCat = {};
  for (const t of expense) {
    const c = m.catMap[t.category_id];
    const name = t.wish_id ? '目標の購入' : c?.name || 'カテゴリなし';
    const k = t.wish_id ? 'wish' : t.category_id || 'none';
    (byCat[k] ||= { name, amount: 0, fixed: c?.cost_type === 'fixed' }).amount += t.amount;
  }
  if (rep) byCat.debt = { name: '借入の返済', amount: rep, fixed: false };
  const fixed = expense.filter((t) => m.catMap[t.category_id]?.cost_type === 'fixed').reduce((s, t) => s + t.amount, 0);
  const spend = exp + rep;
  const pct = (v) => (inc > 0 ? Math.round((v / inc) * 10000) / 100 : null);
  const plan = m.plans.filter((p) => p.effective_month <= from).sort((a, b) => b.effective_month.localeCompare(a.effective_month))[0] || null;
  return {
    ym, from, to, income: inc, expense: exp, repayment: rep, spend, fixed, variable: exp - fixed, left: inc - spend,
    spendPct: pct(spend), leftPct: inc > 0 ? Math.round((100 - pct(spend)) * 100) / 100 : null,
    byCat: Object.values(byCat).sort((a, b) => b.amount - a.amount), count: tx.length + pays.length, plan,
  };
}

// 月末ごとの資産・借入・純資産（直近 n か月。残高を記録した口座だけ）
export function history(m, months = 12) {
  const now = today().slice(0, 7), out = [];
  for (let i = months - 1; i >= 0; i--) {
    const ym = shiftMonth(now, -i), day = i === 0 ? today() : monthEnd(ym);
    const a = accountsAt(m, day), l = loansAt(m, day);
    const anyAcc = a.list.some((x) => x.balance !== null);
    out.push({ ym, date: day, assets: anyAcc ? a.total : null, savings: a.savings, debt: l.list.some((x) => x.balance !== null) ? l.total : null, net: anyAcc ? a.total - l.total : null });
  }
  return out;
}

// 支出カテゴリの予算（その月に有効な最新の設定）
export function budgetsFor(m, ym) {
  const month = `${ym}-01`, latest = {};
  for (const b of m.budgets) if (b.month <= month && (!latest[b.category_id] || latest[b.category_id].month < b.month)) latest[b.category_id] = b;
  return latest;
}

