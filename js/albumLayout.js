// 思い出アルバム：自動レイアウト（計算だけ。画面・保存には触らない）
// ページは 900×1200 の座標。items は後ろから順に重なる：
//   photo { photoId, x, y, w, h, rot }             … x,y は枠（白フチ）の左上、w,h は枠の大きさ。写真は切り抜かず縦横比のまま入る
//   text  { role, text, x, y, w, size, font, color, align, rot, opacity }  … y は1行目の上端
//   note  { text, x, y, w, h, rot }                … 手書き用の小さな紙（本人が書くまで空欄）
//   ticket{ date, place, x, y, w, h, rot } / tape { x, y, w, h, rot, color }（x,y は中心） / sticker { kind, x, y, size, rot, color }（x,y は中心）
import { dayOf } from './util.js';

export const PW = 900, PH = 1200;
export const COLORS = { cream: '#F4EFE6', kraft: '#E5D7C4', brown: '#B98D70', sage: '#89917A', pink: '#C58F87', ink: '#34332F' };
export const BORDER = 20, BOTTOM = 52; // 白フチ（上と左右・下）
const GUTTER = 92, OUTER = 58; // 綴じ目側・外側の余白。綴じ目に写真や文字を置かない

// ---------- 乱数（同じ seed なら同じ配置） ----------
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
let idN = 0;
const nid = () => `i${Date.now().toString(36)}${(idN++).toString(36)}`;

// ---------- 並び順・日付 ----------
// 撮影日時のある写真は時刻順。無い写真は推測で日付を付けず、選んだ順で後ろに置く
export function sortPhotos(photos) {
  return [...photos].sort((a, b) => (!!b.takenAt - !!a.takenAt) || (a.takenAt || '').localeCompare(b.takenAt || '') || (a.order || 0) - (b.order || 0));
}
export const photoDay = (p) => (p.takenAt ? dayOf(p.takenAt) : null);
export function dateRange(photos) {
  const d = photos.map(photoDay).filter(Boolean).sort();
  return d.length ? { from: d[0], to: d[d.length - 1] } : { from: null, to: null };
}
export function dateLabel(from, to) {
  const f = (s) => s.split('-').map(Number);
  if (!from && !to) return '';
  if (!from || !to || from === to) { const [y, m, d] = f(from || to); return `${y}年${m}月${d}日`; }
  const [y1, m1, d1] = f(from), [y2, m2, d2] = f(to);
  return y1 !== y2 ? `${y1}年${m1}月${d1}日〜${y2}年${m2}月${d2}日` : m1 !== m2 ? `${y1}年${m1}月${d1}日〜${m2}月${d2}日` : `${y1}年${m1}月${d1}日〜${d2}日`;
}

// ---------- 大きく使う写真の候補 ----------
export function score(p) {
  const res = Math.min(1, (p.w * p.h) / 6e6);                       // 解像度
  const b = p.bright ?? 128, light = 1 - Math.min(1, Math.abs(b - 135) / 115); // 明るさが極端でない
  const con = Math.min(1, (p.contrast ?? 40) / 55), sh = Math.min(1, (p.sharp ?? 8) / 14);
  return res * 0.3 + light * 0.3 + con * 0.15 + sh * 0.25;
}
const ham = (a, b) => { let n = 0; for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { n += x & 1; x >>= 1; } } return n; };
export function isSimilar(a, b) {
  if (!a.hash || !b.hash || a.hash.length !== b.hash.length) return false;
  if (Math.abs(Math.log((a.w / a.h) / (b.w / b.h))) > 0.12) return false;
  const c = (a.rgb || []).reduce((s, v, i) => s + Math.abs(v - (b.rgb?.[i] ?? v)), 0);
  return ham(a.hash, b.hash) <= 9 && c < 60;
}
// 似ている写真のまとまり [[id,id…]…]。知らせるだけで、消したり外したりしない
export function similarGroups(photos) {
  const left = [...photos], out = [];
  while (left.length) {
    const g = [left.shift()];
    for (let i = 0; i < g.length; i++) for (let j = left.length - 1; j >= 0; j--) if (isSimilar(g[i], left[j])) g.push(left.splice(j, 1)[0]);
    if (g.length > 1) out.push(g.map((p) => p.id));
  }
  return out;
}
// 表紙の候補（良さそうな順）。似た写真は1枚だけ候補にする
export function coverCandidates(photos) {
  const s = [...photos].sort((a, b) => score(b) - score(a)), out = [];
  for (const p of s) if (!out.some((q) => isSimilar(p, q))) out.push(p);
  return [...out, ...s.filter((p) => !out.includes(p))];
}

