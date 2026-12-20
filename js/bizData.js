// 人生再構築 — 事業管理のデータ（読み書きと計算）
// 保存先は REBUILD から取り込んだ記録と同じ「rebuild」ストア。表名・列名は REBUILD（BUSINESS OS）と同じにする。
// → 取り込んだ記録と新しく入れた記録が同じ場所・同じ形で1本になる（二重管理しない）。
//   businesses（事業）/ business_goals（月の目標）/ biz_items（商品・仕入・販売）/ biz_tx（経費・商品以外の売上）
//   fund_transfers（事業資金の移動、表示のみ）/ categories（kind biz_expense・biz_sales・biz_item）
//   meeting_notes（面談の内容と気づき。予定は時間管理の settings 'meetings' が正。meeting_id で紐付け）
//   tasks・learning_logs は domain_code 'BUSINESS' の行を事業のものとして扱う
// 削除は REBUILD と同じく deleted_at を入れるだけ（記録そのものは消さない）。
import * as db from './db.js';
import * as rb from './rebuild.js';

export const nowIso = () => new Date().toISOString();

// 保存・削除は共通関数（js/rebuild.js）を使う。削除は deleted_at を入れるだけ（記録は消さず、元に戻せる）
export const saveRow = (table, row) => rb.saveRow(table, row);
export const removeRow = (table, row) => rb.saveRow(table, { ...row, deleted_at: nowIso() });

export const STATUS_JP = { stock: '保管中', listed: '出品中', sold: '販売済み', discarded: '廃棄' };
export const BIZ_STATUS_JP = { preparing: '準備中', active: '運営中', paused: '休止中', closed: '終了' };
export const DEFAULT_EXPENSE_CATS = ['仕入関連費用', '送料', '販売手数料', '梱包資材', '広告費', '通信費', 'システム利用料', 'その他'];

const n0 = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
export const yen = (v) => (v === null || v === undefined || !Number.isFinite(Number(v)) ? '—' : `${Number(v) < 0 ? '−' : ''}¥${Math.abs(Math.round(Number(v))).toLocaleString('ja-JP')}`);
export const yenShort = (v) => { const a = Math.abs(v); const s = v < 0 ? '−' : ''; return a >= 10000 ? `${s}${(a / 10000).toFixed(a >= 100000 ? 0 : 1)}万円` : `${s}${Math.round(a).toLocaleString('ja-JP')}円`; };

// 商品の仕入原価（仕入値＋仕入送料＋その他仕入費）— REBUILD の costOf と同じ
export const costOf = (i) => n0(i.purchase_price) + n0(i.purchase_shipping) + n0(i.purchase_other);
// 販売1件の利益（販売価格−手数料−送料−その他販売費−仕入原価）
export const itemProfit = (i) => n0(i.sale_price) - n0(i.sales_fee) - n0(i.shipping_fee) - n0(i.sale_other) - costOf(i);
export const inStock = (i) => i.status === 'stock' || i.status === 'listed';

// 事業管理で使う記録をまとめて読む
export async function loadBiz() {
  const [businesses, goals, items, txs, transfers, cats, notes, tasks, learning, bizLogs, meetings] = await Promise.all([
    rb.rows('businesses'), rb.rows('business_goals'), rb.rows('biz_items'), rb.rows('biz_tx'), rb.rows('fund_transfers'), rb.rows('categories'),
    rb.rows('meeting_notes'), rb.rows('tasks'), rb.rows('learning_logs'), db.getSetting('bizLogs', []), db.getSetting('meetings', []),
  ]);
  const bizList = businesses.filter((b) => !b.archived_at).sort((a, b) => n0(a.sort) - n0(b.sort) || String(a.created_at).localeCompare(String(b.created_at)));
  // 事業が未設定の行は最初の運営中の事業のもの（REBUILD の扱いと同じ）
  const first = (bizList.find((b) => b.status === 'active') || bizList[0])?.id || null;
  const bizOf = (r) => r.business_id || first;
  const catName = Object.fromEntries(cats.map((c) => [c.id, c.name]));
  return {
    businesses: bizList, goals, items, txs, transfers, cats: cats.filter((c) => !c.archived_at), catName, bizOf, first,
    notes, tasks: tasks.filter((t) => t.domain_code === 'BUSINESS'), learning: learning.filter((l) => l.domain_code === 'BUSINESS'),
    bizLogs, meetings,
  };
}

