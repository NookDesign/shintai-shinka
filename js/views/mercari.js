// 自己投資 — メルカリ管理（事業管理の「メルカリ」タブ #biz?tab=mercari&v=…）
// 出品は本人がメルカリで行い、ここでは出品後の商品管理・販売記録・分析・改善提案を行う。
// 商品は事業管理と同じ biz_items に保存（売上・経費・利益・在庫は事業管理の集計と1本。二重計上しない）。
// 自動取得はしない：数値は本人が入力し、入力日時と一緒に保存する。
import { h, esc, today, jpDate, toast, modal, confirmDialog, weekStart, addDays } from '../util.js';
import { rows as rbRows } from '../rebuild.js';
import { saveRow, removeRow, costOf, inventory, ensureCategory, yen } from '../bizData.js';
import {
  M_STATUS, M_ORDER, BIZ_OF, getPrefs, setPrefs, isMercari, mStatus, parseMercari, nextMgmtNo, normNo, noTaken, feeOf,
  profitInfo, latestStats, addStats, addPrice, daysListed, isSold, baseline, diagnose, periodStats, compare, report, parseShareText, photoUrl, statsDelta,
} from '../mercari.js';

export const ACCOUNT = { name: '古着屋 縁｜EN', id: '821731886', url: 'https://jp.mercari.com/user/profile/821731886' };
const VIEWS = [['list', '出品商品一覧'], ['update', '販売状況の一括入力'], ['analysis', '販売・利益分析'], ['suggest', '改善提案'], ['history', '販売履歴'], ['report', '週次・月次レポート'], ['status', '取得方法・設定']];
const intOrNull = (v) => { const s = String(v ?? '').replace(/[,，\s円¥]/g, ''); if (s === '') return null; const x = Number(s); return Number.isFinite(x) ? Math.round(x) : NaN; };
const pctTxt = (v) => (v == null ? '—' : `${v.toFixed(1)}%`);
const dt = (iso) => { if (!iso) return '—'; const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const ST_COLOR = { preparing: 'var(--muted)', listed: 'var(--accent)', trading: 'var(--warn)', sold: 'var(--ok)', stopped: 'var(--dim)' };
const stBadge = (st) => `<span class="badge" style="color:${ST_COLOR[st]};border-color:${ST_COLOR[st]}">${M_STATUS[st]}</span>`;

const sgn = (v) => (v == null ? '' : v > 0 ? `+${v}` : v < 0 ? `−${Math.abs(v)}` : '±0');
// 写真：保存した縮小写真 → 無ければメルカリの公開画像を表示だけ（保存しない）→ 読めなければ「写真なし」
const img = (i, cls = 'mc-thumb', style = '') => (i.photo ? `<img class="${cls}" style="${style}" src="${i.photo}" alt="">` : photoUrl(i) ? `<img class="${cls}" style="${style}" src="${photoUrl(i)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.outerHTML='<div class=&quot;mc-thumb&quot;>写真なし</div>'">` : `<div class="mc-thumb">写真なし</div>`);
let styled = false;
function style() {
  if (styled) return; styled = true;
  document.head.appendChild(h(`<style>
  .mc-thumb{width:52px;height:52px;border-radius:10px;object-fit:cover;flex:none;background:var(--card-sub);display:flex;align-items:center;justify-content:center;color:var(--dim);font-size:11px}
  .mc-no{font-variant-numeric:tabular-nums;color:var(--accent);font-weight:700;margin-right:6px}
  .mc-tbl{width:100%;border-collapse:collapse;font-size:13px}.mc-tbl th,.mc-tbl td{padding:7px 6px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}.mc-tbl th{color:var(--muted);font-weight:600}
  .mc-tbl td.r,.mc-tbl th.r{text-align:right;font-variant-numeric:tabular-nums}
  .mc-up{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px 8px;margin-top:8px}.mc-up>div{min-width:0}.mc-up .inp{height:42px;padding:6px 8px}.mc-up .span2{grid-column:span 2}.mc-up label{font-size:11px;color:var(--muted);display:block;margin-bottom:2px}
  .mc-warn{border:1px solid var(--danger);color:var(--danger);border-radius:10px;padding:8px 10px;font-size:13px;margin-top:8px}
  .mc-note{border:1px solid var(--warn);color:var(--warn);border-radius:10px;padding:8px 10px;font-size:13px}
  .mc-sug{border-left:3px solid var(--accent);padding:6px 10px;margin:8px 0;background:var(--card-sub);border-radius:0 8px 8px 0}
  </style>`));
}

export async function renderMercari(c, ctx) {
  style();
  const v = VIEWS.some(([id]) => id === ctx.params.v) ? ctx.params.v : 'list';
  const prefs = await getPrefs();
  const all = await rbRows('biz_items', { includeDeleted: true }); // 管理番号の重複確認用（削除済みも含む）
  const items = ctx.d.items.filter((i) => isMercari(i) && (!ctx.bizId || ctx.d.bizOf(i) === ctx.bizId));
  const mc = { ...ctx, v, prefs, all, items, t0: today(), go: (nv, extra = '') => { location.hash = `#biz?tab=mercari&v=${nv}${extra}`; } };
  const head = h(`<div class="card" style="margin-bottom:12px"><div class="row" style="justify-content:space-between;gap:8px;align-items:center">
    <div><b>${esc(ACCOUNT.name)}</b><div class="small muted">メルカリ ユーザーID ${ACCOUNT.id}・出品は本人がメルカリで行い、ここで管理・分析します</div></div>
    <div class="row" style="gap:6px"><a class="btn btn-sm" href="${ACCOUNT.url}" target="_blank" rel="noopener">プロフィールを開く</a><button class="btn btn-sm btn-primary" data-a="url">＋ URLで登録</button><button class="btn btn-sm" data-a="add">＋ 商品を登録</button></div></div></div>`);
  head.querySelector('[data-a=url]').onclick = async () => { if (await urlEntry(mc)) ctx.rerender(); };
  head.querySelector('[data-a=add]').onclick = async () => { if (await itemForm(mc)) ctx.rerender(); };
  c.appendChild(head);
  const nav = h(`<div class="chips" style="margin-bottom:12px">${VIEWS.map(([id, l]) => `<button class="chip ${id === v ? 'active' : ''}" data-v="${id}">${l}</button>`).join('')}</div>`);
  nav.querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => mc.go(b.dataset.v); });
  c.appendChild(nav);
  await ({ list, update, analysis, suggest, history, report: reportView, status })[v](c, mc);
}

