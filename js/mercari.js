// 自己投資 — メルカリ管理のロジック（画面なし・計算だけ）
// 商品は事業管理と同じ表 biz_items に保存する（売上・利益・在庫は事業管理の集計にそのまま入る＝二重計上しない）。
// メルカリ用に足す列（既存の列は変えない）:
//   mgmt_no '001'〜（共通キー・重複不可）, mercari_id 'm123…', mercari_url, m_status（下の M_STATUS）,
//   current_price（現在の出品価格）, ship_plan（予定送料）, sale_other（その他経費）, description, photo（縮小JPEG）, photo_count,
//   price_log [{at, price}]（価格の変更履歴）, stats [{at, views, likes, searches}]（本人が入力した数値と入力日時）
// 自動取得はしない（公式APIなし・規約・iOSの制約）。入力された値だけを使い、無い値は「未入力」として扱う。
import * as db from './db.js';
import { costOf } from './bizData.js';
import { dayOf } from './util.js';

export const M_STATUS = { preparing: '出品準備中', listed: '出品中', trading: '取引中', sold: '売却済み', stopped: '出品停止' };
export const M_ORDER = ['preparing', 'listed', 'trading', 'sold', 'stopped'];
// メルカリの状態 → 事業管理の状態（売上の計上は事業管理の規則のまま：売れた日の月に計上）
export const BIZ_OF = { preparing: 'stock', listed: 'listed', trading: 'sold', sold: 'sold', stopped: 'stock' };

export const DEFAULT_PREFS = { feeRate: 10, minProfit: 0, statsDays: 3, unsoldDays: 30 };
export async function getPrefs() { return { ...DEFAULT_PREFS, ...((await db.getSetting('mercariPrefs', null)) || {}) }; }
export const setPrefs = (p) => db.setSetting('mercariPrefs', p);

const n = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const n0 = (v) => n(v) ?? 0;

export const isMercari = (i) => !!(i.mgmt_no || i.mercari_id || i.m_status);

// 事業管理の画面で状態が変わった場合もずれないように、事業管理の status と合わせて決める
export function mStatus(i) {
  const m = i.m_status;
  if (i.status === 'sold') return m === 'trading' ? 'trading' : 'sold';
  if (i.status === 'listed') return 'listed';
  if (i.status === 'discarded') return 'stopped';
  return m === 'stopped' ? 'stopped' : 'preparing';
}

// URL・共有テキストから商品IDを取り出す（jp.mercari.com/item/m12345678901 など）
export function parseMercari(text) {
  const s = String(text || '');
  const u = s.match(/https?:\/\/(?:jp\.)?mercari\.com\/(?:[a-z-]+\/)*item\/([A-Za-z0-9]+)/) || s.match(/https?:\/\/item\.mercari\.com\/[a-z]+\/([A-Za-z0-9]+)/);
  const id = u ? u[1] : (s.match(/\b(m\d{8,14})\b/) || [])[1];
  if (!id) return null;
  return { id, url: `https://jp.mercari.com/item/${id}` };
}