// ---------- 写真を見開き・片ページに分ける ----------
const capSpreads = (n) => (n <= 8 ? 1 : n <= 15 ? 2 : n <= 25 ? 3 : Math.ceil(n / 5));
const weight = (g) => (g.length <= 2 ? 0.5 : 1);
const timeOf = (p) => (p.takenAt ? Date.parse(p.takenAt) : null);
function splitDay(list) {
  const n = list.length;
  if (n <= 8) return [list];
  const tail = n % 8 === 1 && n <= 25 && n > 9 ? 1 : 0, m = n - tail; // 1枚だけ余る時は最後を片ページにする
  const k = m <= 25 ? Math.ceil(m / 8) : Math.ceil(m / 6.5), avg = m / k;
  const gaps = list.slice(1).map((p, i) => (timeOf(p) && timeOf(list[i]) ? timeOf(p) - timeOf(list[i]) : 0)), mx = Math.max(1, ...gaps);
  // なるべく均等に、時間が空いた所で区切る
  const memo = new Map();
  const best = (i, left) => {
    if (left === 0) return i === m ? { c: 0, cut: [] } : null;
    const key = i * 100 + left; if (memo.has(key)) return memo.get(key);
    let r = null;
    for (let s = 3; s <= 8 && i + s <= m; s++) {
      const q = best(i + s, left - 1); if (!q) continue;
      const c = q.c + (s - avg) ** 2 - (i + s < m ? 2.5 * (gaps[i + s - 1] / mx) : 0);
      if (!r || c < r.c) r = { c, cut: [i + s, ...q.cut] };
    }
    memo.set(key, r); return r;
  };
  const cuts = best(0, k).cut; let a = 0;
  const out = cuts.map((c) => { const g = list.slice(a, c); a = c; return g; });
  if (tail) out.push(list.slice(m));
  return out;
}
export function paginate(photos) {
  const list = sortPhotos(photos), n = list.length;
  if (!n) return [];
  if (n <= 8) return [list];
  const days = [];
  for (const p of list) { const d = photoDay(p), l = days[days.length - 1]; if (l && l.d === d) l.g.push(p); else days.push({ d, g: [p] }); }
  let units = days.flatMap((x) => splitDay(x.g));
  // 写真の少ない日が多い時は隣の日とまとめ、ページを増やしすぎない
  while (units.reduce((s, g) => s + weight(g), 0) > capSpreads(n)) {
    let bi = -1, bs = 9;
    for (let i = 0; i + 1 < units.length; i++) { const s = units[i].length + units[i + 1].length; if (s < bs) { bs = s; bi = i; } }
    if (bi < 0) break;
    units.splice(bi, 2, [...units[bi], ...units[bi + 1]]);
  }
  return units;
}