// ============ 出品商品一覧 ============
async function list(c, mc) {
  const { items, params, t0, prefs } = mc;
  const f = M_ORDER.includes(params.f) ? params.f : params.f === 'all' ? 'all' : 'open';
  const cnt = (st) => items.filter((i) => mStatus(i) === st).length;
  const inv = inventory(items);
  const g = h('<div class="grid g4"></div>');
  [['出品中', `${cnt('listed')}<small>点</small>`, `取引中 ${cnt('trading')}点`], ['出品準備中', `${cnt('preparing')}<small>点</small>`, `出品停止 ${cnt('stopped')}点`],
    ['在庫', `${inv.count}<small>点</small>`, `在庫金額（仕入額） ${yen(inv.amount)}`], ['売却済み', `${cnt('sold')}<small>点</small>`, `登録 ${items.length}点`]]
    .forEach(([l, v, s]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:24px">${v}</div><div class="sub">${s}</div></div>`)));
  c.appendChild(g);
  const F = [['open', '管理中（売却済み以外）'], ...M_ORDER.map((k) => [k, M_STATUS[k]]), ['all', 'すべて']];
  const fs = h(`<div class="chips section-gap" style="margin-bottom:10px">${F.map(([k, l]) => `<button class="chip ${k === f ? 'active' : ''}" data-f="${k}">${l}</button>`).join('')}</div>`);
  fs.querySelectorAll('[data-f]').forEach((b) => { b.onclick = () => mc.go('list', `&f=${b.dataset.f}`); });
  c.appendChild(fs);
  const sel = items.filter((i) => (f === 'all' ? true : f === 'open' ? mStatus(i) !== 'sold' : mStatus(i) === f))
    .sort((a, b) => M_ORDER.indexOf(mStatus(a)) - M_ORDER.indexOf(mStatus(b)) || String(b.mgmt_no || '').localeCompare(String(a.mgmt_no || '')));
  const card = h(`<div class="card"><h2><span>商品</span><span class="small muted">${sel.length}点</span></h2><div class="list"></div></div>`);
  const ul = card.querySelector('.list');
  if (!sel.length) ul.appendChild(h(`<div class="empty">${items.length ? '該当する商品はありません' : 'まだ商品がありません。メルカリで出品した商品のURLを「＋ URLで登録」に貼ると登録できます'}</div>`));
  sel.forEach((i) => {
    const st = mStatus(i), p = profitInfo(i, prefs), s = latestStats(i), d = daysListed(i, t0);
    const dl = statsDelta(i);
    const sub = [i.brand, d != null ? (isSold(i) ? `${d}日で販売` : `出品${d}日目`) : null, s ? `閲覧${s.views ?? '—'}${dl?.views != null ? `（${sgn(dl.views)}）` : ''}・いいね${s.likes ?? '—'}${dl?.likes != null ? `（${sgn(dl.likes)}）` : ''}` : null].filter(Boolean).join('・');
    const li = h(`<div class="li" style="cursor:pointer">${img(i)}
      <div class="grow"><div class="t"><span class="mc-no">${esc(i.mgmt_no || '—')}</span>${esc(i.name)}</div><div class="s">${stBadge(st)} ${esc(sub)}</div></div>
      <span class="v" style="text-align:right">${yen(p.price)}<br><span class="small" style="color:${p.profit == null ? 'var(--muted)' : p.profit < 0 ? 'var(--danger)' : 'var(--ok)'}">${p.complete ? `利益 ${yen(p.profit)}${p.kind === 'pred' ? '（見込み）' : ''}` : '利益：原価等未入力'}</span></span></div>`);
    li.onclick = async () => { if (await detail(mc, i)) mc.rerender(); };
    ul.appendChild(li);
  });
  c.appendChild(card);
}

// ============ URL・共有テキストで登録 ============
async function urlEntry(mc) {
  let clip = '';
  const body = h(`<div><p class="small muted" style="margin-top:0">メルカリアプリの商品ページで「共有」→「コピー」した内容をそのまま貼ってください。商品ID・URLを読み取り、共有テキストに商品名や価格が含まれていればそれも入れます。メイン写真はメルカリの公開画像を表示します。読み取れなかった項目だけ、次の画面で入力してください。</p>
    <div class="field"><label>商品URL</label><textarea class="inp" style="height:auto" name="u" rows="3" placeholder="https://jp.mercari.com/item/m…"></textarea></div>
    <button class="btn btn-sm" data-a="paste" type="button">クリップボードから貼り付け</button></div>`);
  body.querySelector('[data-a=paste]').onclick = async () => { try { clip = await navigator.clipboard.readText(); body.querySelector('[name=u]').value = clip; } catch { toast('貼り付けできませんでした。入力欄を長押しして貼り付けてください', 'err'); } };
  let parsed = null;
  const ok = await modal({ title: 'URLで商品を登録', body, actions: [{ label: 'キャンセル', value: false }, { label: '次へ', cls: 'btn-primary', value: true, onClick: (w) => {
    parsed = parseShareText(w.querySelector('[name=u]').value);
    if (!parsed) { toast('メルカリの商品URLが見つかりません', 'err'); return false; }
    return true;
  } }] });
  if (!ok || !parsed) return false;
  const dup = mc.all.find((i) => i.mercari_id === parsed.id && !i.deleted_at);
  if (dup) { toast(`この商品は登録済みです（No.${dup.mgmt_no}）`); return detail(mc, dup); }
  return itemForm(mc, null, { mercari_id: parsed.id, mercari_url: parsed.url, m_status: 'listed', listed_on: today(), name: parsed.name || '', current_price: parsed.price, _read: [parsed.name ? '商品名' : null, parsed.price ? '価格' : null].filter(Boolean) });
}

// 画像を縮小（長辺480px JPEG）。一覧と比較用なので小さく保存する
async function thumb(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('画像を読み込めません')); i.src = url; });
    const k = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas'); cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.75);
  } finally { URL.revokeObjectURL(url); }
}