// 共有テキスト（メルカリアプリの「共有」→コピー）から読み取れる範囲だけ取り出す。読み取れない項目は null（推測しない）
export function parseShareText(text) {
  const base = parseMercari(text);
  if (!base) return null;
  let rest = String(text).replace(/https?:\/\/\S+/g, ' ');
  const pm = rest.match(/[¥￥]\s?([\d,]{3,9})/);
  const price = pm ? Number(pm[1].replace(/,/g, '')) : null;
  rest = rest.replace(/[¥￥]\s?[\d,]{3,9}/g, ' ').replace(/\s*by\s*メルカリ/gi, ' ').replace(/#?メルカリ(で(お得に)?(チェック|見つけ)[^\s]*)?|をメルカリでチェック[!！]?|メルカリShops?/g, ' ')
    .replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim().replace(/^[「『【]|[」』】]$/g, '').trim();
  const name = rest.length >= 2 && rest.length <= 100 ? rest : null;
  return { ...base, name, price: Number.isFinite(price) && price >= 300 ? price : null };
}
// メルカリの商品画像（公開されているメイン写真）。保存はせず表示だけに使う
export const photoUrl = (i) => (i.mercari_id ? `https://static.mercdn.net/item/detail/orig/photos/${i.mercari_id}_1.jpg` : null);
// 前回入力との差（増減）。2回以上入力がないと null
export function statsDelta(i) {
  const L = Array.isArray(i.stats) ? i.stats : [];
  if (L.length < 2) return null;
  const a = L[L.length - 2], b = L[L.length - 1];
  const df = (k) => (a[k] != null && b[k] != null ? b[k] - a[k] : null);
  return { views: df('views'), likes: df('likes'), searches: df('searches'), from: a.at, to: b.at };
}

// 管理番号：001 から始まる連番。削除した商品の番号も使い回さない
export function nextMgmtNo(allItems) {
  const max = allItems.reduce((a, i) => Math.max(a, /^\d+$/.test(i.mgmt_no || '') ? Number(i.mgmt_no) : 0), 0);
  return String(max + 1).padStart(3, '0');
}
export const normNo = (v) => { const s = String(v || '').trim(); return /^\d{1,6}$/.test(s) ? s.padStart(3, '0') : null; };
export const noTaken = (allItems, no, selfId) => allItems.some((i) => i.mgmt_no === no && i.id !== selfId);

export const feeOf = (price, rate) => Math.floor((n0(price) * rate) / 100);
export const priceOf = (i) => n(i.sale_price) ?? n(i.current_price) ?? n(i.planned_price);

// 利益の内訳。complete=false の時は「正確な利益」として表示しない
//   売れた商品：販売価格・手数料・送料は実績。まだ売れていない商品：現在価格で売れた場合の見込み（予測）
export function profitInfo(i, prefs, overridePrice = null) {
  const sold = mStatus(i) === 'trading' || mStatus(i) === 'sold';
  const price = overridePrice != null ? overridePrice : sold ? n(i.sale_price) : n(i.current_price) ?? n(i.planned_price);
  const missing = [];
  if (price == null) missing.push(sold ? '販売価格' : '出品価格');
  if (n(i.purchase_price) == null) missing.push('仕入れ価格');
  const fee = sold && overridePrice == null && n(i.sales_fee) != null ? n(i.sales_fee) : feeOf(price, prefs.feeRate);
  const shipRaw = sold && overridePrice == null ? n(i.shipping_fee) : n(i.ship_plan) ?? n(i.shipping_fee);
  if (shipRaw == null) missing.push(sold ? '送料' : '予定送料');
  const ship = n0(shipRaw), other = n0(i.sale_other), cost = costOf(i);
  const profit = price == null ? null : price - fee - ship - other - cost;
  return { price, fee, ship, other, cost, profit, rate: profit != null && price > 0 ? (profit / price) * 100 : null, complete: !missing.length, missing, kind: sold && overridePrice == null ? 'real' : 'pred' };
}

export const latestStats = (i) => (Array.isArray(i.stats) && i.stats.length ? i.stats[i.stats.length - 1] : null);
// 数値を追加。前回と同じなら追加しない（無駄な重複登録をしない）
export function addStats(i, vals, at = new Date().toISOString()) {
  const v = { views: n(vals.views), likes: n(vals.likes), searches: n(vals.searches) };
  if (v.views == null && v.likes == null && v.searches == null) return null;
  const last = latestStats(i);
  if (last && (last.views ?? null) === v.views && (last.likes ?? null) === v.likes && (last.searches ?? null) === v.searches) return null;
  return [...(i.stats || []), { at, ...v }];
}
// 価格の変更を履歴に追加（同じ価格なら追加しない）
export function addPrice(i, price, at = new Date().toISOString()) {
  const p = n(price);
  if (p == null) return null;
  const log = Array.isArray(i.price_log) ? i.price_log : [];
  if (log.length && log[log.length - 1].price === p) return null;
  return [...log, { at, price: p }];
}

const dayDiff = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
// 出品経過日数（売れた商品は販売までの日数）
export function daysListed(i, t0) {
  if (!i.listed_on) return null;
  const end = (mStatus(i) === 'trading' || mStatus(i) === 'sold') && i.sold_on ? i.sold_on : t0;
  return Math.max(0, dayDiff(i.listed_on, end));
}
export const isSold = (i) => ['trading', 'sold'].includes(mStatus(i));
export const median = (a) => { const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y); if (!s.length) return null; const k = Math.floor(s.length / 2); return s.length % 2 ? s[k] : (s[k - 1] + s[k]) / 2; };