// ---------- 1ページの写真の並べ方 ----------
// L=写真、['r',…]=横並び、['c',…]=縦並び。比率から大きさを逆算するので、切り抜きも重なりも起きない
const L = 0;
const TREES = {
  1: [L],
  2: [['c', L, L], ['r', L, L]],
  3: [['c', L, ['r', L, L]], ['c', ['r', L, L], L], ['r', L, ['c', L, L]], ['r', ['c', L, L], L], ['c', L, L, L]],
  4: [['c', ['r', L, L], ['r', L, L]], ['c', L, ['r', L, L, L]], ['c', ['r', L, ['c', L, L]], L], ['c', L, ['r', ['c', L, L], L]], ['r', L, ['c', L, L, L]], ['r', ['c', L, L], ['c', L, L]], ['c', L, ['r', L, L], L], ['c', ['r', L, L], L, L]],
  5: [['c', ['r', L, L], ['r', L, L, L]], ['c', ['r', L, ['c', L, L]], ['r', L, L]], ['c', ['r', L, L], ['r', ['c', L, L], L]], ['c', ['r', L, L], L, ['r', L, L]], ['r', ['c', L, L], ['c', L, L, L]], ['c', ['r', L, L, L], ['r', L, L]], ['c', L, ['r', L, L], ['r', L, L]], ['c', ['r', L, L], ['r', L, L], L]],
};
const leaves = (t) => (t === L ? 1 : t.slice(1).reduce((s, x) => s + leaves(x), 0));
const aspectOf = (t, q) => {
  if (t === L) return q.shift();
  const a = t.slice(1).map((x) => aspectOf(x, q));
  return t[0] === 'r' ? a.reduce((s, x) => s + x, 0) : 1 / a.reduce((s, x) => s + 1 / x, 0);
};
function place(t, as, x, y, w, h, out) {
  if (t === L) { out.push({ x, y, w, h }); return as.slice(1); }
  let rest = as;
  for (const s of t.slice(1)) {
    const a = aspectOf(s, [...rest]), cw = t[0] === 'r' ? h * a : w, ch = t[0] === 'r' ? h : w / a;
    rest = place(s, rest, x, y, cw, ch, out);
    if (t[0] === 'r') x += cw; else y += ch;
  }
  return rest;
}
const frameAspect = (p) => { const a = p.w / p.h, w = 420; return (w + BORDER * 2) / (w / a + BORDER + BOTTOM); };
export function fitFrame(a, w, h) { // 枠の中の写真が縦横比 a になる、w×h に収まる最大の枠
  const iw = Math.min(w - BORDER * 2, (h - BORDER - BOTTOM) * a);
  return { w: iw + BORDER * 2, h: iw / a + BORDER + BOTTOM };
}
// box の中に photos を並べる。main を大きく、残りは時系列のまま
function arrange(photos, main, box, rand, { avoid = null, gap = 30, maxFill = 1 } = {}) {
  const others = photos.filter((p) => p !== main), cands = [];
  (TREES[photos.length] || TREES[5]).forEach((t, ti) => {
    for (let mi = 0; mi < photos.length; mi++) {
      const order = [...others]; order.splice(mi, 0, main);
      const as = order.map(frameAspect), A = aspectOf(t, [...as]);
      const w = Math.min(box.w, box.h * A), h = w / A, cells = [];
      place(t, as, 0, 0, w, h, cells);
      const area = cells.map((c) => c.w * c.h), sum = area.reduce((s, x) => s + x, 0), n = photos.length;
      const small = Math.min(...cells.map((c) => Math.min(c.w, c.h)));
      const others2 = area.filter((_, i) => i !== mi), top = Math.max(...others2, 1);
      let v = 1.3 * sum / (box.w * box.h);                                  // 紙面の使い方
      if (n > 1) v += 0.35 * Math.min(1, area[mi] / top - 1);         // メインがほかより大きい
      if (small < 280) v -= (280 - small) / 280 * 3;                // 小さすぎる写真を作らない
      if (t !== L && `${n}.${ti}` === avoid) v -= 0.3;                // 左右で同じ並べ方にしない
      v -= order.filter((p, i) => i !== photos.indexOf(p)).length * 0.03; // 撮った順に近い方
      cands.push({ v, order, cells, w, h, key: `${n}.${ti}`, mi });
    }
  });
  cands.sort((a, b) => b.v - a.v);
  const near = cands.filter((c) => c.v > cands[0].v - 0.13).slice(0, 5), c = near[Math.floor(rand() * near.length)];
  const k = maxFill, ox = box.x + (box.w - c.w * k) / 2, oy = box.y + (box.h - c.h * k) * (box.valign ?? 0.5);
  const rects = c.order.map((p, i) => {
    const cell = c.cells[i], cw = cell.w * k - gap, ch = cell.h * k - gap, f = fitFrame(p.w / p.h, cw, ch);
    const sx = (cw - f.w) * (0.25 + rand() * 0.5), sy = (ch - f.h) * (0.25 + rand() * 0.5);
    // 傾けても隣に重ならない角度まで
    const lim = Math.min(3, (gap / 2 / Math.max(f.w, f.h)) * 2 * 57.3), rot = (rand() * 2 - 1) * lim * (i === c.mi ? 0.5 : 1);
    return { p, main: i === c.mi && photos.length > 1, x: ox + cell.x * k + gap / 2 + sx, y: oy + cell.y * k + gap / 2 + sy, w: f.w, h: f.h, rot };
  });
  return { rects, key: c.key };
}