// ============ 商品の登録・編集 ============
async function itemForm(mc, i = null, preset = {}) {
  const d = mc.d;
  const src = { ...preset, ...(i || {}) };
  const st0 = i ? mStatus(i) : preset.m_status || 'preparing';
  const icats = d.cats.filter((x) => x.kind === 'biz_item').map((x) => x.name);
  const v0 = (k, def = '') => esc(src[k] ?? def);
  let photo = src.photo || null;
  const body = h(`<div>
    ${preset._read ? `<div class="mc-note" style="margin-bottom:8px">${preset._read.length ? `共有テキストから ${preset._read.join('・')} を読み取りました。内容を確認してください。` : '共有テキストから読み取れたのは商品IDとURLだけです。'}最低限、仕入れ価格を入れると利益が計算されます。</div>` : ''}
    <div class="row" style="gap:8px"><div class="field" style="flex:0 0 96px"><label>管理番号</label><input name="no" inputmode="numeric" value="${esc(src.mgmt_no || nextMgmtNo(mc.all))}"></div>
      <div class="field" style="flex:1 1 0"><label>ステータス</label><select name="st">${M_ORDER.map((k) => `<option value="${k}" ${k === st0 ? 'selected' : ''}>${M_STATUS[k]}</option>`).join('')}</select></div></div>
    <div class="field"><label>商品名（メルカリのタイトル）</label><input name="name" value="${v0('name')}" placeholder="例 90s ナイキ スウェット 刺繍ロゴ L"></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>ブランド</label><input name="brand" value="${v0('brand')}"></div>
      <div class="field" style="flex:1 1 0"><label>カテゴリー</label><input name="cat" list="mcCats" value="${esc(i ? d.catName[i.category_id] || '' : '')}" placeholder="例 トップス"><datalist id="mcCats">${icats.map((x) => `<option value="${esc(x)}">`).join('')}</datalist></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>サイズ</label><input name="size" value="${v0('size')}"></div>
      <div class="field" style="flex:1 1 0"><label>商品の状態</label><select name="condition">${['', '新品、未使用', '未使用に近い', '目立った傷や汚れなし', 'やや傷や汚れあり', '傷や汚れあり', '全体的に状態が悪い'].map((x) => `<option ${x === (src.condition || '') ? 'selected' : ''} value="${esc(x)}">${x || '未選択'}</option>`).join('')}</select></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>仕入れ日</label><input type="date" name="purchased_on" value="${v0('purchased_on', today())}"></div>
      <div class="field" style="flex:1 1 0"><label>仕入れ価格（円）</label><input inputmode="numeric" name="purchase_price" value="${v0('purchase_price')}" placeholder="未入力なら利益を出しません"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>出品予定価格</label><input inputmode="numeric" name="planned_price" value="${v0('planned_price')}"></div>
      <div class="field" style="flex:1 1 0"><label>現在の出品価格</label><input inputmode="numeric" name="current_price" value="${v0('current_price')}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>予定送料</label><input inputmode="numeric" name="ship_plan" value="${v0('ship_plan')}"></div>
      <div class="field" style="flex:1 1 0"><label>その他経費</label><input inputmode="numeric" name="sale_other" value="${v0('sale_other', '0')}"></div>
      <div class="field" style="flex:1 1 0"><label>出品日</label><input type="date" name="listed_on" value="${v0('listed_on')}"></div></div>
    <div class="field"><label>メルカリ商品URL</label><input name="url" value="${v0('mercari_url')}" placeholder="https://jp.mercari.com/item/m…"></div>
    <div class="row" style="gap:8px;align-items:flex-end"><div class="field" style="flex:1 1 0"><label>商品写真（メイン1枚・端末内に縮小保存）</label><input type="file" accept="image/*" name="photo"></div>
      <div class="field" style="flex:0 0 96px"><label>写真の枚数</label><input inputmode="numeric" name="photo_count" value="${v0('photo_count')}"></div></div>
    <div data-prev>${photo ? `<img src="${photo}" style="max-width:120px;border-radius:10px">` : src.mercari_id ? `<div class="small muted">写真を選ばない場合は、メルカリの公開画像を表示します（端末には保存しません）</div>` : ''}</div>
    <div class="field"><label>説明文（任意・売れた／売れない商品の比較に使います）</label><textarea name="description" rows="3">${v0('description')}</textarea></div>
    <div class="field"><label>メモ（任意）</label><input name="memo" value="${v0('memo')}"></div></div>`);
  body.querySelector('[name=photo]').onchange = async (e) => { const fl = e.target.files[0]; if (!fl) return; try { photo = await thumb(fl); body.querySelector('[data-prev]').innerHTML = `<img src="${photo}" style="max-width:120px;border-radius:10px">`; } catch (er) { toast(er.message, 'err'); } };
  return modal({ title: i ? `No.${i.mgmt_no || '—'} を編集` : 'メルカリの商品を登録', body, actions: [{ label: 'キャンセル', value: false }, { label: i ? '保存' : '登録する', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (k) => w.querySelector(`[name=${k}]`)?.value.trim() ?? '';
    const no = normNo(v('no'));
    if (!no) { toast('管理番号は数字で入力してください（例 001）', 'err'); return false; }
    if (noTaken(mc.all, no, i?.id)) { toast(`管理番号 ${no} はすでに使われています`, 'err'); return false; }
    if (!v('name')) { toast('商品名を入力してください', 'err'); return false; }
    const nums = {}; for (const k of ['purchase_price', 'planned_price', 'current_price', 'ship_plan', 'sale_other', 'photo_count']) { const x = intOrNull(v(k)); if (Number.isNaN(x) || (x != null && x < 0)) { toast('金額・枚数は0以上の数字で入力してください', 'err'); return false; } nums[k] = x; }
    if (!v('purchased_on')) { toast('仕入れ日を入力してください', 'err'); return false; }
    let url = v('url') || null, mid = src.mercari_id || null;
    if (url) { const p = parseMercari(url); if (!p) { toast('メルカリの商品URLを確認してください', 'err'); return false; } url = p.url; mid = p.id; }
    if (mid && mc.all.some((x) => x.mercari_id === mid && x.id !== i?.id && !x.deleted_at)) { toast('このURLの商品はすでに登録されています', 'err'); return false; }
    const st = v('st');
    const listed_on = v('listed_on') || (st !== 'preparing' ? (i?.listed_on || today()) : null);
    if (listed_on && listed_on < v('purchased_on')) { toast('出品日は仕入れ日以降にしてください', 'err'); return false; }
    if ((st === 'trading' || st === 'sold') && !(i && isSold(i))) { toast('売れた商品は、登録後に詳細の「売れた」から販売価格を入力してください', 'err'); return false; }
    const category_id = v('cat') ? await ensureCategory(d, 'biz_item', v('cat').slice(0, 30)) : null;
    const base = {
      ...(i || {}), mgmt_no: no, name: v('name').slice(0, 100), brand: v('brand') || null, category_id, size: v('size') || null, condition: v('condition') || null,
      purchased_on: v('purchased_on'), purchase_price: nums.purchase_price, purchase_shipping: i?.purchase_shipping ?? 0, purchase_other: i?.purchase_other ?? 0,
      planned_price: nums.planned_price, current_price: nums.current_price, ship_plan: nums.ship_plan, sale_other: nums.sale_other ?? 0, photo_count: nums.photo_count,
      listed_on, mercari_url: url, mercari_id: mid, photo, description: v('description') || null, memo: v('memo') || null, channel: 'メルカリ',
      m_status: st, status: BIZ_OF[st], business_id: i?.business_id || mc.bizId || d.first,
    };
    const pl = addPrice(i || {}, nums.current_price); if (pl) base.price_log = pl;
    if (!i) Object.assign(base, { sold_on: null, sale_price: null, sales_fee: null, shipping_fee: null, source: 'mercari', deleted_at: null, stats: [] });
    await saveRow('biz_items', base);
    toast(i ? '保存しました' : `No.${no} を登録しました`);
  } }] });
}