// ── 改善提案（仮説）。断定しない。データが足りなければ「分析できない」と返す ──
export function baseline(items, t0) {
  const rate = (i, k) => { const s = latestStats(i); const d = daysListed(i, t0); return s && s[k] != null && d ? s[k] / d : null; };
  const pool = items.filter((i) => latestStats(i) && i.listed_on);
  return {
    n: pool.length,
    viewsPerDay: median(pool.map((i) => rate(i, 'views'))),
    searchesPerDay: median(pool.map((i) => rate(i, 'searches'))),
    likeRate: median(pool.map((i) => { const s = latestStats(i); return s.views > 0 && s.likes != null ? s.likes / s.views : null; })),
  };
}
export function diagnose(i, base, t0, prefs) {
  const st = mStatus(i);
  if (st !== 'listed') return { state: 'skip', items: [] };
  const s = latestStats(i), d = daysListed(i, t0);
  if (!s) return { state: 'nodata', reason: '閲覧数・いいね数が未入力のため分析できません', items: [] };
  if (d == null) return { state: 'nodata', reason: '出品日が未入力のため分析できません', items: [] };
  if (d < 3) return { state: 'early', reason: `出品から${d}日のため、まだ判断できません（3日以上で分析）`, items: [] };
  const out = [];
  const enough = base.n >= 5;
  const ref = enough ? `あなたの出品${base.n}件の中央値との比較` : '一般的な目安との比較（比較できる商品が5件未満）';
  const vpd = s.views != null ? s.views / d : null;
  if (s.searches != null && enough && base.searchesPerDay != null && s.searches / d < base.searchesPerDay * 0.5) {
    out.push({ key: 'search', title: '検索に表示される回数が少ない', hint: 'タイトルのキーワード・ブランド名の表記・カテゴリーの選び方を見直す', basis: `検索 ${s.searches}回／${d}日（${ref}）` });
  } else if (s.searches == null && vpd != null && enough && base.viewsPerDay != null && vpd < base.viewsPerDay * 0.5) {
    out.push({ key: 'search', title: '閲覧が少ない（検索で見つかっていない可能性）', hint: 'タイトルのキーワード・ブランド名・カテゴリーを見直す（検索数が未入力のため推測）', basis: `閲覧 ${s.views}回／${d}日（${ref}）` });
  }
  if (s.searches != null && s.views != null && s.searches >= 20 && s.views / s.searches < 0.1) {
    out.push({ key: 'click', title: '検索には出ているが開かれていない', hint: 'メイン写真・タイトル・価格を見直す', basis: `検索 ${s.searches}回に対して閲覧 ${s.views}回` });
  }
  const lr = s.views > 0 && s.likes != null ? s.likes / s.views : null;
  const lrRef = enough && base.likeRate != null ? base.likeRate * 0.5 : 0.03;
  if (s.views != null && s.views >= 30 && lr != null && lr < lrRef) {
    out.push({ key: 'like', title: '見られているが、いいねが少ない', hint: '写真・説明文・サイズ表記・状態の説明・価格を見直す', basis: `閲覧 ${s.views}回・いいね ${s.likes}（${ref}）` });
  }
  if (s.likes != null && s.likes >= 5 && d >= 14) {
    out.push({ key: 'price', title: 'いいねは多いが売れていない', hint: '価格・送料込み価格・説明文を見直す（値下げ前に下の利益確認を使う）', basis: `いいね ${s.likes}・出品から${d}日` });
  }
  const pi = profitInfo(i, prefs);
  if (!out.length) return { state: 'ok', reason: '目立った問題は見つかりませんでした（入力された数値の範囲で）', items: [], profit: pi };
  return { state: 'issue', items: out, profit: pi };
}