// ---------- 飾り ----------
const TAPES = ['pink', 'sage', 'kraft', 'brown'];
export function bbox(it) { // 傾きを含めた外枠
  const c = ['tape', 'sticker'].includes(it.type), w = it.type === 'sticker' ? it.size : it.w, h = it.type === 'sticker' ? it.size : it.h || (it.size || 30) * 1.4;
  const cx = c ? it.x : it.x + w / 2, cy = c ? it.y : it.y + h / 2, r = Math.abs((it.rot || 0) * Math.PI / 180), W = w * Math.cos(r) + h * Math.sin(r), H = w * Math.sin(r) + h * Math.cos(r);
  return { x: cx - W / 2, y: cy - H / 2, w: W, h: H };
}
const hit = (a, b, m) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
function addStickers(items, rand, count, area) {
  const kinds = ['flower', 'star', 'heart', 'leaf', 'sparkle'], cols = ['pink', 'sage', 'brown'], used = [];
  for (let n = 0; n < count; n++) for (let t = 0; t < 70; t++) {
    const size = 44 + rand() * 34, s = { id: nid(), type: 'sticker', kind: kinds[Math.floor(rand() * kinds.length)], color: cols[Math.floor(rand() * 3)], size, rot: (rand() * 2 - 1) * 18, x: area.x + size / 2 + rand() * (area.w - size), y: area.y + size / 2 + rand() * (area.h - size) };
    if (used.includes(s.kind) || items.some((i) => i.type !== 'tape' && hit(bbox(s), bbox(i), 12))) continue;
    used.push(s.kind); items.push(s); break;
  }
}
function photoItems(rects, rand) {
  const out = [];
  for (const r of rects) out.push({ id: nid(), type: 'photo', photoId: r.p.id, x: r.x, y: r.y, w: r.w, h: r.h, rot: r.rot, main: !!r.main });
  rects.forEach((r, i) => {
    if (rects.length > 2 && !r.main && rand() < 0.4) return;
    // テープは上の白フチにだけ掛ける（写真の面に重ねない）
    const th = r.rot * Math.PI / 180, cx = r.x + r.w / 2, cy = r.y + r.h / 2, along = (rand() * 0.4 - 0.2) * r.w, up = -r.h / 2 - 3;
    out.push({ id: nid(), type: 'tape', x: cx + along * Math.cos(th) - up * Math.sin(th), y: cy + along * Math.sin(th) + up * Math.cos(th), w: Math.min(130, r.w * 0.32), h: 34, rot: r.rot + (rand() * 4 - 2), color: TAPES[(i + Math.floor(rand() * 4)) % 4] });
  });
  return out;
}
const areaOf = (side) => ({ x: side === 'right' ? GUTTER : OUTER, w: PW - GUTTER - OUTER, y: 58, h: PH - 116 });