// ============ 商品詳細 ============
async function detail(mc, i) {
  const { prefs, t0, d } = mc;
  const st = mStatus(i), p = profitInfo(i, prefs), dd = daysListed(i, t0);
  const stats = Array.isArray(i.stats) ? i.stats : [], plog = Array.isArray(i.price_log) ? i.price_log : [];
  const base = baseline(mc.items, t0), dg = diagnose(i, base, t0, prefs);
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
  const body = h(`<div>
    <div class="row" style="gap:10px;align-items:flex-start">${img(i, 'mc-thumb', 'width:96px;height:96px')}<div class="grow">${stBadge(st)}<div class="small muted" style="margin-top:4px">${esc([i.brand, d.catName[i.category_id], i.size, i.condition].filter(Boolean).join('・') || '—')}</div>
      ${i.mercari_url ? `<a class="small" href="${esc(i.mercari_url)}" target="_blank" rel="noopener">メルカリで開く（${esc(i.mercari_id)}）</a>` : '<span class="small muted">メルカリURL未登録</span>'}</div></div>
    <h3 style="margin:14px 0 4px">利益 ${p.kind === 'real' ? '<span class="badge badge-real">実績</span>' : '<span class="badge badge-pred">見込み（この価格で売れた場合）</span>'}</h3>
    ${kv(p.kind === 'real' ? '販売価格' : '現在の価格', yen(p.price))}${kv(`販売手数料${p.kind === 'real' && i.sales_fee != null ? '' : `（${prefs.feeRate}%）`}`, `−${yen(p.fee)}`)}${kv(p.kind === 'real' ? '送料' : '予定送料', `−${yen(p.ship)}`)}
    ${kv('仕入れ価格', i.purchase_price == null ? '<span class="muted">未入力</span>' : `−${yen(costOf(i))}`)}${kv('その他経費', `−${yen(p.other)}`)}
    ${kv('<b>純利益</b>', p.complete ? `<b style="color:${p.profit < 0 ? 'var(--danger)' : 'var(--ok)'}">${yen(p.profit)}</b>（利益率 ${pctTxt(p.rate)}）` : `<span class="muted">${esc(p.missing.join('・'))}が未入力のため計算しません</span>`)}
    ${!isSold(i) ? `<div class="card" style="background:var(--card-sub);margin-top:10px;padding:12px"><b>値下げ前の利益確認</b><div class="row" style="gap:8px;margin-top:6px;align-items:center"><input class="inp" inputmode="numeric" data-np placeholder="変更後の価格" style="flex:1"><button class="btn btn-sm" data-a="setp">この価格に変更</button></div><div data-npr class="small" style="margin-top:6px"></div></div>` : ''}
    <h3 style="margin:14px 0 4px">日付</h3>${kv('仕入れ日', jpDate(i.purchased_on))}${kv('出品日', jpDate(i.listed_on))}${kv(isSold(i) ? '売却日' : '出品経過日数', isSold(i) ? `${jpDate(i.sold_on)}（${dd ?? '—'}日で販売）` : dd != null ? `${dd}日` : '—')}
    <h3 style="margin:14px 0 4px">閲覧数・いいね数（入力した値）</h3>
    ${stats.length ? `<table class="mc-tbl"><tr><th>入力日時</th><th class="r">検索</th><th class="r">閲覧</th><th class="r">いいね</th></tr>${stats.map((s, k) => { const pv = stats[k - 1]; const df = (key) => (pv && pv[key] != null && s[key] != null ? ` <span class="small muted">${sgn(s[key] - pv[key])}</span>` : ''); return `<tr><td>${dt(s.at)}</td><td class="r">${s.searches ?? '—'}${df('searches')}</td><td class="r">${s.views ?? '—'}${df('views')}</td><td class="r">${s.likes ?? '—'}${df('likes')}</td></tr>`; }).slice(-8).reverse().join('')}</table><p class="small muted" style="margin:4px 0 0">右の小さい数字は前回入力からの増減です。</p>` : '<p class="small muted">まだ入力がありません（「販売状況の一括入力」でまとめて入力できます）</p>'}
    <h3 style="margin:14px 0 4px">価格の変更履歴</h3>
    ${plog.length ? plog.slice().reverse().map((x) => { const q = profitInfo(i, prefs, x.price); return kv(dt(x.at), `${yen(x.price)} <span class="small muted">→ 利益 ${q.complete ? yen(q.profit) : '未入力あり'}</span>`); }).join('') + '<p class="small muted" style="margin:4px 0 0">各価格で売れた場合の利益（見込み）です。</p>' : '<p class="small muted">記録なし</p>'}
    <h3 style="margin:14px 0 4px">改善のヒント <span class="badge badge-est">仮説</span></h3>
    ${dg.items.length ? dg.items.map((x) => `<div class="mc-sug"><b>${esc(x.title)}</b><div class="small">${esc(x.hint)}</div><div class="small muted">根拠：${esc(x.basis)}</div></div>`).join('') : `<p class="small muted">${esc(dg.reason || '出品中の商品だけ分析します')}</p>`}
    <div style="display:flex;flex-direction:column;gap:8px;margin-top:14px" data-acts></div></div>`);
  const np = body.querySelector('[data-np]');
  if (np) {
    const out = body.querySelector('[data-npr]');
    np.oninput = () => {
      const x = intOrNull(np.value);
      if (x == null || Number.isNaN(x)) { out.innerHTML = ''; return; }
      const q = profitInfo(i, prefs, x);
      if (!q.complete) { out.innerHTML = `<span class="muted">${esc(q.missing.join('・'))}が未入力のため、正確な利益は出せません</span>`; return; }
      const warn = q.profit < prefs.minProfit;
      out.innerHTML = `${yen(x)}で売れた場合：手数料 ${yen(q.fee)}・利益 <b style="color:${q.profit < 0 ? 'var(--danger)' : 'var(--ok)'}">${yen(q.profit)}</b>（${pctTxt(q.rate)}）${p.profit != null ? `・今より ${yen(q.profit - p.profit)}` : ''}${warn ? `<div class="mc-warn">この価格では利益が${prefs.minProfit ? `最低ライン ${yen(prefs.minProfit)}` : '出ません'}を下回ります</div>` : ''}`;
    };
  }
  const acts = body.querySelector('[data-acts]');
  const A = [];
  if (st === 'preparing' || st === 'stopped') A.push(['listed', st === 'stopped' ? '再出品した' : '出品した', 'btn-primary']);
  if (st === 'listed') A.push(['sell', '売れた（取引中にする）', 'btn-primary'], ['stopped', '出品を停止した']);
  if (st === 'trading') A.push(['done', '取引が完了した（売却済み）', 'btn-primary'], ['sell', '販売内容を直す'], ['cancel', '取引がキャンセルされた（出品中に戻す）']);
  if (st === 'sold') A.push(['sell', '販売内容を直す']);
  A.push(['edit', '商品情報を編集']);
  if (!isSold(i)) A.push(['del', '削除', 'btn-danger']);
  acts.innerHTML = A.map(([k, l, cls]) => `<button class="btn ${cls || ''}" data-k="${k}">${l}</button>`).join('');
  let chosen = null;
  const pr = modal({ title: `No.${i.mgmt_no || '—'} ${i.name}`, body, actions: [{ label: '閉じる', value: null }] });
  const close = () => body.closest('.modal-wrap').querySelector('.modal-actions .btn').click();
  acts.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => { chosen = b.dataset.k; close(); }; });
  const sp = body.querySelector('[data-a=setp]');
  if (sp) sp.onclick = async () => {
    const x = intOrNull(np.value);
    if (x == null || Number.isNaN(x) || x < 300) { toast('価格を入力してください（300円以上）', 'err'); return; }
    const q = profitInfo(i, prefs, x);
    if (q.complete && q.profit < prefs.minProfit && !(await confirmDialog('利益が確保できません', `${yen(x)}にすると利益は ${yen(q.profit)} です。それでも変更を記録しますか？（メルカリ側の価格は本人が変更してください）`, '記録する'))) return;
    await saveRow('biz_items', { ...i, current_price: x, price_log: addPrice(i, x) || i.price_log });
    toast('価格の変更を記録しました（メルカリ側でも変更してください）'); chosen = 'refresh'; close();
  };
  await pr;
  if (!chosen) return false;
  if (chosen === 'refresh') return true;
  if (chosen === 'edit') return itemForm(mc, i);
  if (chosen === 'sell') return sellForm(mc, i);
  if (chosen === 'listed') { await saveRow('biz_items', { ...i, m_status: 'listed', status: 'listed', listed_on: st === 'preparing' || !i.listed_on ? (t0 >= i.purchased_on ? t0 : i.purchased_on) : i.listed_on }); toast('出品中にしました'); return true; }
  if (chosen === 'stopped') { await saveRow('biz_items', { ...i, m_status: 'stopped', status: 'stock' }); toast('出品停止にしました'); return true; }
  if (chosen === 'done') { await saveRow('biz_items', { ...i, m_status: 'sold', status: 'sold' }); toast('売却済みにしました'); return true; }
  if (chosen === 'cancel') {
    if (!(await confirmDialog('取引キャンセル', '出品中に戻し、売上から外します。', '戻す'))) return false;
    await saveRow('biz_items', { ...i, m_status: 'listed', status: 'listed', sold_on: null, sale_price: null, sales_fee: null, shipping_fee: null }); toast('出品中に戻しました'); return true;
  }
  if (chosen === 'del') { if (!(await confirmDialog('商品を削除', `No.${i.mgmt_no} ${i.name} を削除します（管理番号は再利用しません）。`))) return false; await removeRow('biz_items', i); toast('削除しました'); return true; }
  return false;
}

