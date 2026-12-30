// 思い出アルバム：ページの編集画面。元の写真には触らず、album.pages の配置だけを書き換える
import { PW, PH, COLORS, BORDER, BOTTOM, fitFrame, bbox, unitsOf, sortPhotos } from '../albumLayout.js';
import { FONTS, STICKERS, TINTS, loadFonts, measure, wrapText, drawItem, drawPage } from '../albumDraw.js';
import { saveAlbum, friendly, thumbUrl, loadImage, loadThumb, cached } from '../albumStore.js';
import { uid } from '../db.js';
import { h, esc, toast, modal, confirmDialog } from '../util.js';

const STEPS = 80, SAVE_MS = 600, SPINE = 60, KEEP = 80; // KEEP：動かしてもページの中に残す幅
const RAD = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const norm = (d) => { const x = ((d + 180) % 360 + 360) % 360 - 180; return Math.abs(x) < 1.5 ? 0 : Math.round(x * 10) / 10; }; // まっすぐ付近は0度に寄せる
const turn = (x, y, deg) => { const c = Math.cos(deg * RAD), s = Math.sin(deg * RAD); return { x: x * c - y * s, y: x * s + y * c }; };

const INKS = [[COLORS.ink, '墨'], ['#5E5A50', 'グレー'], ['#8A6248', '茶'], ['#5F6752', '深緑'], ['#A9655C', 'くすみ赤'], ['#5E7888', '青'], ['#FFFDF7', '白']];
const PAPERS = [[COLORS.cream, 'クリーム'], ['#FFFDF8', '白'], ['#EFE6D8', '生成り'], [COLORS.kraft, 'クラフト'], ['#A9B09B', 'セージ'], ['#EBD8D3', 'ピンク'], ['#D6DEE2', '水色']];
const TEXTURES = { paper: '紙', dots: 'ドット', grid: '方眼', kraft: 'クラフト', plain: '無地' };
const TINT_NAMES = { pink: 'ピンク', sage: 'セージ', kraft: 'クラフト', brown: '茶', blue: '青', yellow: '黄', ink: '墨' };
const LABELS = [['#FBF8F1', '白'], [COLORS.cream, 'クリーム'], [COLORS.kraft, 'クラフト'], ['#DDE0D3', 'セージ'], ['#EBD8D3', 'ピンク'], ['#D6DEE2', '水色']];
const SHAPES = { orig: ['元の比率', null], square: ['正方形', 1], tall: ['縦長', 3 / 4], wide: ['横長', 4 / 3] };