function header(items, area, photos, place) { // 日付と場所。写真に撮影日が無く、場所も未入力なら何も書かない
  const { from, to } = dateRange(photos), d = dateLabel(from, to);
  let y = area.y;
  if (d) { items.push({ id: nid(), type: 'text', role: 'date', text: d, x: area.x, y, w: area.w, size: 42, font: 'hand', color: COLORS.ink, align: 'left', rot: 0, opacity: 1 }); y += 60; }
  if (place) { items.push({ id: nid(), type: 'text', role: 'place', text: place, x: area.x, y, w: area.w, size: 34, font: 'hand', color: '#8A6248', align: 'left', rot: 0, opacity: 1 }); y += 52; }
  return y === area.y ? 0 : y - area.y + 14;
}
const bgOf = (rand) => ({ color: rand() < 0.75 ? COLORS.cream : '#EFE6D8', texture: ['paper', 'dots', 'paper', 'grid'][Math.floor(rand() * 4)] });
const note = (x, y, w, h, rand) => ({ id: nid(), type: 'note', text: '', x, y, w, h, rot: (rand() * 2 - 1) * 1.2 });

function singlePage(photos, ctx) {
  const { rand } = ctx, area = areaOf('single'), items = [], head = header(items, area, photos, ctx.place);
  area.x = (GUTTER + OUTER) / 2;
  items.forEach((i) => { i.x = area.x; i.w = area.w; i.align = 'center'; });
  const main = [...photos].sort((a, b) => score(b) - score(a))[0], noteH = 130;
  const box = { x: area.x, y: area.y + head, w: area.w, h: area.h - head - noteH - 30 };
  const { rects } = arrange(photos, main, box, rand, { maxFill: photos.length === 1 ? 0.94 : 0.97 });
  items.push(...photoItems(rects, rand));
  const bottom = Math.max(...rects.map((r) => r.y + r.h));
  items.push(note(area.x + 120, Math.min(PH - 58 - noteH, bottom + 40), area.w - 240, noteH, rand));
  addStickers(items, rand, 2, area);
  return { id: nid(), kind: 'single', bg: bgOf(rand), items };
}
const SPLIT = { 3: [1, 2], 4: [2, 2], 5: [2, 3], 6: [3, 3], 7: [3, 4], 8: [3, 5] };
function spread(photos, ctx) {
  const { rand } = ctx, n = photos.length;
  let nl = SPLIT[n][0];
  // 日付が変わる所で左右を分けられるなら、そうする
  for (const c of [nl, nl - 1, nl + 1]) if (c >= 1 && c <= 3 && n - c >= 2 && n - c <= 5 && photoDay(photos[c - 1]) !== photoDay(photos[c])) { nl = c; break; }
  const lp = photos.slice(0, nl), rp = photos.slice(nl), bg = bgOf(rand), top = (l) => [...l].sort((a, b) => score(b) - score(a))[0];
  const la = areaOf('left'), li = [], head = header(li, la, photos, ctx.place);
  const lr = arrange(lp, top(lp), { x: la.x, y: la.y + head, w: la.w, h: la.h - head, valign: 0.35 }, rand);
  li.push(...photoItems(lr.rects, rand)); addStickers(li, rand, 2, la);
  const ra = areaOf('right'), ri = [], foot = 170;
  const rr = arrange(rp, top(rp), { x: ra.x, y: ra.y, w: ra.w, h: ra.h - foot - 24, valign: 0.5 }, rand, { avoid: lr.key });
  ri.push(...photoItems(rr.rects, rand));
  const fy = ra.y + ra.h - foot, { from, to } = dateRange(rp), tw = 290, flip = rand() < 0.5;
  ri.push({ id: nid(), type: 'ticket', date: dateLabel(from, to).replace(/^\d+年/, ''), place: ctx.place || '', x: flip ? ra.x : ra.x + ra.w - tw, y: fy + 16, w: tw, h: 134, rot: (flip ? -1 : 1) * (1.5 + rand() * 2) });
  ri.push(note(flip ? ra.x + tw + 34 : ra.x, fy + 8, ra.w - tw - 34, foot - 16, rand));
  addStickers(ri, rand, 2, ra);
  const sid = nid();
  return [{ id: nid(), kind: 'left', spread: sid, bg, items: li }, { id: nid(), kind: 'right', spread: sid, bg: { ...bg }, items: ri }];
}