// 選んだ事業だけに絞る（bizId が null なら全部）
export function scope(d, bizId) {
  const f = (r) => !bizId || d.bizOf(r) === bizId;
  return { items: d.items.filter(f), txs: d.txs.filter(f), goals: d.goals.filter((g) => !bizId || g.business_id === bizId) };
}

const inMonth = (date, month) => !!date && date.slice(0, 7) === month;

// 月の集計。売上＝販売した商品の販売価格＋商品以外の売上。利益＝販売の利益合計＋商品以外の売上−経費（初期費用は別枠）
export function monthSummary(s, month) {
  const sold = s.items.filter((i) => i.status === 'sold' && inMonth(i.sold_on, month));
  const tx = s.txs.filter((t) => inMonth(t.date, month));
  const unlinked = tx.filter((t) => t.type === 'sales_unlinked').reduce((a, t) => a + n0(t.amount), 0);
  const expRows = tx.filter((t) => t.type === 'expense' && !Number(t.is_initial));
  const expense = expRows.reduce((a, t) => a + n0(t.amount), 0);
  const initial = tx.filter((t) => t.type === 'expense' && Number(t.is_initial)).reduce((a, t) => a + n0(t.amount), 0);
  const itemSales = sold.reduce((a, i) => a + n0(i.sale_price), 0);
  const itemFees = sold.reduce((a, i) => a + n0(i.sales_fee) + n0(i.shipping_fee) + n0(i.sale_other), 0);
  const itemCost = sold.reduce((a, i) => a + costOf(i), 0);
  const purchased = s.items.filter((i) => inMonth(i.purchased_on, month));
  return {
    month, soldCount: sold.length, sales: itemSales + unlinked, itemSales, unlinked, itemFees, itemCost, expense, initial,
    profit: itemSales - itemFees - itemCost + unlinked - expense,
    purchaseCount: purchased.length, purchaseAmount: purchased.reduce((a, i) => a + costOf(i), 0),
    costMissing: sold.filter((i) => i.purchase_price === null || i.purchase_price === undefined).length,
    hasData: sold.length + tx.length + purchased.length > 0, hasPL: sold.length + tx.length > 0,
  };
}

// その月の目標（その月の行が無ければ、それより前で一番新しい月の目標を使う — REBUILD と同じ）
export function goalFor(goals, bizId, month) {
  const m1 = `${month}-01`;
  const list = goals.filter((g) => g.business_id === bizId && g.month <= m1).sort((a, b) => b.month.localeCompare(a.month));
  return list[0] || null;
}

export function inventory(items) {
  const inv = items.filter(inStock);
  return {
    count: inv.length, amount: inv.reduce((a, i) => a + costOf(i), 0),
    stock: inv.filter((i) => i.status === 'stock').length, listed: inv.filter((i) => i.status === 'listed').length,
    planned: inv.reduce((a, i) => a + n0(i.planned_price), 0), unplanned: inv.filter((i) => i.planned_price == null).length,
  };
}

export const ymAdd = (ym, k) => { const [y, m] = ym.split('-').map(Number); const d = new Date(y, m - 1 + k, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const ymJp = (ym) => `${Number(ym.slice(0, 4))}年${Number(ym.slice(5, 7))}月`;

// 分類（カテゴリ）。無ければ REBUILD と同じ id・名前で作る（同じ名前は作り直さない）
export async function ensureCategory(d, kind, name) {
  const found = d.cats.find((c) => c.kind === kind && c.name === name);
  if (found) return found.id;
  const di = DEFAULT_EXPENSE_CATS.indexOf(name);
  const row = await saveRow('categories', { ...(kind === 'biz_expense' && di >= 0 ? { id: `bizexp-0${di + 1}` } : {}), kind, name, domain_code: 'BUSINESS', sort: di >= 0 ? di + 1 : 99, archived_at: null });
  d.cats.push(row); d.catName[row.id] = row.name;
  return row.id;
}