const I = {
  undo: '<path d="M8 5 4 9l4 4"/><path d="M4 9h10a5.5 5.5 0 0 1 0 11h-4"/>', redo: '<path d="m16 5 4 4-4 4"/><path d="M20 9H10a5.5 5.5 0 0 0 0 11h4"/>',
  prev: '<path d="m15 5-7 7 7 7"/>', next: '<path d="m9 5 7 7-7 7"/>', check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>', close: '<path d="m6 6 12 12M18 6 6 18"/>', down: '<path d="m6 9.5 6 6 6-6"/>',
  photo: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.7" cy="10" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4"/>', text: '<path d="M5 7V5h14v2M12 5v14M9 19h6"/>',
  deco: '<path d="M12 4.2c1.7 3.9 3.9 6.1 7.8 7.8-3.9 1.7-6.1 3.9-7.8 7.8-1.7-3.9-3.9-6.1-7.8-7.8 3.9-1.7 6.1-3.9 7.8-7.8Z"/>', paper: '<path d="M6 3.5h8.5L19 8v12.5H6z"/><path d="M14.5 3.5V8H19M9 12.5h7M9 16h7"/>',
  page: '<rect x="4" y="6.5" width="11" height="14" rx="1.5"/><path d="M8 6.5v-3h12v14h-5"/>', addpage: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M12 8.5v7M8.5 12h7"/>',
  swap: '<path d="M4 8.5h14l-3.5-3.5M20 15.5H6L9.5 19"/>', crop: '<path d="M7 3v14h14M3 7h14v14"/>', angle: '<path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7"/><path d="M19.8 3.5v4.3h-4.3"/>',
  front: '<path d="M4 14V4h10"/><rect x="9" y="9" width="11" height="11" rx="1.5" fill="currentColor" fill-opacity=".28"/>', back: '<rect x="4" y="4" width="11" height="11" rx="1.5" stroke-dasharray="2.5 2.5"/><path d="M19 10v10H9"/>',
  remove: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M8.5 12h7"/>', trash: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13M10 11v5.5M14 11v5.5"/>',
  edit: '<path d="M4.5 19.5 5.7 15 16 4.7l3.3 3.3L9 18.3z"/><path d="m13.8 7 3.2 3.2"/>', font: '<path d="M4 18 9 6l5 12M5.8 14h6.4"/><circle cx="17.5" cy="15.5" r="2.5"/><path d="M20 13v5"/>', size: '<path d="M14 4h6v6M10 20H4v-6M20 4l-6.5 6.5M4 20l6.5-6.5"/>',
  color: '<path d="M12 3.5s6 6.2 6 10.4a6 6 0 0 1-12 0C6 9.700 12 3.500 12 3.500Z"/>', opacity: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" fill-opacity=".35"/>',
  left: '<path d="M4 6h16M4 10.700h10M4 15.300h16M4 20h8"/>', center: '<path d="M4 6h16M7 10.700h10M4 15.300h16M8 20h8"/>', right: '<path d="M4 6h16M10 10.700h10M4 15.300h16M12 20h8"/>',
  kind: '<path d="m12 4 2.400 5 5.500.700-4 3.800 1 5.500-4.900-2.700L7.100 19l1-5.500-4-3.800 5.500-.700z"/>', reset: '<path d="M4.500 12a7.500 7.500 0 1 0 2.600-5.700"/><path d="M4.200 3.500v4.300h4.300"/>',
  orig: '<rect x="4" y="6" width="16" height="12" rx="1.500" stroke-dasharray="3 2.500"/>', square: '<rect x="5.500" y="5.500" width="13" height="13" rx="1.500"/>', tall: '<rect x="7" y="4" width="10" height="16" rx="1.500"/>', wide: '<rect x="4" y="7" width="16" height="10" rx="1.500"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;

let cssP = null;
function loadCss() {
  cssP ||= new Promise((ok) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/albumEdit.css', import.meta.url).href; l.onload = ok; l.onerror = () => { l.remove(); cssP = null; ok(); }; document.head.appendChild(l); });
  return cssP;
}

// ---------- 部品の大きさ・当たり判定 ----------
const mid = (it) => it.type === 'tape' || it.type === 'sticker';
const texty = (it) => it?.type === 'text' || it?.type === 'note';
function dim(it) { return it.type === 'sticker' ? { w: it.size, h: it.size } : { w: it.w, h: it.type === 'text' ? measure(it) : it.h }; }
function center(it) { if (mid(it)) return { x: it.x, y: it.y }; const d = dim(it); return { x: it.x + d.w / 2, y: it.y + d.h / 2 }; }
function setCenter(it, c) { if (mid(it)) { it.x = c.x; it.y = c.y; return; } const d = dim(it); it.x = c.x - d.w / 2; it.y = c.y - d.h / 2; }
const outer = (it) => bbox({ ...it, h: dim(it).h });
const local = (it, p) => { const c = center(it); return turn(p.x - c.x, p.y - c.y, -(it.rot || 0)); };
let tg = null;
function ink(it) { // 文字は、実際に字のある範囲だけ（中心から見た座標）
  const { w, h: hh } = dim(it); let x0 = -w / 2, x1 = w / 2;
  if (it.type === 'text') {
    tg ||= document.createElement('canvas').getContext('2d'); tg.font = `${it.size}px ${(FONTS[it.font] || FONTS.hand).css}`;
    const tw = Math.min(w, Math.max(it.size, ...wrapText(tg, it.text, it.w).map((l) => tg.measureText(l).width)));
    if (it.align === 'center') { x0 = -tw / 2; x1 = tw / 2; } else if (it.align === 'right') x0 = x1 - tw; else x1 = x0 + tw;
  }
  return { x0, x1, y0: -hh / 2, y1: hh / 2 };
}
const within = (b, p, m) => p.x >= b.x0 - m && p.x <= b.x1 + m && p.y >= b.y0 - m && p.y <= b.y1 + m;
function inkX(it) { const b = ink(it), c = center(it), xs = [[b.x0, b.y0], [b.x1, b.y0], [b.x0, b.y1], [b.x1, b.y1]].map(([x, y]) => c.x + turn(x, y, it.rot || 0).x); return [Math.min(...xs), Math.max(...xs)]; }
function keepIn(it) { // 必ず一部はページの中に残す
  const b = outer(it), mx = Math.min(KEEP, b.w), my = Math.min(KEEP, b.h), c = center(it);
  setCenter(it, { x: c.x + Math.max(0, mx - (b.x + b.w)) - Math.max(0, b.x - (PW - mx)), y: c.y + Math.max(0, my - (b.y + b.h)) - Math.max(0, b.y - (PH - my)) });
}
// 写真に貼ってあるテープは、写真と一緒に動かす
function tapesOf(page, it) {
  if (it.type !== 'photo') return [];
  const at = page.items.indexOf(it), edge = (p, t) => { const q = local(p, t); return Math.abs(q.x) <= p.w / 2 ? Math.abs(q.y + p.h / 2) : 99; };
  return page.items.filter((t, i) => t.type === 'tape' && i > at && edge(it, t) <= 30 && !page.items.some((p, j) => p !== it && p.type === 'photo' && j < i && edge(p, t) < edge(it, t)));
}
function pinTapes(page, it) {
  const list = tapesOf(page, it).map((t) => ({ t, q: local(it, t), rot: (t.rot || 0) - (it.rot || 0) })), w = it.w, hh = it.h;
  return () => { const c = center(it); for (const { t, q, rot } of list) { const v = turn(q.x * (it.w / w), q.y + (hh - it.h) / 2, it.rot || 0); t.x = c.x + v.x; t.y = c.y + v.y; t.rot = norm((it.rot || 0) + rot); } };
}
const inner = (it) => ({ w: it.w - BORDER * 2, h: it.h - BORDER - BOTTOM });
function scaleItem(it, b, s) { // b：始めた時の大きさ。縦横の比率は変えない
  const lim = (v, lo, hi) => { s = clamp(s, Math.min(1, lo / v), Math.max(1, hi / v)); };
  if (it.type === 'photo') { const f = inner(b); lim(Math.min(f.w, f.h), 90, 1400); lim(Math.max(f.w, f.h), 90, 1400); it.w = f.w * s + BORDER * 2; it.h = f.h * s + BORDER + BOTTOM; }
  else if (it.type === 'sticker') { lim(b.size, 28, 520); it.size = b.size * s; }
  else if (it.type === 'text') { lim(b.size, 16, 220); it.size = b.size * s; it.w = b.w * s; }
  else { lim(b.w, it.type === 'tape' ? 50 : 160, 1000); lim(b.h, it.type === 'tape' ? 16 : 70, 1000); it.w = b.w * s; it.h = b.h * s; if (it.type === 'note') it.size = clamp((b.size || 30) * s, 16, 110); }
}
function reshape(it, a) { // 同じ中心・ほぼ同じ面積のまま、中の写真を縦横比 a にする
  const c = center(it), f = inner(it), A = f.w * f.h, k = Math.min(1, (PW - 60 - BORDER * 2) / Math.sqrt(A * a), (PH - 60 - BORDER - BOTTOM) / Math.sqrt(A / a));
  Object.assign(it, fitFrame(a, Math.sqrt(A * a) * k + BORDER * 2, Math.sqrt(A / a) * k + BORDER + BOTTOM)); setCenter(it, c);
}

// ---------- 編集画面 ----------
export async function openEditor({ album, photos, pageIndex = 0, onClose }) {
  if (!album.pages?.length) { await onClose?.(album); return null; }
  await Promise.all([loadCss(), loadFonts()]);
  const byId = new Map(photos.map((p) => [p.id, p])), sorted = sortPhotos(photos);
  const root = h(`<div class="mem mem-edit" data-keep role="dialog" aria-modal="true" aria-label="ページの編集">
    <header class="me-head"><button type="button" class="me-done">完了</button><div class="me-status" role="status"></div>
      <button type="button" class="me-ic" data-a="undo" aria-label="元に戻す">${icon('undo')}</button><button type="button" class="me-ic" data-a="redo" aria-label="やり直す">${icon('redo')}</button></header>
    <div class="me-err" role="alert" hidden><span></span><button type="button">もう一度保存</button></div>
    <div class="me-stage"><div class="me-page"><canvas></canvas><div class="me-spine" hidden><span>とじ目に近いです</span></div><div class="me-sel" hidden></div><div class="me-handle" hidden>${icon('size')}</div></div></div>
    <nav class="me-nav"><button type="button" class="me-ic" data-a="prev" aria-label="前のページ">${icon('prev')}</button><div class="me-no"></div><button type="button" class="me-ic" data-a="next" aria-label="次のページ">${icon('next')}</button></nav>
    <section class="me-panel" hidden></section>
    <div class="me-tools" role="toolbar" aria-label="編集の道具"></div>
    <div class="me-sheet" hidden><div class="me-sheet-in"></div></div></div>`);
  const $ = (s) => root.querySelector(s), stage = $('.me-stage'), pageEl = $('.me-page'), cv = $('canvas'), selEl = $('.me-sel'), handle = $('.me-handle'), spineEl = $('.me-spine'), panelEl = $('.me-panel'), toolsEl = $('.me-tools'), sheet = $('.me-sheet');
  let cur = clamp(pageIndex | 0, 0, album.pages.length - 1), selId = null, panel = null, crop = false, k = 1, closed = false, closing = false;
  const page = () => album.pages[cur], sel = () => page().items.find((i) => i.id === selId) || null;

  // ----- 描画 -----
  const imgs = new Map(); let raf = 0;
  const redraw = () => { raf ||= requestAnimationFrame(() => { raf = 0; if (!closed) paint(); }); };
  function paint() {
    const px = Math.round(pageEl.clientWidth * Math.min(3, window.devicePixelRatio || 1)); if (!px) return;
    if (cv.width !== px) { cv.width = px; cv.height = Math.round(px * PH / PW); }
    drawPage(cv.getContext('2d'), page(), px, (id) => imgs.get(id) || cached(id));
    paintSel();
  }
  let corner = 0;
  function handleAt(it, n) { const d = dim(it), pad = 7 / k, sx = n % 2 ? -1 : 1, sy = n > 1 ? -1 : 1, c = center(it), v = turn(sx * (d.w / 2 + pad), sy * (d.h / 2 + pad), it.rot || 0); return { x: c.x + v.x, y: c.y + v.y }; }
  function paintSel() {
    const it = sel(); selEl.hidden = !it; handle.hidden = !it || crop; selEl.classList.toggle('crop', crop);
    if (!it) return;
    const d = dim(it), c = center(it), pad = crop ? 0 : 7;
    selEl.style.cssText = `width:${d.w * k + pad * 2}px;height:${d.h * k + pad * 2}px;transform:translate(${c.x * k - d.w * k / 2 - pad}px,${c.y * k - d.h * k / 2 - pad}px) rotate(${it.rot || 0}deg)`;
    if (!g) { // つまみは、画面の中に見えている角に付ける
      const s = stage.getBoundingClientRect(), r = pageEl.getBoundingClientRect(), ok = (n) => { const p = handleAt(it, n), x = r.left + p.x * k, y = r.top + p.y * k; return x > s.left + 16 && x < s.right - 16 && y > s.top + 14 && y < s.bottom - 14; };
      corner = [0, 1, 2, 3].find(ok) ?? 0;
    }
    const p = handleAt(it, corner); handle.style.transform = `translate(${p.x * k}px,${p.y * k}px) rotate(${(it.rot || 0) + (corner === 1 || corner === 2 ? 90 : 0)}deg)`;
  }
  function layout() {
    const w = Math.floor(Math.max(120, Math.min(stage.clientWidth - 24, (stage.clientHeight - 20) * PW / PH, 780)));
    pageEl.style.width = `${w}px`; pageEl.style.height = `${w * PH / PW}px`; k = w / PW; if (!closed) paint();
  }
  async function loadPage() {
    const ids = page().items.filter((i) => i.type === 'photo').map((i) => i.photoId);
    for (const id of imgs.keys()) if (!ids.includes(id)) imgs.delete(id);
    await Promise.all(ids.map(async (id) => { if (imgs.has(id)) return; const i = await loadImage(id) || (byId.has(id) ? await loadThumb(byId.get(id)) : null); if (i && !closed && page().items.some((x) => x.photoId === id)) { imgs.set(id, i); redraw(); } }));
    if (!closed) for (const n of [cur + 1, cur - 1]) for (const i of album.pages[n]?.items || []) if (i.type === 'photo') loadImage(i.photoId); // 前後のページも先に読む
  }

  // ----- 保存・元に戻す -----
  const shot = () => JSON.stringify({ pages: album.pages, title: album.title, place: album.place });
  let snap = shot(), dirty = false, timer = 0, saving = null, savedOnce = false, home = cur; const undo = [], redo = [];
  function status(err) {
    const s = $('.me-status'); s.textContent = err ? '保存できません' : dirty || saving ? '保存中…' : savedOnce ? '保存しました' : ''; s.classList.toggle('ng', !!err);
    $('.me-err').hidden = !err; if (err) $('.me-err span').textContent = friendly(err);
  }
  function flush() {
    clearTimeout(timer); timer = 0;
    if (saving) return saving; if (!dirty) return Promise.resolve(true);
    return (saving = (async () => {
      let err = null;
      while (dirty && !err) { dirty = false; status(); try { await saveAlbum(album); savedOnce = true; } catch (e) { dirty = true; err = e; } }
      saving = null; status(err); return !err;
    })());
  }
  const changed = () => { album.edited = true; dirty = true; status(); clearTimeout(timer); timer = setTimeout(flush, SAVE_MS); };
  function commit() { // 1回の操作につき1段階。変わっていなければ何もしない
    const now = shot(); if (now === snap) return;
    undo.push({ s: snap, from: home, to: cur }); home = cur; if (undo.length > STEPS) undo.shift(); redo.length = 0; snap = now; changed(); head();
  }
  function step(from, to) {
    if (g || !from.length) return; commit(); if (!from.length) return;
    const e = from.pop(), o = JSON.parse(e.s); to.push({ ...e, s: snap }); snap = e.s;
    album.pages = o.pages; album.title = o.title; album.place = o.place;
    const n = clamp(from === undo ? e.from : e.to, 0, album.pages.length - 1); // 変えたページを見せる
    if (n !== cur) { selId = null; panel = null; crop = false; } home = cur = n;
    if (!sel()) { selId = null; crop = false; if (panel !== 'bg' && panel !== 'deco' && panel !== 'page') panel = null; }
    closeSheet(); changed(); loadPage(); ui();
  }
  function head() {
    $('[data-a=undo]').disabled = !undo.length; $('[data-a=redo]').disabled = !redo.length;
    $('[data-a=prev]').disabled = cur === 0; $('[data-a=next]').disabled = cur >= album.pages.length - 1;
    $('.me-no').innerHTML = `<b>${cur + 1} / ${album.pages.length}</b><small>${{ cover: '表紙', left: '左ページ', right: '右ページ' }[page().kind] || '片ページ'}</small>`;
  }
  function ui() { head(); drawTools(); drawPanel(); redraw(); }
  function select(id) { if (id === selId && !crop) { redraw(); return; } commit(); selId = id; panel = null; crop = false; ui(); }
  function go(n) { if (n < 0 || n >= album.pages.length || g) return; commit(); home = cur = n; selId = null; panel = null; crop = false; loadPage(); ui(); }
  const toggle = (p) => { commit(); panel = panel === p ? null : p; ui(); };

  // ----- 部品の変更 -----
  function change(it, fn) { const pin = pinTapes(page(), it), c = center(it); fn(it); setCenter(it, c); keepIn(it); pin(); redraw(); }
  const once = (it, fn) => { change(it, fn); commit(); ui(); };
  function freeSpot(it) { // ほかの部品となるべく重ならず、中央に近い所。とじ目側は広めに空ける
    const d = dim(it), kind = page().kind, L = kind === 'right' ? 92 : 50, R = PW - (kind === 'left' ? 92 : 50), bs = page().items.filter((o) => o.type !== 'label').map(outer); let best = null;
    const xs = R - L > d.w ? [0, 1, 2, 3, 4, 5, 6].map((i) => L + d.w / 2 + (R - L - d.w) * i / 6) : [PW / 2];
    for (const x of xs) for (let i = 0; i <= 12; i++) {
      const y = 60 + d.h / 2 + Math.max(0, PH - 120 - d.h) * i / 12, b = { x: x - d.w / 2 - 12, y: y - d.h / 2 - 12, w: d.w + 24, h: d.h + 24 };
      const over = bs.reduce((s, o) => s + Math.max(0, Math.min(b.x + b.w, o.x + o.w) - Math.max(b.x, o.x)) * Math.max(0, Math.min(b.y + b.h, o.y + o.h) - Math.max(b.y, o.y)), 0), v = over / (b.w * b.h) * 4000 + Math.hypot(x - PW / 2, y - PH / 2);
      if (!best || v < best.v) best = { v, x, y };
    }
    return { x: best.x, y: best.y };
  }
  function add(it, { open = true } = {}) {
    const c = freeSpot(it);
    const o = { id: `e${uid()}`, rot: 0, ...it }; setCenter(o, c); page().items.push(o); commit(); selId = open ? o.id : null; panel = null; crop = false; loadPage(); ui(); return o;
  }
  function remove(it) {
    const gone = [it, ...tapesOf(page(), it)]; page().items = page().items.filter((x) => !gone.includes(x)); commit(); selId = null; panel = null; crop = false; ui();
    if (it.type === 'photo') toast('このページから外しました。写真はアルバムに残っています');
  }
  function order(it, up) { // 重なっている部品を1つ越える（貼ってあるテープも一緒に）
    const items = page().items, grp = items.filter((x) => x === it || tapesOf(page(), it).includes(x)), at = items.indexOf(it), b = outer(it);
    const over = (x, i) => { if (grp.includes(x) || (up ? i < at : i > at)) return false; const o = outer(x); return o.x < b.x + b.w && b.x < o.x + o.w && o.y < b.y + b.h && b.y < o.y + o.h; };
    const hits = items.filter(over), to = up ? hits[0] : hits[hits.length - 1];
    if (!to) { toast(up ? 'いちばん前にあります' : 'いちばん後ろにあります'); return; }
    const rest = items.filter((x) => !grp.includes(x)); rest.splice(rest.indexOf(to) + (up ? 1 : 0), 0, ...grp); page().items = rest; commit(); redraw();
  }
  async function editText(it) {
    const cover = page().kind === 'cover', name = cover ? { title: 'タイトル', date: '日付', place: '場所' }[it.role] : null, pg = page();
    let body, read;
    if (it.type === 'ticket') { body = h(`<div><div class="field"><label>日付</label><input name="date" value="${esc(it.date)}" autocomplete="off"></div><div class="field"><label>場所・ことば</label><input name="place" value="${esc(it.place)}" autocomplete="off"></div></div>`); read = () => ({ date: body.querySelector('[name=date]').value.trim(), place: body.querySelector('[name=place]').value.trim() }); }
    else { body = h(`<div class="field"><textarea rows="4" aria-label="文字" placeholder="${it.type === 'note' ? 'この日のことを、ひとこと' : ''}">${esc(it.text)}</textarea></div>`); read = () => ({ text: body.querySelector('textarea').value.replace(/\s+$/, '') }); }
    const p = modal({ title: name ? `${name}を編集` : it.type === 'ticket' ? 'チケットの文字' : it.type === 'note' ? 'メモを書く' : '文字を編集', body, actions: [{ label: 'キャンセル', value: false }, { label: '決定', cls: 'btn-primary', value: true, onClick: () => { if (it.type === 'text' && !read().text.trim()) { toast('文字を入れてください。消す時は「削除」を使えます'); return false; } return true; } }] });
    const f = body.querySelector('textarea, input'); f.focus(); f.setSelectionRange?.(f.value.length, f.value.length);
    if (await p === false || closed) return false; // 枠の外を押して閉じた時も、書いた内容は捨てない
    const v = read(); if (it.type === 'text' && !v.text.trim()) return false;
    if (!it.id) { Object.assign(it, v); return true; }
    const now = album.pages.find((x) => x.id === pg.id)?.items.find((x) => x.id === it.id); if (!now) return false;
    const top = now.y, c = center(now); Object.assign(now, v); if (now.type === 'text') { if (now.rot) setCenter(now, c); else now.y = top; keepIn(now); }
    if (cover && (now.role === 'title' || now.role === 'place')) album[now.role] = v.text.replace(/\n/g, ' ').trim();
    commit(); ui(); return true;
  }
  const usedIn = (id) => album.pages.reduce((a, p, i) => (p.items.some((x) => x.photoId === id) ? [...a, i] : a), []);
  function put(it, id) { // 写真を差し替える。形を選んでいない枠は、新しい写真の比率に合わせ直す
    const p = byId.get(id); change(it, () => { it.photoId = id; delete it.crop; if (p && !it.shape) { const f = inner(it), a = p.w / p.h; if (Math.abs(Math.log(a / (f.w / f.h))) > 0.01) reshape(it, a); } });
  }
  function replace(it, id) {
    if (id === it.photoId) return; const other = page().items.find((x) => x !== it && x.type === 'photo' && x.photoId === id), old = it.photoId;
    put(it, id); if (other) put(other, old); commit(); loadPage(); ui(); if (other) toast('2枚を入れ替えました');
  }

  // ----- 切り抜き -----
  function cropView(it) { const p = byId.get(it.photoId), im = imgs.get(it.photoId), iw = p?.w || im?.naturalWidth || 4, ih = p?.h || im?.naturalHeight || 3, f = inner(it), c = it.crop || {}, s = c.s || 1, z = Math.max(f.w / iw, f.h / ih) * s; return { s, z, x: c.x || 0, y: c.y || 0, rx: Math.max(0, (iw - f.w / z) / 2), ry: Math.max(0, (ih - f.h / z) / 2) }; }
  function cropTo(it, b, s, dx, dy) { // b：始めた時の表示範囲。dx,dy：枠の中で動かした量
    it.crop = { x: 0, y: 0, s: clamp(s, 1, 4) }; const v = cropView(it), at = (o, r0, d, r) => (r < 0.5 ? 0 : clamp((o * r0 - d / v.z) / r, -1, 1));
    it.crop.x = at(b.x, b.rx, dx, v.rx); it.crop.y = at(b.y, b.ry, dy, v.ry); redraw();
  }
  const shape = (it, key) => { const p = byId.get(it.photoId); once(it, () => { if (key === 'orig') delete it.shape; else it.shape = key; delete it.crop; reshape(it, SHAPES[key][1] || (p ? p.w / p.h : 1)); }); };

  // ----- 指の操作 -----
  const ptr = new Map(); let g = null;
  const at = (e) => { const r = pageEl.getBoundingClientRect(); return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; };
  function top(p) { const a = page().items; for (let i = a.length - 1; i >= 0; i--) { const it = a[i]; if (within(ink(it), local(it, p), mid(it) || it.type === 'text' ? 9 / k : 0)) return it; } return null; }
  function begin(mode, it) { // 指の本数が変わるたびに、今の位置から測り直す
    const ps = [...ptr.values()], keep = g; const a = ps[0], b = ps[1];
    g = { mode, it, base: it && { ...it }, c: it && center(it), pin: it && pinTapes(page(), it), cv: it && crop && cropView(it), x: a.x, y: a.y, cx: a.cx, cy: a.cy, moved: keep?.moved || false, tap: keep ? null : top(a), two: !!b };
    if (b) Object.assign(g, { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2, moved: true });
  }
  stage.addEventListener('touchstart', (e) => e.preventDefault(), { passive: false }); // 端からの「戻る」や文字選択を起こさない
  stage.addEventListener('pointerdown', (e) => {
    if (closing || ptr.size >= 2 || (e.button > 0)) return; e.preventDefault(); document.activeElement?.blur?.();
    const p = at(e); ptr.set(e.pointerId, { ...p, cx: e.clientX, cy: e.clientY }); try { stage.setPointerCapture(e.pointerId); } catch (_) { /* 既に離れている */ }
    let it = sel();
    if (ptr.size === 2) { it = it || g?.it; if (it && it.id !== selId) select(it.id); begin('pinch', it); return; }
    if (crop) { begin('crop', it); return; }
    if (it) {
      const q = handleAt(it, corner), d = Math.hypot(p.x - q.x, p.y - q.y) * k, b = dim(it);
      if (d <= 24 && (d <= 14 || !within({ x0: -b.w / 2, x1: b.w / 2, y0: -b.h / 2, y1: b.h / 2 }, local(it, p), 0))) { begin('handle', it); return; }
      const m = mid(it) ? 9 / k : 0; if (!within({ x0: -b.w / 2, x1: b.w / 2, y0: -b.h / 2, y1: b.h / 2 }, local(it, p), m)) it = null;
    }
    begin('move', it || top(p));
  });
  stage.addEventListener('pointermove', (e) => {
    const o = ptr.get(e.pointerId); if (!o || !g) return; Object.assign(o, at(e), { cx: e.clientX, cy: e.clientY });
    const it = g.it, [a, b] = [...ptr.values()];
    if (!g.moved) { if (Math.hypot(a.cx - g.cx, a.cy - g.cy) < 6) return; g.moved = true; if (it && it.id !== selId) select(it.id); }
    if (!it) return;
    const B = g.base;
    if (crop) {
      const s = b ? Math.hypot(a.x - b.x, a.y - b.y) / g.d : 1, v = b ? turn((a.x + b.x) / 2 - g.mx, (a.y + b.y) / 2 - g.my, -(it.rot || 0)) : turn(a.x - g.x, a.y - g.y, -(it.rot || 0));
      cropTo(it, g.cv, g.cv.s * s, v.x, v.y); const r = panelEl.querySelector('input'); if (r) { r.value = it.crop.s; r.oninput(); } return;
    }
    if (g.mode === 'handle') { const n = Math.hypot(a.x - g.c.x, a.y - g.c.y), n0 = Math.hypot(g.x - g.c.x, g.y - g.c.y) || 1; scaleItem(it, B, n / n0); it.rot = norm((B.rot || 0) + (Math.atan2(a.y - g.c.y, a.x - g.c.x) - Math.atan2(g.y - g.c.y, g.x - g.c.x)) / RAD); setCenter(it, g.c); }
    else if (b) { scaleItem(it, B, Math.hypot(a.x - b.x, a.y - b.y) / g.d); it.rot = norm((B.rot || 0) + (Math.atan2(b.y - a.y, b.x - a.x) - g.ang) / RAD); setCenter(it, { x: g.c.x + (a.x + b.x) / 2 - g.mx, y: g.c.y + (a.y + b.y) / 2 - g.my }); }
    else setCenter(it, { x: g.c.x + a.x - g.x, y: g.c.y + a.y - g.y });
    keepIn(it); g.pin(); nearSpine(it); redraw();
  });
  const up = (e) => {
    if (!ptr.delete(e.pointerId) || !g) return;
    if (ptr.size) { begin(crop ? 'crop' : 'move', g.it); g.moved = true; return; }
    const o = g; g = null; spineEl.hidden = true;
    if (o.moved) { commit(); if (o.it) drawPanel(); redraw(); return; }
    if (e.type === 'pointercancel' || o.mode === 'handle') { redraw(); return; }
    if (crop) { if (o.tap?.id !== selId) { crop = false; panel = null; ui(); } return; }
    if (o.tap && o.tap.id === selId && (texty(o.tap) || o.tap.type === 'ticket')) editText(o.tap); else select(o.tap?.id || null); // 選んだ文字をもう一度押すと、文字の編集
  };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) stage.addEventListener(ev, up);
  function nearSpine(it) {
    const kind = page().kind; let on = false;
    if (texty(it) && (kind === 'left' || kind === 'right')) { const [x0, x1] = inkX(it); on = kind === 'left' ? x1 > PW - SPINE : x0 < SPINE; }
    spineEl.hidden = !on; spineEl.dataset.side = kind;
  }

  // ----- 下の道具 -----
  function tools() {
    const it = sel(), T = (id, label, ic, run, x = {}) => ({ id, label, ic, run, ...x }), P = (id, label, ic) => T(id, label, ic, () => toggle(id), { on: panel === id });
    if (!it) return [T('photo', '写真', 'photo', () => pickPhoto(null)), T('text', '文字', 'text', addText), P('deco', '飾り', 'deco'), P('bg', '背景', 'paper'), P('page', 'ページ', 'page')];
    const z = [T('front', '前へ', 'front', () => order(it, true)), T('back', '後ろへ', 'back', () => order(it, false))], del = T('del', '削除', 'trash', () => remove(it), { cls: 'del' }), ok = T('ok', '選択解除', 'check', () => select(null), { cls: 'ok' });
    if (crop) return [T('ok', '決定', 'check', () => { crop = false; panel = null; commit(); ui(); }, { cls: 'ok' }), ...Object.entries(SHAPES).map(([key, [l]]) => T(key, l, key, () => shape(it, key), { on: (it.shape || 'orig') === key })), T('reset', '位置を戻す', 'reset', () => { delete it.crop; commit(); ui(); })];
    if (it.type === 'photo') return [ok, T('swap', '入れ替え', 'swap', () => pickPhoto(it)), T('crop', '切り抜き', 'crop', () => { commit(); crop = true; panel = 'crop'; ui(); }), P('angle', '角度', 'angle'), ...z, T('del', '外す', 'remove', () => remove(it), { cls: 'del', aria: 'アルバムのページから外す' })];
    if (texty(it)) return [ok, T('edit', '文字を編集', 'edit', () => editText(it)), P('font', 'フォント', 'font'), P('size', 'サイズ', 'size'), P('ink', '色', 'color'), P('align', '配置', 'left'), P('angle', '角度', 'angle'), P('opacity', '透明度', 'opacity'), ...z, del];
    const out = [ok]; if (it.type === 'ticket') out.push(T('edit', '文字を編集', 'edit', () => editText(it))); else out.push(P('tint', '色', 'color')); // チケットは紙の色が決まっている
    if (it.type === 'sticker') out.push(P('kind', '種類', 'kind'));
    return [...out, P('angle', '角度', 'angle'), P('size', 'サイズ', 'size'), ...z, del];
  }
  let toolKey = '';
  function drawTools() {
    const key = crop ? 'crop' : `${selId}`, x = key === toolKey ? toolsEl.scrollLeft : 0; toolKey = key;
    toolsEl.innerHTML = '<div class="me-row"></div>'; const row = toolsEl.firstChild;
    for (const t of tools()) { const b = h(`<button type="button" data-t="${t.id}" class="${t.cls || ''} ${t.on ? 'on' : ''}" ${t.aria ? `aria-label="${t.aria}"` : ''} ${t.on != null ? `aria-pressed="${!!t.on}"` : ''}>${icon(t.ic)}<span>${t.label}</span></button>`); b.onclick = () => t.run(); row.appendChild(b); }
    toolsEl.scrollLeft = x; fade();
  }
  const fade = () => { toolsEl.classList.toggle('more', toolsEl.scrollLeft + toolsEl.clientWidth < toolsEl.scrollWidth - 6); };
  toolsEl.addEventListener('scroll', fade, { passive: true });

  function slider(label, { min, max, step: st = 1, value, show, set, nudge = 0, reset }) {
    const el = h(`<div class="me-sl"><div class="me-sl-h"><span>${label}</span><output></output></div><div class="me-sl-b">${nudge ? `<button type="button" class="me-ic" aria-label="${label}を減らす">−</button>` : ''}<input type="range" aria-label="${label}" min="${min}" max="${max}" step="${st}" value="${value}">${nudge ? `<button type="button" class="me-ic" aria-label="${label}を増やす">＋</button>` : ''}${reset ? `<button type="button" class="me-chip">${reset}</button>` : ''}</div></div>`);
    const i = el.querySelector('input'), out = el.querySelector('output'), paintIt = () => { out.textContent = show(Number(i.value)); i.style.setProperty('--p', `${(i.value - min) / (max - min) * 100}%`); };
    i.oninput = (e) => { if (e) set(Number(i.value)); paintIt(); }; i.onchange = () => commit(); paintIt();
    const to = (v) => { i.value = v; set(Number(i.value)); paintIt(); commit(); };
    if (nudge) { const [a, b] = el.querySelectorAll('.me-ic'); a.onclick = () => to(Number(i.value) - nudge); b.onclick = () => to(Number(i.value) + nudge); }
    if (reset) el.querySelector('.me-chip').onclick = () => to(0);
    return el;
  }
  function swatches(list, now, pick) {
    const el = h('<div class="me-sw"></div>');
    for (const [v, name, css] of list) { const b = h(`<button type="button" aria-label="${name}" aria-pressed="${v === now}"><i style="background:${css || v}"></i></button>`); b.onclick = () => pick(v); el.appendChild(b); } return el;
  }
  const chips = (list, now, pick, cls = '') => { const el = h(`<div class="me-chips ${cls}"></div>`); for (const [v, label, style = ''] of list) { const b = h(`<button type="button" class="me-chip" style='${style}' aria-pressed="${v === now}">${label}</button>`); b.onclick = () => pick(v); el.appendChild(b); } return el; };
  function thumb(it, label, run, on) { // 飾りの見本。実際と同じ描き方で小さく描く
    const b = h(`<button type="button" class="me-deco" ${on != null ? `aria-pressed="${on}"` : ''}><canvas width="168" height="126"></canvas><span>${label}</span></button>`), c = b.firstChild.getContext('2d'), s = Math.min(140 / dim(it).w, 100 / dim(it).h);
    c.setTransform(s, 0, 0, s, 84, 63); const o = { ...it }; setCenter(o, { x: 0, y: 0 }); drawItem(c, o, s, () => null); b.onclick = run; return b;
  }
  const PANELS = {
    angle: (it) => [slider('角度', { min: -180, max: 180, value: Math.round(it.rot || 0), show: (v) => `${v}°`, nudge: 1, reset: 'まっすぐ', set: (v) => change(it, () => { it.rot = v; }) })],
    size: (it) => {
      if (it.type === 'text' || it.type === 'note') {
        const out = [slider('文字の大きさ', { min: 16, max: it.type === 'note' ? 90 : 160, value: it.size || 30, show: (v) => `${v}`, set: (v) => change(it, () => { it.size = v; }) }), slider(it.type === 'note' ? '紙の幅' : '文字の幅', { min: 120, max: 860, value: it.w, show: (v) => `${v}`, set: (v) => change(it, () => { it.w = v; }) })];
        if (it.type === 'note') out.push(slider('紙の高さ', { min: 70, max: 800, value: it.h, show: (v) => `${v}`, set: (v) => change(it, () => { it.h = v; }) })); return out;
      }
      if (it.type === 'tape') return [slider('長さ', { min: 50, max: 700, value: it.w, show: (v) => `${v}`, set: (v) => change(it, () => { it.w = v; }) }), slider('太さ', { min: 16, max: 100, value: it.h, show: (v) => `${v}`, set: (v) => change(it, () => { it.h = v; }) })];
      const b = { ...it }, w0 = dim(it).w, max = it.type === 'sticker' ? 520 : 860, min = it.type === 'sticker' ? 28 : 160;
      return [slider('大きさ', { min, max, value: w0, show: (v) => `${v}`, set: (v) => change(it, () => scaleItem(it, b, v / w0)) })];
    },
    font: (it) => [chips(Object.entries(FONTS).map(([key, f]) => [key, f.name, `font-family:${f.css}`]), it.font || 'hand', (v) => once(it, () => { it.font = v; }))],
    ink: (it) => [swatches(INKS, it.color || COLORS.ink, (v) => once(it, () => { it.color = v; }))],
    align: (it) => [chips([['left', `${icon('left')}左`], ['center', `${icon('center')}中央`], ['right', `${icon('right')}右`]], it.align || 'left', (v) => once(it, () => { it.align = v; }), 'eq')],
    opacity: (it) => [slider('透明度', { min: 0, max: 90, step: 5, value: Math.round((1 - (it.opacity ?? 1)) * 100), show: (v) => `${v}%`, set: (v) => { it.opacity = Math.round(100 - v) / 100; redraw(); } })],
    tint: (it) => [it.type === 'label' ? swatches(LABELS, it.color, (v) => once(it, () => { it.color = v; })) : swatches(Object.entries(TINTS).map(([key, c]) => [key, TINT_NAMES[key] || key, c]), it.color, (v) => once(it, () => { it.color = v; }))],
    kind: (it) => { const r = h('<div class="me-decos"></div>'); for (const [key, l] of Object.entries(STICKERS)) r.appendChild(thumb({ type: 'sticker', kind: key, size: 90, color: it.color }, l, () => once(it, () => { it.kind = key; }), key === it.kind)); return [r]; },
    crop: (it) => [slider('写真の大きさ', { min: 1, max: 4, step: 0.01, value: it.crop?.s || 1, show: (v) => `${v.toFixed(1)}倍`, set: (v) => { const b = cropView(it); cropTo(it, b, v, 0, 0); } }), h('<p class="me-hint">写真を指で動かすと、見える場所が変わります</p>')],
    deco: () => {
      const r = h('<div class="me-decos"></div>'), put2 = (it, label, after) => r.appendChild(thumb(it, label, () => { const o = add({ ...it }); after?.(o); }));
      put2({ type: 'tape', w: 170, h: 40, rot: -3, color: 'pink' }, 'テープ'); for (const [key, l] of Object.entries(STICKERS)) put2({ type: 'sticker', kind: key, size: 110, color: { flower: 'pink', star: 'yellow', heart: 'pink', leaf: 'sage', sparkle: 'brown', stamp: 'blue' }[key] || 'pink' }, l);
      put2({ type: 'ticket', date: '', place: album.place || '', w: 270, h: 126, rot: -2 }, 'チケット', editText); put2({ type: 'note', text: '', w: 360, h: 170, rot: 0 }, 'メモ', editText); return [r];
    },
    bg: () => {
      const bg = page().bg || {}, set = (o) => { for (const p of unitsOf(album.pages).find((u) => u.includes(page()))) p.bg = { ...p.bg, ...o }; commit(); ui(); };
      return [swatches(PAPERS, bg.color || COLORS.cream, (v) => set({ color: v })), chips(Object.entries(TEXTURES), bg.texture || 'paper', (v) => set({ texture: v }), 'eq')];
    },
    page: () => {
      const us = unitsOf(album.pages), n = us.findIndex((u) => u.includes(page())), cover = page().kind === 'cover', two = us[n].length > 1, r = h('<div class="me-pg"></div>');
      const b = (label, ic, run, off, cls = '') => { const e = h(`<button type="button" class="${cls}" ${off ? 'disabled' : ''}>${icon(ic)}<span>${label}</span></button>`); e.onclick = run; r.appendChild(e); };
      const move = (d) => { const p = page(); [us[n], us[n + d]] = [us[n + d], us[n]]; album.pages = us.flat(); cur = album.pages.indexOf(p); commit(); ui(); };
      b('前へ移動', 'prev', () => move(-1), cover || n <= 1); b('後ろへ移動', 'next', () => move(1), cover || n >= us.length - 1);
      b('ページを追加', 'addpage', () => { const p = { id: `e${uid()}`, kind: 'single', bg: { color: COLORS.cream, texture: 'paper' }, items: [] }; us.splice(n + 1, 0, [p]); album.pages = us.flat(); cur = album.pages.indexOf(p); panel = null; commit(); loadPage(); ui(); });
      b(two ? 'この見開きを削除' : 'このページを削除', 'trash', async () => {
        const id = page().id; if (!await confirmDialog(two ? 'この見開きを削除しますか？' : 'このページを削除しますか？', `${two ? '左右2ページをまとめて削除します。' : ''}写真はアルバムに残ります。「元に戻す」で戻せます。`)) return;
        const u = unitsOf(album.pages).find((x) => x.some((p) => p.id === id)); if (!u || u[0].kind === 'cover') return; const i = album.pages.indexOf(u[0]);
        album.pages = album.pages.filter((p) => !u.includes(p)); cur = Math.min(i, album.pages.length - 1); selId = null; panel = null; commit(); loadPage(); ui();
      }, cover, 'del');
      return cover ? [r, h('<p class="me-hint">表紙はいつも最初のページです</p>')] : two ? [r, h('<p class="me-hint">見開きの左右は、いっしょに動きます</p>')] : [r];
    },
  };
  function drawPanel() {
    const it = sel(), x = panelEl.querySelector('.me-decos')?.scrollLeft || 0, same = panelEl.dataset.p === panel; panelEl.hidden = !panel; $('.me-nav').hidden = !!panel; panelEl.innerHTML = ''; panelEl.dataset.p = panel || '';
    if (!panel) return;
    const body = h('<div class="me-pb"></div>'); body.append(...PANELS[panel](it)); panelEl.appendChild(body);
    if (!crop) { const c = h(`<button type="button" class="me-ic me-pc" aria-label="とじる">${icon('down')}</button>`); c.onclick = () => toggle(panel); panelEl.appendChild(c); }
    if (same) { const d = panelEl.querySelector('.me-decos'); if (d) d.scrollLeft = x; }
  }
  async function addText() { const it = { type: 'text', text: '', w: 560, size: 48, font: 'hand', color: COLORS.ink, align: 'center', opacity: 1 }; if (await editText(it)) add(it); }

  // ----- 写真を選ぶ -----
  const closeSheet = () => { sheet.hidden = true; sheet.firstChild.innerHTML = ''; };
  function pickPhoto(it) {
    const box = sheet.firstChild, here = new Set(page().items.map((x) => x.photoId).filter(Boolean)), un = sorted.filter((p) => !usedIn(p.id).length), rest = sorted.filter((p) => usedIn(p.id).length);
    box.innerHTML = `<div class="me-sheet-h"><b>${it ? '入れ替える写真を選ぶ' : 'ページに置く写真を選ぶ'}</b><button type="button" class="me-ic" aria-label="とじる">${icon('close')}</button></div>${it && here.size > 1 ? '<p class="me-hint">このページにある写真を選ぶと、2枚の場所が入れ替わります</p>' : ''}<div class="me-sheet-b"></div>`;
    box.querySelector('.me-sheet-h button').onclick = closeSheet; const b = box.querySelector('.me-sheet-b');
    const sec = (title, list) => {
      if (!list.length) return; b.appendChild(h(`<h4>${title}<small>${list.length}枚</small></h4>`)); const grid = h('<div class="me-grid"></div>'); b.appendChild(grid);
      for (const p of list) {
        const u = usedIn(p.id), tag = it?.photoId === p.id ? '選択中' : here.has(p.id) ? 'このページ' : u.length ? `${u[0] === 0 ? '表紙' : `${u[0] + 1}ページ`}${u.length > 1 ? 'ほか' : ''}` : '';
        const e = h(`<button type="button" class="${it?.photoId === p.id ? 'now' : ''}" aria-label="${esc(p.name || '写真')}${tag ? `（${tag}）` : '（まだ使っていない）'}"><img alt="" loading="lazy">${tag ? `<span>${tag}</span>` : ''}</button>`); e.firstChild.src = thumbUrl(p);
        e.onclick = () => { closeSheet(); if (it) { const now = page().items.find((x) => x.id === it.id); if (now) replace(now, p.id); } else { const f = fitFrame(p.w / p.h, 440, 460); add({ type: 'photo', photoId: p.id, w: f.w, h: f.h }); } }; grid.appendChild(e);
      }
    };
    sec('まだ使っていない写真', un); sec('ページにある写真', rest); if (!sorted.length) b.appendChild(h('<p class="me-hint">アルバムに写真がありません</p>'));
    sheet.hidden = false;
  }
  sheet.onclick = (e) => { if (e.target === sheet) closeSheet(); };

  // ----- 開く・閉じる -----
  const stopGesture = () => { if (g) { ptr.clear(); g = null; spineEl.hidden = true; } };
  const away = () => { if (document.visibilityState === 'hidden') { stopGesture(); commit(); flush(); } }, leave = () => { stopGesture(); commit(); flush(); };
  const keys = (e) => {
    if (document.querySelector('.modal-wrap') || !sheet.hidden || /^(TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) step(redo, undo); else step(undo, redo); } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel() && !crop && document.activeElement?.type !== 'range') { e.preventDefault(); remove(sel()); }
  };
  async function close() {
    if (closing || closed) return; closing = true; stopGesture(); commit();
    while (!await flush()) {
      const v = await modal({ title: '保存できませんでした', body: `<p class="muted">${esc($('.me-err span').textContent)}</p>`, actions: [{ label: '保存せず閉じる', cls: 'btn-ghost', value: 'drop' }, { label: '編集に戻る', value: 'back' }, { label: 'もう一度', cls: 'btn-primary', value: 'retry' }] });
      if (v === 'drop') break; if (v !== 'retry') { closing = false; return; }
    }
    closed = true; clearTimeout(timer); cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener('visibilitychange', away); window.removeEventListener('pagehide', leave); document.removeEventListener('keydown', keys);
    root.remove(); cv.width = cv.height = 0; imgs.clear(); document.body.classList.remove('mem-editing'); await onClose?.(album);
  }
  $('.me-done').onclick = close; $('.me-err button').onclick = flush;
  $('[data-a=undo]').onclick = () => step(undo, redo); $('[data-a=redo]').onclick = () => step(redo, undo); $('[data-a=prev]').onclick = () => go(cur - 1); $('[data-a=next]').onclick = () => go(cur + 1);
  document.addEventListener('visibilitychange', away); window.addEventListener('pagehide', leave); document.addEventListener('keydown', keys);
  document.body.classList.add('mem-editing'); document.body.appendChild(root);
  const ro = new ResizeObserver(() => { layout(); fade(); }); ro.observe(stage);
  ui(); layout(); loadPage();
  return { close, flush };
}