// ── 期間の販売実績 ──
export function periodStats(items, start, end, t0, prefs) {
  const inR = (dt) => !!dt && dt >= start && dt <= end;
  const sold = items.filter((i) => isSold(i) && inR(i.sold_on));
  const listedIn = items.filter((i) => inR(i.listed_on));
  // 期間中に出品していた商品（期間より前に出品・まだ売れていない、または期間中に売れた）
  const active = items.filter((i) => i.listed_on && i.listed_on <= end && (isSold(i) ? i.sold_on >= start : ['listed', 'stopped'].includes(mStatus(i))));
  const pis = sold.map((i) => profitInfo(i, prefs));
  const ok = pis.filter((p) => p.complete);
  const days = sold.map((i) => daysListed(i, t0)).filter((x) => x != null);
  const sales = sold.reduce((a, i) => a + n0(i.sale_price), 0);
  const profit = ok.reduce((a, p) => a + p.profit, 0);
  return {
    listed: listedIn.length, sold: sold.length, active: active.length,
    sellRate: active.length ? (sold.length / active.length) * 100 : null,
    sales, profit, profitCount: ok.length, missingCost: pis.length - ok.length,
    avgPrice: sold.length ? sales / sold.length : null, avgProfit: ok.length ? profit / ok.length : null,
    avgDays: days.length ? days.reduce((a, x) => a + x, 0) / days.length : null,
    soldItems: sold,
  };
}