// ---------- 表紙 ----------
// 候補を増やす時は、ここに1つ足すだけ
export const COVERS = [
  { id: 'kraft', name: 'クラフト紙', bg: { color: COLORS.kraft, texture: 'kraft' }, label: '#FBF8F1', ink: COLORS.ink, tape: 'pink' },
  { id: 'sage', name: 'セージ', bg: { color: '#A9B09B', texture: 'paper' }, label: COLORS.cream, ink: COLORS.ink, tape: 'kraft' },
  { id: 'cream', name: 'クリーム', bg: { color: COLORS.cream, texture: 'dots' }, label: '#FFFDF8', ink: COLORS.ink, tape: 'sage' },
];
export function coverPage(album, photo, seed) {
  const st = COVERS.find((c) => c.id === album.coverStyle) || COVERS[0], rand = rng(seed ^ 0x51ED), items = [];
  const date = dateLabel(album.dateFrom, album.dateTo), T = album.title || '', size = T.length <= 8 ? 82 : T.length <= 13 ? 64 : T.length <= 22 ? 48 : 38;
  const lines = Math.ceil((T.length * size) / 640) || 1, labelH = 56 + lines * size * 1.35 + (date ? 50 : 0) + (album.place ? 48 : 0), labelY = PH - 84 - labelH;
  const f = photo && fitFrame(photo.w / photo.h, 700, labelY - 84 - 66);
  if (f) {
    const r = { p: photo, x: (PW - f.w) / 2, y: 84 + (labelY - 84 - 50 - f.h) / 2, w: f.w, h: f.h, rot: -1.6 };
    items.push(...photoItems([r], rand)); items[1].color = st.tape;
  }
  items.push({ id: nid(), type: 'label', x: 90, y: labelY, w: 720, h: labelH, rot: 0, color: st.label });
  const tx = (role, text, y, s, color) => items.push({ id: nid(), type: 'text', role, text, x: 124, y, w: 652, size: s, font: 'hand', color, align: 'center', rot: 0, opacity: 1 });
  let y = labelY + 30;
  if (T) tx('title', T, y, size, st.ink);
  y += lines * size * 1.35 + 6;
  if (date) { tx('date', date, y, 36, '#5E5A50'); y += 48; }
  if (album.place) tx('place', album.place, y, 34, '#8A6248');
  addStickers(items, rand, 3, { x: 50, y: 50, w: PW - 100, h: PH - 100 });
  return { id: nid(), kind: 'cover', bg: { ...st.bg }, items };
}

// ---------- 全体 ----------
export function buildAlbum(album, photos, seed = 1) {
  const coverPhoto = photos.find((p) => p.id === album.coverPhotoId) || coverCandidates(photos)[0] || null;
  const pages = [coverPage(album, coverPhoto, seed)];
  paginate(photos).forEach((g, i) => {
    const ctx = { rand: rng(seed * 7919 + i * 104729), place: album.place || '' };
    if (g.length <= 2) pages.push(singlePage(g, ctx)); else pages.push(...spread(g, ctx));
  });
  carryNotes(album.pages || [], pages);
  return pages;
}
// 作り直しても、本人が書いた文は消さない（同じ写真が多いページの紙へ移す）
export function unitsOf(pages) { const out = []; for (const p of pages) { const l = out[out.length - 1]; if (p.kind === 'right' && l?.[0].spread === p.spread) l.push(p); else out.push([p]); } return out; }
function carryNotes(oldPages, pages) {
  const ids = (u) => new Set(u.flatMap((p) => p.items.filter((i) => i.type === 'photo').map((i) => i.photoId)));
  const slots = unitsOf(pages).filter((u) => u[0].kind !== 'cover').map((u) => ({ ids: ids(u), note: u.flatMap((p) => p.items).find((i) => i.type === 'note') })).filter((s) => s.note);
  if (!slots.length) return;
  for (const u of unitsOf(oldPages)) for (const o of u.flatMap((p) => p.items)) {
    if (o.type !== 'note' || !o.text) continue;
    const mine = ids(u), s = slots.map((x) => ({ x, n: [...mine].filter((i) => x.ids.has(i)).length })).sort((a, b) => b.n - a.n)[0].x;
    s.note.text = s.note.text ? `${s.note.text}\n${o.text}` : o.text;
  }
}