// 売れた：販売価格・手数料（自動計算・修正可）・送料。保存すると事業管理の売上・利益にも入る（同じ記録）
async function sellForm(mc, i) {
  const { prefs } = mc;
  const price0 = i.sale_price ?? i.current_price ?? i.planned_price ?? '';
  const body = h(`<div><p class="small muted" style="margin-top:0">保存すると事業管理の売上・利益・在庫にも反映されます（同じ記録なので二重に計上されません）。</p>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>売れた日</label><input type="date" name="sold_on" value="${i.sold_on || today()}"></div><div class="field" style="flex:1 1 0"><label>販売価格</label><input inputmode="numeric" name="sale_price" value="${esc(price0)}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>販売手数料（${prefs.feeRate}%で自動計算）</label><input inputmode="numeric" name="sales_fee" value="${esc(i.sales_fee ?? (price0 !== '' ? feeOf(price0, prefs.feeRate) : ''))}"></div><div class="field" style="flex:1 1 0"><label>送料（実際）</label><input inputmode="numeric" name="shipping_fee" value="${esc(i.shipping_fee ?? i.ship_plan ?? '')}"></div></div>
    <div class="kv"><span>純利益</span><span data-p>—</span></div></div>`);
  let feeEdited = i.sales_fee != null;
  const calc = () => {
    const g = (k) => intOrNull(body.querySelector(`[name=${k}]`).value);
    if (!feeEdited && g('sale_price') != null && !Number.isNaN(g('sale_price'))) body.querySelector('[name=sales_fee]').value = feeOf(g('sale_price'), prefs.feeRate);
    const q = { ...i, sale_price: g('sale_price'), sales_fee: g('sales_fee'), shipping_fee: g('shipping_fee'), m_status: 'trading', status: 'sold' };
    const r = profitInfo(q, prefs);
    body.querySelector('[data-p]').innerHTML = r.complete ? `<b style="color:${r.profit < 0 ? 'var(--danger)' : 'var(--ok)'}">${yen(r.profit)}</b>（${pctTxt(r.rate)}）` : `<span class="muted">${esc(r.missing.join('・'))}が未入力</span>`;
  };
  body.querySelector('[name=sales_fee]').addEventListener('input', () => { feeEdited = true; });
  body.querySelectorAll('input').forEach((x) => x.addEventListener('input', calc)); calc();
  return modal({ title: `No.${i.mgmt_no || '—'} 売れた`, body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const v = (k) => w.querySelector(`[name=${k}]`).value.trim();
    const sp = intOrNull(v('sale_price')), fee = intOrNull(v('sales_fee')), sh = intOrNull(v('shipping_fee'));
    if (!v('sold_on') || sp == null || !(sp >= 0) || fee == null || !(fee >= 0) || Number.isNaN(sh) || (sh != null && sh < 0)) { toast('売れた日・販売価格・手数料を確認してください', 'err'); return false; }
    if (v('sold_on') < i.purchased_on || (i.listed_on && v('sold_on') < i.listed_on)) { toast('売れた日は仕入れ日・出品日以降にしてください', 'err'); return false; }
    if (v('sold_on') > today()) { toast('未来の日付は入力できません', 'err'); return false; }
    const ms = mStatus(i) === 'sold' ? 'sold' : 'trading';
    await saveRow('biz_items', { ...i, m_status: ms, status: 'sold', sold_on: v('sold_on'), sale_price: sp, sales_fee: fee, shipping_fee: sh, channel: 'メルカリ', listed_on: i.listed_on || i.purchased_on });
    toast(ms === 'trading' ? '取引中にしました（売上に計上）' : '保存しました');
  } }] });
}

// ============ 販売状況の一括入力（価格・ステータス・閲覧数・いいね数を1画面で） ============
// 売却済みは対象外。初期表示は「入力が必要な商品」だけ（出品中で最終入力から statsDays 日以上・取引中・出品準備中）
async function update(c, mc) {
  const { items, t0, prefs, params } = mc;
  const showAll = params.all === '1';
  const ageDays = (i) => { const s = latestStats(i); return s ? Math.round((new Date(t0) - new Date(s.at.slice(0, 10))) / 86400000) : null; };
  const need = (i) => { const st = mStatus(i); if (st === 'trading' || st === 'preparing') return true; if (st !== 'listed') return false; const a = ageDays(i); return a == null || a >= prefs.statsDays; };
  const pool = items.filter((i) => mStatus(i) !== 'sold');
  const L = (showAll ? pool : pool.filter(need)).sort((a, b) => M_ORDER.indexOf(mStatus(a)) - M_ORDER.indexOf(mStatus(b)) || String(a.mgmt_no).localeCompare(String(b.mgmt_no)));
  c.appendChild(h(`<div class="card"><p class="small muted" style="margin:0">メルカリアプリの「マイページ → 出品した商品」に出ている数字を上から順に入力し、最後に「まとめて保存」を押してください。前回の値を薄く表示し、入力すると増減を自動で計算します。変わった商品だけ入力日時つきで保存します（同じ値は保存しません）。検索数が見えない場合は空欄で構いません。売れた商品はステータスを「取引中」にすると、現在価格・手数料${prefs.feeRate}%・予定送料で販売を記録します（あとで詳細から直せます）。</p></div>`));
  const tg = h(`<div class="chips section-gap" style="margin-bottom:10px"><button class="chip ${!showAll ? 'active' : ''}" data-all="0">入力が必要な商品（${pool.filter(need).length}）</button><button class="chip ${showAll ? 'active' : ''}" data-all="1">売却済み以外すべて（${pool.length}）</button></div>`);
  tg.querySelectorAll('[data-all]').forEach((b) => { b.onclick = () => mc.go('update', b.dataset.all === '1' ? '&all=1' : ''); });
  c.appendChild(tg);
  const card = h(`<div class="card"><h2><span>${L.length}点</span><button class="btn btn-primary btn-sm" data-a="save">まとめて保存</button></h2><div class="list"></div><button class="btn btn-primary" data-a="save2" style="width:100%;margin-top:10px">まとめて保存</button></div>`);
  const ul = card.querySelector('.list');
  if (!L.length) ul.appendChild(h(`<div class="empty">${showAll ? '対象の商品はありません' : `入力が必要な商品はありません（すべて${prefs.statsDays}日以内に入力済み）`}</div>`));
  L.forEach((i) => {
    const s = latestStats(i), st = mStatus(i), a = ageDays(i);
    const el = h(`<div class="li" style="display:block" data-id="${esc(i.id)}"><div class="row" style="gap:8px;align-items:center">${img(i, 'mc-thumb', 'width:40px;height:40px')}<div class="grow"><div class="t"><span class="mc-no">${esc(i.mgmt_no)}</span>${esc(i.name)}</div>
      <div class="s">前回入力 ${s ? `${dt(s.at)}（${a}日前）` : 'なし'}・${daysListed(i, t0) != null ? `出品${daysListed(i, t0)}日目` : '出品日未入力'}</div></div></div>
      <div class="mc-up">
      <div class="span2"><label>ステータス</label><select class="inp" name="st">${M_ORDER.filter((k) => k !== 'sold' || st === 'trading').map((k) => `<option value="${k}" ${k === st ? 'selected' : ''}>${M_STATUS[k]}</option>`).join('')}</select></div>
      <div><label>現在価格</label><input class="inp" inputmode="numeric" name="price" placeholder="${esc(i.current_price ?? '')}" value="${esc(i.current_price ?? '')}"><div class="small" data-d="price"></div></div>
      <div><label>検索</label><input class="inp" inputmode="numeric" name="searches" placeholder="${esc(s?.searches ?? '')}"><div class="small" data-d="searches">${s?.searches != null ? `前回 ${s.searches}` : ''}</div></div>
      <div><label>閲覧</label><input class="inp" inputmode="numeric" name="views" placeholder="${esc(s?.views ?? '')}"><div class="small" data-d="views">${s?.views != null ? `前回 ${s.views}` : ''}</div></div>
      <div><label>いいね</label><input class="inp" inputmode="numeric" name="likes" placeholder="${esc(s?.likes ?? '')}"><div class="small" data-d="likes">${s?.likes != null ? `前回 ${s.likes}` : ''}</div></div></div><div class="small" data-warn></div></div>`);
    const show = () => {
      for (const k of ['searches', 'views', 'likes']) {
        const x = intOrNull(el.querySelector(`[name=${k}]`).value), out = el.querySelector(`[data-d=${k}]`);
        if (x == null || Number.isNaN(x)) { out.innerHTML = s?.[k] != null ? `<span class="muted">前回 ${s[k]}</span>` : ''; continue; }
        out.innerHTML = s?.[k] != null ? `<span style="color:${x > s[k] ? 'var(--ok)' : x < s[k] ? 'var(--danger)' : 'var(--muted)'}">${sgn(x - s[k])}</span>` : '<span class="muted">初回</span>';
      }
      const px = intOrNull(el.querySelector('[name=price]').value), w = el.querySelector('[data-warn]');
      if (px != null && !Number.isNaN(px) && px !== i.current_price) {
        const q = profitInfo(i, prefs, px), q0 = profitInfo(i, prefs);
        el.querySelector('[data-d=price]').innerHTML = i.current_price != null ? `<span class="muted">前回 ${yen(i.current_price)}</span>` : '';
        w.innerHTML = q.complete ? `価格変更後の利益 <b>${yen(q.profit)}</b>（${pctTxt(q.rate)}）${q0.complete ? `・変更前 ${yen(q0.profit)}` : ''}${q.profit < prefs.minProfit ? `<div class="mc-warn">利益が${prefs.minProfit ? `最低ライン ${yen(prefs.minProfit)}` : '出ません'}を下回ります</div>` : ''}` : `<span class="muted">${esc(q.missing.join('・'))}が未入力のため利益は計算しません</span>`;
      } else { el.querySelector('[data-d=price]').innerHTML = ''; w.innerHTML = ''; }
    };
    el.querySelectorAll('input,select').forEach((x) => x.addEventListener('input', show));
    ul.appendChild(el);
  });
  const save = async () => {
    let changed = 0, bad = 0;
    const at = new Date().toISOString();
    for (const el of ul.querySelectorAll('[data-id]')) {
      const i = L.find((x) => x.id === el.dataset.id);
      const g = (k) => intOrNull(el.querySelector(`[name=${k}]`).value);
      const vals = { price: g('price'), views: g('views'), likes: g('likes'), searches: g('searches') };
      if (Object.values(vals).some((x) => Number.isNaN(x) || (x != null && x < 0))) { bad++; continue; }
      const nst = el.querySelector('[name=st]').value, ost = mStatus(i);
      const row = { ...i };
      let dirty = false;
      const stt = addStats(i, vals, at); if (stt) { row.stats = stt; dirty = true; }
      if (vals.price != null && vals.price !== i.current_price) { row.current_price = vals.price; row.price_log = addPrice(i, vals.price, at) || i.price_log; dirty = true; }
      if (nst !== ost) {
        dirty = true;
        row.m_status = nst; row.status = BIZ_OF[nst];
        if ((nst === 'listed' || nst === 'stopped') && !row.listed_on) row.listed_on = t0 >= i.purchased_on ? t0 : i.purchased_on;
        if (nst === 'trading' && !isSold(i)) {
          const sp = row.current_price ?? row.planned_price;
          if (sp == null) { bad++; continue; }
          Object.assign(row, { sold_on: t0 >= (row.listed_on || i.purchased_on) ? t0 : row.listed_on || i.purchased_on, sale_price: sp, sales_fee: feeOf(sp, prefs.feeRate), shipping_fee: row.ship_plan ?? null, channel: 'メルカリ', listed_on: row.listed_on || i.purchased_on });
        }
        if (ost === 'trading' && (nst === 'listed' || nst === 'stopped' || nst === 'preparing')) Object.assign(row, { sold_on: null, sale_price: null, sales_fee: null, shipping_fee: null });
      }
      if (!dirty) continue;
      await saveRow('biz_items', row);
      changed++;
    }
    if (bad) toast(`${bad}点は保存していません（数字でない入力、または「取引中」にする商品の価格が未入力）`, 'err');
    else toast(changed ? `${changed}点を更新しました` : '変更はありませんでした');
    if (changed) mc.rerender();
  };
  card.querySelector('[data-a=save]').onclick = save;
  card.querySelector('[data-a=save2]').onclick = save;
  c.appendChild(card);
}