// ── 売れた商品・売れていない商品の比較 ──
export function compare(items, t0, prefs, catName = {}) {
  const sold = items.filter(isSold);
  const unsold = items.filter((i) => ['listed', 'stopped'].includes(mStatus(i)) && (daysListed(i, t0) ?? 0) >= prefs.unsoldDays);
  const groupBy = (list, f) => { const m = {}; list.forEach((i) => { const k = f(i) || '未入力'; m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const avgOf = (list, f) => { const v = list.map(f).filter((x) => Number.isFinite(x)); return v.length ? v.reduce((a, x) => a + x, 0) / v.length : null; };
  const side = (list) => ({
    count: list.length,
    brand: groupBy(list, (i) => i.brand), category: groupBy(list, (i) => catName[i.category_id]), condition: groupBy(list, (i) => i.condition),
    price: avgOf(list, (i) => priceOf(i)), cost: avgOf(list, (i) => (n(i.purchase_price) == null ? NaN : costOf(i))),
    rate: avgOf(list, (i) => { const p = profitInfo(i, prefs); return p.complete ? p.rate : NaN; }),
    days: avgOf(list, (i) => daysListed(i, t0)), photos: avgOf(list, (i) => n(i.photo_count) ?? NaN),
    titleLen: avgOf(list, (i) => (i.name ? i.name.length : NaN)), descLen: avgOf(list, (i) => (i.description ? i.description.length : NaN)),
  });
  // ブランド・カテゴリーごとの販売率（2件以上あるものだけ）
  const rateBy = (f) => {
    const m = {};
    items.filter((i) => isSold(i) || unsold.includes(i)).forEach((i) => { const k = f(i) || '未入力'; m[k] = m[k] || { k, sold: 0, total: 0 }; m[k].total++; if (isSold(i)) m[k].sold++; });
    return Object.values(m).filter((x) => x.total >= 2).map((x) => ({ ...x, rate: (x.sold / x.total) * 100 })).sort((a, b) => b.rate - a.rate || b.total - a.total);
  };
  return { sold: side(sold), unsold: side(unsold), enough: sold.length >= 5 && unsold.length >= 5, byBrand: rateBy((i) => i.brand), byCat: rateBy((i) => catName[i.category_id]) };
}

// ── 週次・月次レポート（次の行動につながる形にする） ──
export function report(items, start, end, t0, prefs, catName = {}) {
  const ps = periodStats(items, start, end, t0, prefs);
  const top = (list, f) => { const m = {}; list.forEach((i) => { const k = f(i); if (k) m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]).slice(0, 3); };
  const soldFeat = [];
  if (ps.sold) {
    const b = top(ps.soldItems, (i) => i.brand), c = top(ps.soldItems, (i) => catName[i.category_id]);
    if (b.length) soldFeat.push(`ブランド：${b.map(([k, v]) => `${k}（${v}件）`).join('・')}`);
    if (c.length) soldFeat.push(`カテゴリー：${c.map(([k, v]) => `${k}（${v}件）`).join('・')}`);
    if (ps.avgDays != null) soldFeat.push(`出品から販売まで平均 ${ps.avgDays.toFixed(1)}日`);
  }
  const unsold = items.filter((i) => mStatus(i) === 'listed' && (daysListed(i, t0) ?? 0) >= prefs.unsoldDays);
  const unsoldFeat = [];
  if (unsold.length) {
    unsoldFeat.push(`出品から${prefs.unsoldDays}日以上売れていない商品：${unsold.length}点`);
    const b = top(unsold, (i) => i.brand); if (b.length) unsoldFeat.push(`多いブランド：${b.map(([k, v]) => `${k}（${v}点）`).join('・')}`);
    const noLike = unsold.filter((i) => { const s = latestStats(i); return s && s.likes === 0; }).length;
    if (noLike) unsoldFeat.push(`そのうち、いいね0の商品：${noLike}点`);
  }
  const base = baseline(items, t0);
  const diag = items.map((i) => ({ i, r: diagnose(i, base, t0, prefs) }));
  const counts = {};
  diag.forEach(({ r }) => r.items.forEach((x) => { counts[x.title] = counts[x.title] || { n: 0, hint: x.hint }; counts[x.title].n++; }));
  const improve = Object.entries(counts).sort((a, b) => b[1].n - a[1].n).map(([t, v]) => `${t}：${v.n}点 → ${v.hint}`);
  const next = [];
  const stale = items.filter((i) => mStatus(i) === 'listed' && (!latestStats(i) || dayDiff(dayOf(latestStats(i).at), t0) >= prefs.statsDays));
  if (stale.length) next.push(`出品中 ${stale.length}点の閲覧数・いいね数を更新する（${prefs.statsDays}日以上未更新）`);
  const prep = items.filter((i) => mStatus(i) === 'preparing').length;
  if (prep) next.push(`出品準備中の ${prep}点を出品する`);
  const noCost = items.filter((i) => n(i.purchase_price) == null).length;
  if (noCost) next.push(`仕入れ価格が未入力の ${noCost}点を入力する（利益が正しく出せません）`);
  const soldMissing = items.filter((i) => isSold(i) && n(i.purchase_price) != null && !profitInfo(i, prefs).complete).length;
  if (soldMissing) next.push(`売れた商品 ${soldMissing}点の送料など未入力の項目を入れる（純利益が計算できません）`);
  const trading = items.filter((i) => mStatus(i) === 'trading').length;
  if (trading) next.push(`取引中の ${trading}点：取引が終わったら「売却済み」にする`);
  const top3 = diag.filter(({ r }) => r.state === 'issue').slice(0, 3);
  top3.forEach(({ i, r }) => next.push(`No.${i.mgmt_no || '—'} ${i.name}：${r.items[0].hint}`));
  if (!next.length) next.push('今の記録からは、急いで直すべき点は見つかりませんでした。出品数を増やしてデータを貯める');
  // 良かった点（前の同じ長さの期間と比べる。記録が無ければ比べない）
  const len = Math.round((new Date(end) - new Date(start)) / 86400000) + 1;
  const pStart = new Date(start); pStart.setDate(pStart.getDate() - len);
  const pEnd = new Date(start); pEnd.setDate(pEnd.getDate() - 1);
  const f = (x) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
  const prev = periodStats(items, f(pStart), f(pEnd), t0, prefs);
  const good = [];
  if (ps.sold && ps.sold > prev.sold) good.push(`販売数が前の期間より増えた（${prev.sold}点 → ${ps.sold}点）`);
  if (ps.sales > prev.sales && prev.sales > 0) good.push(`売上が前の期間より増えた（+${Math.round(ps.sales - prev.sales).toLocaleString('ja-JP')}円）`);
  if (ps.listed && ps.listed >= prev.listed && ps.listed > 0) good.push(`${ps.listed}点を出品した`);
  const best = ps.soldItems.map((i) => ({ i, p: profitInfo(i, prefs) })).filter((x) => x.p.complete).sort((a, b) => b.p.profit - a.p.profit)[0];
  if (best && best.p.profit > 0) good.push(`一番利益が出た商品：No.${best.i.mgmt_no} ${best.i.name}（${Math.round(best.p.profit).toLocaleString('ja-JP')}円・利益率${best.p.rate.toFixed(1)}%）`);
  if (ps.avgDays != null && prev.avgDays != null && ps.avgDays < prev.avgDays) good.push(`売れるまでの日数が短くなった（${prev.avgDays.toFixed(1)}日 → ${ps.avgDays.toFixed(1)}日）`);
  const results = ps.soldItems.map((i) => { const p = profitInfo(i, prefs); return { no: i.mgmt_no, name: i.name, price: i.sale_price, profit: p.complete ? p.profit : null, rate: p.complete ? p.rate : null, days: daysListed(i, t0) }; });
  return { ps, prev, good, results, soldFeat, unsoldFeat, improve, next, dataNote: ps.sold + unsold.length < 5 ? 'データが少ないため、特徴は参考程度です（断定できません）' : '' };
}

// 生活管理・日報用：ある日の出品数・売却数・利益
export function dayLine(items, date, prefs) {
  const listed = items.filter((i) => i.listed_on === date).length;
  const sold = items.filter((i) => isSold(i) && i.sold_on === date);
  const pis = sold.map((i) => profitInfo(i, prefs));
  return { listed, sold: sold.length, sales: sold.reduce((a, i) => a + n0(i.sale_price), 0), profit: pis.filter((p) => p.complete).reduce((a, p) => a + p.profit, 0), missing: pis.some((p) => !p.complete) };
}

// ホーム用のまとめ（読むだけ）。items は biz_items の行（削除済みを除く）
export function homeSummary(allItems, prefs, t0) {
  const items = allItems.filter(isMercari);
  const ym = t0.slice(0, 7);
  const ps = periodStats(items, `${ym}-01`, `${ym}-31`, t0, prefs);
  const cnt = (st) => items.filter((i) => mStatus(i) === st).length;
  const stock = items.filter((i) => ['preparing', 'listed', 'stopped'].includes(mStatus(i)));
  const recent = items.filter(isSold).sort((a, b) => (b.sold_on || '').localeCompare(a.sold_on || '')).slice(0, 3);
  const times = items.flatMap((i) => [i.updated_at, latestStats(i)?.at]).filter(Boolean).sort();
  return {
    count: items.length, listed: cnt('listed'), trading: cnt('trading'), sold: cnt('sold'), stock: stock.length,
    monthSales: ps.sales, monthProfit: ps.profitCount ? ps.profit : null, monthMissing: ps.missingCost, monthSold: ps.sold,
    recent: recent.map((i) => ({ mgmt_no: i.mgmt_no, name: i.name, sold_on: i.sold_on, sale_price: i.sale_price })),
    lastUpdated: times.pop() || null,
  };
}