// ============ 販売・利益分析 ============
function periodRange(kind, t0) {
  if (kind === 'day') return [t0, t0, '今日'];
  if (kind === 'week') { const s = weekStart(t0); return [s, addDays(s, 6), '今週（月〜日）']; }
  if (kind === 'month') return [`${t0.slice(0, 7)}-01`, `${t0.slice(0, 7)}-31`, `${Number(t0.slice(5, 7))}月`];
  return [`${t0.slice(0, 4)}-01-01`, `${t0.slice(0, 4)}-12-31`, `${t0.slice(0, 4)}年`];
}
async function analysis(c, mc) {
  const { items, t0, prefs, params, d } = mc;
  const k = ['day', 'week', 'month', 'year'].includes(params.p) ? params.p : 'month';
  const ps = h(`<div class="chips" style="margin-bottom:10px">${[['day', '日'], ['week', '週'], ['month', '月'], ['year', '年']].map(([x, l]) => `<button class="chip ${x === k ? 'active' : ''}" data-p="${x}">${l}</button>`).join('')}</div>`);
  ps.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => mc.go('analysis', `&p=${b.dataset.p}`); });
  c.appendChild(ps);
  const [s, e, label] = periodRange(k, t0);
  const r = periodStats(items, s, e, t0, prefs);
  const inv = inventory(items);
  const g = h('<div class="grid g4"></div>');
  [[`${label}の売上`, yen(r.sales), `売却 ${r.sold}点`], [`${label}の純利益`, r.profitCount ? yen(r.profit) : '—', r.missingCost ? `${r.missingCost}点は原価等が未入力で除外` : '実績'],
    ['出品数', `${r.listed}<small>点</small>`, `この期間に出品した数`], ['販売率', pctTxt(r.sellRate), `期間中に出品していた ${r.active}点のうち売れた割合`],
    ['平均販売価格', r.avgPrice != null ? yen(Math.round(r.avgPrice)) : '—', ''], ['平均利益', r.avgProfit != null ? yen(Math.round(r.avgProfit)) : '—', '原価が入力済みの商品だけ'],
    ['平均販売日数', r.avgDays != null ? `${r.avgDays.toFixed(1)}<small>日</small>` : '—', '出品から売れるまで'], ['在庫', `${inv.count}<small>点</small>`, `在庫金額 ${yen(inv.amount)}`]]
    .forEach(([l, v, sub]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:22px">${v}</div><div class="sub">${sub}</div></div>`)));
  c.appendChild(g);
  // 商品別の利益率
  const sold = items.filter(isSold).map((i) => ({ i, p: profitInfo(i, prefs) })).sort((a, b) => (b.p.rate ?? -1e9) - (a.p.rate ?? -1e9));
  const tc = h(`<div class="card section-gap"><h2><span>商品別の利益率（売れた商品）</span><span class="small muted">${sold.length}点</span></h2>${sold.length ? `<div class="tbl-wrap"><table class="mc-tbl"><tr><th>No.</th><th>商品</th><th class="r">販売価格</th><th class="r">純利益</th><th class="r">利益率</th><th class="r">日数</th></tr>${sold.map(({ i, p }) => `<tr><td>${esc(i.mgmt_no)}</td><td>${esc(i.name)}</td><td class="r">${yen(p.price)}</td><td class="r">${p.complete ? yen(p.profit) : '未入力あり'}</td><td class="r">${p.complete ? pctTxt(p.rate) : '—'}</td><td class="r">${daysListed(i, t0) ?? '—'}</td></tr>`).join('')}</table></div>` : '<div class="empty">まだ売れた商品はありません</div>'}</div>`);
  c.appendChild(tc);
  // 売れた・売れない比較
  const cp = compare(items, t0, prefs, d.catName);
  const top = (arr) => (arr.length ? arr.slice(0, 3).map(([kk, v]) => `${esc(kk)}（${v}）`).join('・') : '—');
  const f1 = (v, u = '') => (v == null ? '—' : `${Math.round(v).toLocaleString('ja-JP')}${u}`);
  const row = (l, a, b) => `<tr><td>${l}</td><td>${a}</td><td>${b}</td></tr>`;
  const cc = h(`<div class="card section-gap"><h2><span>売れた商品と売れていない商品の比較</span></h2>
    ${cp.enough ? '' : `<div class="mc-note">売れた ${cp.sold.count}点・売れていない ${cp.unsold.count}点のため、まだ傾向は断定できません（各5点以上で比較の目安になります）。</div>`}
    <div class="tbl-wrap"><table class="mc-tbl"><tr><th></th><th>売れた（${cp.sold.count}）</th><th>出品${prefs.unsoldDays}日以上 売れていない（${cp.unsold.count}）</th></tr>
    ${row('多いブランド', top(cp.sold.brand), top(cp.unsold.brand))}${row('多いカテゴリー', top(cp.sold.category), top(cp.unsold.category))}${row('商品の状態', top(cp.sold.condition), top(cp.unsold.condition))}
    ${row('平均価格', cp.sold.price != null ? yen(Math.round(cp.sold.price)) : '—', cp.unsold.price != null ? yen(Math.round(cp.unsold.price)) : '—')}${row('平均仕入れ価格', cp.sold.cost != null ? yen(Math.round(cp.sold.cost)) : '—', cp.unsold.cost != null ? yen(Math.round(cp.unsold.cost)) : '—')}
    ${row('平均利益率', pctTxt(cp.sold.rate), `${pctTxt(cp.unsold.rate)}（見込み）`)}${row('平均日数', f1(cp.sold.days, '日（販売まで）'), f1(cp.unsold.days, '日（経過）'))}
    ${row('写真の枚数（平均）', f1(cp.sold.photos, '枚'), f1(cp.unsold.photos, '枚'))}${row('タイトルの文字数', f1(cp.sold.titleLen, '字'), f1(cp.unsold.titleLen, '字'))}${row('説明文の文字数', f1(cp.sold.descLen, '字'), f1(cp.unsold.descLen, '字'))}</table></div>
    ${cp.byBrand.length ? `<h3 style="margin:12px 0 4px">ブランド別の販売率（2点以上）</h3>${cp.byBrand.slice(0, 8).map((x) => `<div class="kv"><span>${esc(x.k)}</span><span>${x.sold}/${x.total}点・${pctTxt(x.rate)}</span></div>`).join('')}` : ''}
    ${cp.byCat.length ? `<h3 style="margin:12px 0 4px">カテゴリー別の販売率（2点以上）</h3>${cp.byCat.slice(0, 8).map((x) => `<div class="kv"><span>${esc(x.k)}</span><span>${x.sold}/${x.total}点・${pctTxt(x.rate)}</span></div>`).join('')}` : ''}
    <p class="small muted" style="margin:8px 0 0">写真・説明文は入力された商品だけで比べています。比較は傾向をつかむための参考で、売れた理由を断定するものではありません。</p></div>`);
  c.appendChild(cc);
}

// ============ 改善提案 ============
async function suggest(c, mc) {
  const { items, t0, prefs } = mc;
  const base = baseline(items, t0);
  const L = items.filter((i) => mStatus(i) === 'listed').map((i) => ({ i, r: diagnose(i, base, t0, prefs) }));
  c.appendChild(h(`<div class="card"><p class="small muted" style="margin:0">入力された検索数・閲覧数・いいね数・出品日数から、見直す候補を出します。原因は断定できないため、すべて「仮説」です。${base.n >= 5 ? `比較の基準：数値が入力された商品${base.n}点の中央値。` : `数値が入力された商品が${base.n}点のため、自分の商品同士の比較はまだできません（5点以上で比較）。一般的な目安だけで判断しています。`}</p></div>`));
  const groups = [['issue', '見直し候補'], ['nodata', '分析できない（データ不足）'], ['early', '出品から日が浅い'], ['ok', '目立った問題なし']];
  groups.forEach(([k, l]) => {
    const g = L.filter((x) => x.r.state === k);
    if (!g.length) return;
    const card = h(`<div class="card section-gap"><h2><span>${l}</span><span class="small muted">${g.length}点</span></h2><div></div></div>`);
    const box = card.querySelector('div:last-child');
    g.forEach(({ i, r }) => {
      const el = h(`<div style="padding:8px 0;border-bottom:1px solid var(--line);cursor:pointer"><div class="t"><span class="mc-no">${esc(i.mgmt_no)}</span>${esc(i.name)}</div>
        ${r.items.length ? r.items.map((x) => `<div class="mc-sug"><b>${esc(x.title)}</b> <span class="badge badge-est">仮説</span><div class="small">${esc(x.hint)}</div><div class="small muted">根拠：${esc(x.basis)}</div></div>`).join('') : `<div class="small muted">${esc(r.reason)}</div>`}</div>`);
      el.onclick = async () => { if (await detail(mc, i)) mc.rerender(); };
      box.appendChild(el);
    });
    c.appendChild(card);
  });
  if (!L.length) c.appendChild(h('<div class="card section-gap"><div class="empty">出品中の商品がありません</div></div>'));
}

// ============ 販売履歴 ============
async function history(c, mc) {
  const { items, prefs, t0 } = mc;
  const sold = items.filter(isSold).sort((a, b) => (b.sold_on || '').localeCompare(a.sold_on || ''));
  const byMonth = {};
  sold.forEach((i) => { const m = (i.sold_on || '').slice(0, 7); (byMonth[m] = byMonth[m] || []).push(i); });
  if (!sold.length) { c.appendChild(h('<div class="card"><div class="empty">まだ売れた商品はありません</div></div>')); return; }
  Object.entries(byMonth).forEach(([m, L]) => {
    const pis = L.map((i) => profitInfo(i, prefs));
    const card = h(`<div class="card section-gap"><h2><span>${Number(m.slice(0, 4))}年${Number(m.slice(5))}月</span><span class="small muted">${L.length}点・売上 ${yen(L.reduce((a, i) => a + (i.sale_price || 0), 0))}・純利益 ${yen(pis.filter((p) => p.complete).reduce((a, p) => a + p.profit, 0))}${pis.some((p) => !p.complete) ? '（未入力の商品を除く）' : ''}</span></h2><div class="list"></div></div>`);
    L.forEach((i, k) => {
      const p = pis[k];
      const li = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t"><span class="mc-no">${esc(i.mgmt_no)}</span>${esc(i.name)}</div><div class="s">${jpDate(i.sold_on)}・${stBadge(mStatus(i))}・${daysListed(i, t0) ?? '—'}日で販売</div></div>
        <span class="v" style="text-align:right">${yen(i.sale_price)}<br><span class="small" style="color:${p.complete ? (p.profit < 0 ? 'var(--danger)' : 'var(--ok)') : 'var(--muted)'}">${p.complete ? `利益 ${yen(p.profit)}` : '原価等未入力'}</span></span></div>`);
      li.onclick = async () => { if (await detail(mc, i)) mc.rerender(); };
      card.querySelector('.list').appendChild(li);
    });
    c.appendChild(card);
  });
}

// ============ 週次・月次レポート ============
async function reportView(c, mc) {
  const { items, t0, prefs, params, d } = mc;
  const kind = params.r === 'week' ? 'week' : 'month';
  const off = Math.min(0, Number(params.o) || 0);
  let s, e, label;
  if (kind === 'week') { s = addDays(weekStart(t0), off * 7); e = addDays(s, 6); label = `${jpDate(s)}〜${jpDate(e)}`; }
  else { const dd = new Date(Number(t0.slice(0, 4)), Number(t0.slice(5, 7)) - 1 + off, 1); const ym = `${dd.getFullYear()}-${String(dd.getMonth() + 1).padStart(2, '0')}`; s = `${ym}-01`; e = `${ym}-31`; label = `${dd.getFullYear()}年${dd.getMonth() + 1}月`; }
  const nav = h(`<div class="row" style="gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap"><div class="chips"><button class="chip ${kind === 'week' ? 'active' : ''}" data-r="week">週次</button><button class="chip ${kind === 'month' ? 'active' : ''}" data-r="month">月次</button></div>
    <button class="btn btn-sm" data-o="${off - 1}">← 前</button><b>${label}</b>${off < 0 ? `<button class="btn btn-sm" data-o="${off + 1}">次 →</button>` : ''}</div>`);
  nav.querySelectorAll('[data-r]').forEach((b) => { b.onclick = () => mc.go('report', `&r=${b.dataset.r}`); });
  nav.querySelectorAll('[data-o]').forEach((b) => { b.onclick = () => mc.go('report', `&r=${kind}&o=${b.dataset.o}`); });
  c.appendChild(nav);
  const r = report(items, s, e, t0, prefs, d.catName);
  const li = (a, empty) => (a.length ? `<ul style="margin:4px 0 0;padding-left:20px">${a.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="small muted" style="margin:4px 0 0">${empty}</p>`);
  c.appendChild(h(`<div class="card"><h2><span>${kind === 'week' ? '週次' : '月次'}レポート</span><span class="small muted">自動作成・${dt(new Date().toISOString())}時点</span></h2>
    <div class="grid g3" style="margin-bottom:8px"><div><div class="small muted">売上</div><b style="font-size:20px">${yen(r.ps.sales)}</b></div><div><div class="small muted">純利益</div><b style="font-size:20px">${r.ps.profitCount ? yen(r.ps.profit) : '—'}</b>${r.ps.missingCost ? `<div class="small muted">${r.ps.missingCost}点は未入力で除外</div>` : ''}</div><div><div class="small muted">販売数</div><b style="font-size:20px">${r.ps.sold}点</b><div class="small muted">出品 ${r.ps.listed}点</div></div></div>
    ${r.dataNote ? `<div class="mc-note">${r.dataNote}</div>` : ''}
    <div class="kv"><span>平均販売日数</span><span>${r.ps.avgDays != null ? `${r.ps.avgDays.toFixed(1)}日` : '—'}</span></div><div class="kv"><span>前の期間</span><span>売上 ${yen(r.prev.sales)}・${r.prev.sold}点</span></div>
    <h3 style="margin:12px 0 0">良かった点</h3>${li(r.good, 'この期間の記録からは挙げられる点がありません')}
    <h3 style="margin:12px 0 0">商品ごとの成果</h3>${r.results.length ? `<div class="tbl-wrap"><table class="mc-tbl"><tr><th>No.</th><th>商品</th><th class="r">販売価格</th><th class="r">純利益</th><th class="r">利益率</th><th class="r">日数</th></tr>${r.results.map((x) => `<tr><td>${esc(x.no)}</td><td>${esc(x.name)}</td><td class="r">${yen(x.price)}</td><td class="r">${x.profit != null ? yen(x.profit) : '未入力あり'}</td><td class="r">${pctTxt(x.rate)}</td><td class="r">${x.days ?? '—'}</td></tr>`).join('')}</table></div>` : '<p class="small muted" style="margin:4px 0 0">この期間に売れた商品はありません</p>'}
    <h3 style="margin:12px 0 0">売れた商品の特徴</h3>${li(r.soldFeat, 'この期間に売れた商品はありません')}
    <h3 style="margin:12px 0 0">売れていない商品の特徴（現在）</h3>${li(r.unsoldFeat, `出品${prefs.unsoldDays}日以上売れていない商品はありません`)}
    <h3 style="margin:12px 0 0">改善点（仮説）</h3>${li(r.improve, '数値が入力された出品中の商品から、見直し候補は見つかりませんでした')}
    <h3 style="margin:12px 0 0">次に実行すること</h3>${li(r.next, '')}</div>`));
}

// ============ 取得方法・設定 ============
async function status(c, mc) {
  const { prefs, items } = mc;
  const lastStat = items.map((i) => latestStats(i)?.at).filter(Boolean).sort().pop();
  const lastEdit = items.map((i) => i.updated_at).filter(Boolean).sort().pop();
  const T = [
    ['出品商品一覧', '30分ごと', 'URLの貼り付けで登録'], ['商品価格・ステータス', '30分ごと', '本人が変更を記録（詳細・数値の更新）'], ['売却・取引状況', '15分ごと', '本人が「売れた」を記録'],
    ['閲覧数・検索数・いいね数', '6時間ごと', `本人が入力（${prefs.statsDays}日以上たつと「要更新」表示）`], ['売上・利益集計', '1時間ごと', '画面を開くたびに自動で再計算'], ['全商品の詳細分析', '1日1回', '画面を開くたびに自動で再計算'],
  ];
  c.appendChild(h(`<div class="card"><h2><span>自動更新について</span></h2>
    <div class="mc-note" style="margin-bottom:10px">メルカリからの自動読み取り・定期更新は行っていません。理由：①個人のメルカリアカウント向けの公式API（データ取得の窓口）が公開されていない（公開されているのはメルカリShops向け）、②プログラムでページを読み取る方法は規約に触れるおそれがある、③iPhoneのSafari・ホーム画面アプリは、アプリを閉じている間の定期処理（バックグラウンド更新）に対応していない。</div>
    <div class="tbl-wrap"><table class="mc-tbl"><tr><th>項目</th><th>指示の間隔</th><th>実際の方法</th></tr>${T.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td></tr>`).join('')}</table></div>
    <div class="kv" style="margin-top:10px"><span>最後に数値を入力した日時</span><span>${lastStat ? dt(lastStat) : 'なし'}</span></div>
    <div class="kv"><span>最後に商品を更新した日時</span><span>${lastEdit ? dt(lastEdit) : 'なし'}</span></div>
    <p class="small muted" style="margin:8px 0 0">メルカリのパスワード・ログイン情報は保存しません。自動で取れない数値を、取れたように表示することはありません。</p></div>`));
  const sc = h(`<div class="card section-gap"><h2><span>設定</span></h2>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>販売手数料（%）</label><input inputmode="decimal" name="feeRate" value="${prefs.feeRate}"></div><div class="field" style="flex:1 1 0"><label>最低利益（円・これ未満で警告）</label><input inputmode="numeric" name="minProfit" value="${prefs.minProfit}"></div></div>
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 0"><label>「要更新」にする日数</label><input inputmode="numeric" name="statsDays" value="${prefs.statsDays}"></div><div class="field" style="flex:1 1 0"><label>「売れていない」とみなす出品日数</label><input inputmode="numeric" name="unsoldDays" value="${prefs.unsoldDays}"></div></div>
    <p class="small muted" style="margin:0 0 8px">販売手数料の初期値は10%（2026年6月時点のメルカリの手数料）。変更されたらここを直してください。売れた商品は、記録した時の手数料をそのまま使います。</p>
    <button class="btn btn-primary btn-sm" data-a="save">保存</button></div>`);
  sc.querySelector('[data-a=save]').onclick = async () => {
    const g = (k) => Number(sc.querySelector(`[name=${k}]`).value);
    const p = { feeRate: g('feeRate'), minProfit: Math.round(g('minProfit')), statsDays: Math.round(g('statsDays')), unsoldDays: Math.round(g('unsoldDays')) };
    if (!(p.feeRate >= 0 && p.feeRate <= 50) || !(p.minProfit >= 0) || !(p.statsDays >= 1) || !(p.unsoldDays >= 1)) { toast('数値を確認してください', 'err'); return; }
    await setPrefs(p); toast('保存しました'); mc.rerender();
  };
  c.appendChild(sc);
}
