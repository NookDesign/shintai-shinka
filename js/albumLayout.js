// 思い出アルバム：自動レイアウト（計算だけ。画面・保存には触らない）
// ページは 900×1200 の座標。items は後ろから順に重なる：
//   photo { photoId, x, y, w, h, rot }             … x,y は枠（白フチ）の左上、w,h は枠の大きさ。写真は切り抜かず縦横比のまま入る
//   text  { role, text, x, y, w, size, font, color, align, rot, opacity }  … y は1行目の上端
//   note  { text, x, y, w, h, rot }                … 手書き用の小さな紙（本人が書くまで空欄）
//   text に plate（色）を付けると、文字の下にラベルを敷く
//   ticket{ date, place, x, y, w, h, rot } / tape { x, y, w, h, rot, color }（x,y は中心） / sticker { kind, x, y, size, rot, color }（x,y は中心）
import { dayOf } from './util.js';

export const PW = 900, PH = 1200;
export const COLORS = { cream: '#F4EFE6', kraft: '#E5D7C4', brown: '#B98D70', sage: '#89917A', pink: '#C58F87', ink: '#34332F' };
export const BORDER = 14, BOTTOM = 34; // 白フチ（上と左右・下）
export const LAYOUT = 2; // 配置の作り方の版。上げると、作成済みのアルバムも開いた時に新しい配置になる（1つ前に戻せる）
const GUTTER = 62, OUTER = 28; // 綴じ目側・外側の余白。綴じ目に写真や文字を置かない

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
// 使う写真を選ぶ。似た写真（albumSimilar.js が付けた sim が同じ）は、いちばん良さそうな1枚だけを使う
// keep=true：本人が戻した写真（必ず使う）、keep=false：本人が外した写真。どちらも写真そのものは消さない
export function selectPhotos(photos) {
  const g = new Map(), use = [], out = [];
  for (const p of photos) { const k = p.sim || p.id; (g.get(k) || g.set(k, []).get(k)).push(p); }
  for (const l of g.values()) {
    const free = l.filter((p) => p.keep == null).sort((a, b) => score(b) - score(a)), kept = l.filter((p) => p.keep === true);
    use.push(...kept, ...(free.length ? [free[0]] : []));
  }
  for (const p of photos) if (!use.includes(p)) out.push(p);
  return { use, out };
}
// 表紙の候補（良さそうな順）
export function coverCandidates(photos) {
  return [...photos].sort((a, b) => score(b) - score(a));
}

// ---------- 写真をページに分ける ----------
// 1ページ5〜6枚（最大7枚）。日付ごとに分け、隣り合う2ページを見開きにする
const PAGE_MAX = 7, IDEAL = 6.3;
const timeOf = (p) => (p.takenAt ? Date.parse(p.takenAt) : null);
function splitDay(list) {
  const n = list.length, k = Math.ceil(n / IDEAL), avg = n / k;
  if (k === 1) return [list];
  const gaps = list.slice(1).map((p, i) => (timeOf(p) && timeOf(list[i]) ? timeOf(p) - timeOf(list[i]) : 0)), mx = Math.max(1, ...gaps), memo = new Map();
  const best = (i, left) => { // なるべく均等に、時間が空いた所で区切る
    if (left === 0) return i === n ? { c: 0, cut: [] } : null;
    const key = i * 100 + left; if (memo.has(key)) return memo.get(key);
    let r = null;
    for (let s = 2; s <= PAGE_MAX && i + s <= n; s++) {
      const q = best(i + s, left - 1); if (!q) continue;
      const c = q.c + (s - avg) ** 2 - (i + s < n ? 2 * (gaps[i + s - 1] / mx) : 0);
      if (!r || c < r.c) r = { c, cut: [i + s, ...q.cut] };
    }
    memo.set(key, r); return r;
  };
  let a = 0; return best(0, k).cut.map((c) => { const g = list.slice(a, c); a = c; return g; });
}
// 戻り値：[[左の写真, 右の写真] | [片ページの写真], …]
export function paginate(photos) {
  const list = sortPhotos(photos), days = [];
  if (!list.length) return [];
  for (const p of list) { const d = photoDay(p), l = days[days.length - 1]; if (l && l.d === d) l.g.push(p); else days.push({ d, g: [p] }); }
  const pages = days.flatMap((x) => splitDay(x.g));
  const join = (max) => { let bi = -1, bs = PAGE_MAX + 1; for (let i = 0; i + 1 < pages.length; i++) { const a = pages[i].length, b = pages[i + 1].length; if (Math.min(a, b) <= max && a + b < bs) { bs = a + b; bi = i; } } if (bi >= 0) pages.splice(bi, 2, [...pages[bi], ...pages[bi + 1]]); return bi >= 0; };
  while (join(2)); // 写真の少ない日は隣の日とまとめる
  if (pages.length % 2 && pages.length > 1) join(3);
  const out = []; for (let i = 0; i < pages.length; i += 2) out.push(pages.slice(i, i + 2));
  return out;
}

// ---------- 紙面いっぱいに詰める ----------
const frameAspect = (p) => { const a = p.w / p.h, w = 380; return (w + BORDER * 2) / (w / a + BORDER + BOTTOM); };
export function fitFrame(a, w, h) { // 枠の中の写真が縦横比 a になる、w×h に収まる最大の枠
  const iw = Math.min(w - BORDER * 2, (h - BORDER - BOTTOM) * a);
  return { w: iw + BORDER * 2, h: iw / a + BORDER + BOTTOM };
}
// 葉（写真か紙）を横並び・縦並びに分けていく組み方を乱数でたくさん作り、写真の縦横比にいちばん合うものを選ぶ
function tree(leaves, rand, dir) {
  if (leaves.length === 1) return leaves[0];
  const k = leaves.length > 2 && rand() < 0.4 ? 3 : 2, cuts = new Set(); while (cuts.size < k - 1) cuts.add(1 + Math.floor(rand() * (leaves.length - 1)));
  const at = [0, ...[...cuts].sort((a, b) => a - b), leaves.length];
  return { dir, kids: at.slice(1).map((e, i) => tree(leaves.slice(at[i], e), rand, dir === 'r' ? 'c' : 'r')) };
}
const asp = (t) => (t.kids ? (t.a = t.dir === 'r' ? t.kids.reduce((s, x) => s + asp(x), 0) : 1 / t.kids.reduce((s, x) => s + 1 / asp(x), 0)) : t.a);
function lay(t, x, y, w, h, out) { // 親の大きさを、縦横比に応じて子に配る（すき間なし）
  if (!t.kids) { out.push({ leaf: t, x, y, w, h }); return; }
  const sum = t.kids.reduce((s, k) => s + (t.dir === 'r' ? k.a : 1 / k.a), 0);
  for (const k of t.kids) { const q = (t.dir === 'r' ? k.a : 1 / k.a) / sum; if (t.dir === 'r') { lay(k, x, y, w * q, h, out); x += w * q; } else { lay(k, x, y, w, h * q, out); y += h * q; } }
}
const CROP = 1.26; // 端の切り落としはここまで。それ以上は余白にする
function collage(photos, main, box, paper, rand, big = 1) {
  const n = photos.length, B = box.w / box.h; let best = null;
  for (let t = 0; t < 1400; t++) {
    const L = photos.map((p) => ({ p, a: frameAspect(p) }));
    if (t % 3 === 0 && n > 2) { const i = Math.floor(rand() * (n - 1)); [L[i], L[i + 1]] = [L[i + 1], L[i]]; }
    L.splice(Math.floor(rand() * (n + 1)), 0, { paper: true, a: paper.a[0] + rand() * (paper.a[1] - paper.a[0]) });
    const T = tree(L, rand, rand() < 0.5 ? 'r' : 'c'), A = asp(T), r = A / B;
    const w = r > 1 ? box.w : box.h * A * Math.min(1 / r, CROP), h = r > 1 ? (box.w / A) * Math.min(r, CROP) : box.h, cells = [];
    lay(T, box.x + (box.w - w) / 2, box.y + (box.h - h) / 2, w, h, cells);
    const ideal = Math.sqrt((w * h) / (n + 0.8)), P = cells.find((c) => c.leaf.paper), ph = cells.filter((c) => !c.leaf.paper);
    let v = 5 * (w * h) / (box.w * box.h) - 2.2 * Math.abs(Math.log(Math.min(CROP, Math.max(1 / CROP, r))));
    for (const c of ph) { const m = Math.min(c.w, c.h) / ideal; if (m < 0.62) v -= (0.62 - m) * 5; }
    if (P.w < paper.w) v -= (paper.w - P.w) / 40; if (P.h < paper.h) v -= (paper.h - P.h) / 40;
    const share = (P.w * P.h) / (w * h); if (share > paper.max) v -= (share - paper.max) * 14;
    if (n > 1) { const M = ph.find((c) => c.leaf.p === main), o = Math.max(...ph.filter((c) => c !== M).map((c) => c.w * c.h)); v += 0.7 * big * Math.max(-0.5, Math.min(big, (M.w * M.h) / o - 1)); }
    v += rand() * 0.25; // 「別の配置」で違う組み方も出るように
    if (!best || v > best.v) best = { v, ph, P };
  }
  return best;
}

// ---------- 飾り ----------
const TAPES = ['pink', 'sage', 'kraft', 'brown'];
export function bbox(it) { // 傾きを含めた外枠
  const c = ['tape', 'sticker'].includes(it.type), w = it.type === 'sticker' ? it.size : it.w, h = it.type === 'sticker' ? it.size : it.h || (it.size || 30) * 1.4;
  const cx = c ? it.x : it.x + w / 2, cy = c ? it.y : it.y + h / 2, r = Math.abs((it.rot || 0) * Math.PI / 180), W = w * Math.cos(r) + h * Math.sin(r), H = w * Math.sin(r) + h * Math.cos(r);
  return { x: cx - W / 2, y: cy - H / 2, w: W, h: H };
}
const hit = (a, b, m) => a.x < b.x + b.w + m && b.x < a.x + a.w + m && a.y < b.y + b.h + m && b.y < a.y + a.h + m;
function photoItems(cells, main, rand) {
  const out = [], tapes = [];
  cells.forEach((c, i) => {
    // 枠を少しはみ出させ、隣の白フチと重ねる
    const e = 5, w = c.w + e * 2, h = c.h + e * 2, rot = (rand() * 2 - 1) * Math.min(2.4, (22 / Math.max(w, h)) * 57.3) * (c.leaf.p === main ? 0.6 : 1), j = () => (rand() * 2 - 1) * 4;
    const it = { id: nid(), type: 'photo', photoId: c.leaf.p.id, x: c.x - e + j(), y: c.y - e + j(), w, h, rot, main: c.leaf.p === main }; out.push(it);
    if (rand() < 0.35) return;
    // テープは白フチの角か上に。写真の面にはほとんど掛けない
    const th = rot * Math.PI / 180, cx = it.x + w / 2, cy = it.y + h / 2, side = rand() < 0.5 ? -1 : 1, corner = rand() < 0.5, dx = corner ? side * (w / 2 - 14) : (rand() * 0.4 - 0.2) * w, dy = -h / 2 + (corner ? 8 : 0);
    tapes.push({ id: nid(), type: 'tape', x: Math.max(50, Math.min(PW - 50, cx + dx * Math.cos(th) - dy * Math.sin(th))), y: Math.max(20, cy + dx * Math.sin(th) + dy * Math.cos(th)), w: Math.min(118, w * 0.34), h: 30, rot: corner ? side * 42 : rot + rand() * 4 - 2, color: TAPES[(i + Math.floor(rand() * 4)) % 4] });
  });
  return [...out, ...tapes];
}
// 写真の角が集まる所に、切り抜きの花やシールを貼る（紙の文字には重ねない）
function addStickers(items, cells, P, rand, count, side) {
  const pts = [], kinds = ['bouquet', 'flower', 'star', 'heart', 'leaf', 'sparkle'], lo = side === 'right' ? 110 : 66, hi = side === 'left' ? PW - 110 : PW - 66;
  for (const c of cells) for (const [x, y] of [[c.x, c.y], [c.x + c.w, c.y], [c.x, c.y + c.h], [c.x + c.w, c.y + c.h]]) if (y > 66 && y < PH - 66) pts.push([Math.max(lo, Math.min(hi, x)), y]);
  let n = 0; const first = rand() < 0.8 ? 0 : 1;
  for (let t = 0; t < 60 && n < count && pts.length; t++) {
    const [x, y] = pts.splice(Math.floor(rand() * pts.length), 1)[0], kind = kinds[(n * (1 + Math.floor(rand() * 2)) + first) % 6], size = kind === 'bouquet' ? 128 + rand() * 30 : 74 + rand() * 24;
    const s = { id: nid(), type: 'sticker', kind, color: ['pink', 'sage', 'brown'][Math.floor(rand() * 3)], size, rot: (rand() * 2 - 1) * 24, x, y };
    if (hit(bbox(s), { x: P.x + 16, y: P.y + 16, w: P.w - 32, h: P.h - 32 }, 0) || items.some((i) => (i.type === 'sticker' || i.plate) && hit(bbox(s), bbox(i), 60)) || items.some((i) => i.type === 'photo' && Math.hypot(i.x + i.w / 2 - x, i.y + i.h / 2 - y) < size * 0.9)) continue;
    items.push(s); n++;
  }
}
// ---------- 文字・紙 ----------
const wide = (t) => [...t].reduce((s, c) => s + (/[ -~]/.test(c) ? 0.56 : 1), 0); // 文字の幅のおおよそ（1＝文字の大きさ）
const fitSize = (t, w, max, min = 22) => Math.max(min, Math.min(max, w / Math.max(1, wide(t))));
const text = (role, t, x, y, w, size, color, o = {}) => ({ id: nid(), type: 'text', ...(role ? { role } : {}), text: t, x, y, w, size, font: 'hand', color, align: 'center', rot: 0, opacity: 1, ...o });
// 日付・場所・題名の紙。rows: [role, 文字, 最大の大きさ, 色]
function card(items, c, rows, color, max2 = 1) {
  items.push({ id: nid(), type: 'label', x: c.x, y: c.y, w: c.w, h: c.h, rot: 0, color });
  const w = c.w - 60; let L = rows.filter((r) => r[1]).map(([role, t0, max, col]) => {
    let t = t0; const longest = () => Math.max(...t.split('\n').map(wide));
    if (role === 'date' && fitSize(t, w * 0.96, max, 0) < Math.min(max, 40)) t = t.replace(/^(\d+年)/, '$1\n').replace(/〜(?=\d+年)/, '〜\n'); // 日付の途中で折り返さない
    const two = role === 'title' && longest() > 9 && max2 > 1, lines = two ? 2 : t.split('\n').length;
    return { role, t, col, lines, s: Math.min(max, (w * (two ? 1.75 : 0.96)) / longest()) };
  });
  const tot = () => L.reduce((s, r) => s + r.s * r.lines * 1.35, 0), k = Math.min(1, (c.h - 44) / tot()); L = L.map((r) => ({ ...r, s: r.s * k }));
  let y = c.y + (c.h - tot()) / 2; for (const r of L) { items.push(text(r.role, r.t, c.x + 32, y, w, r.s, r.col)); y += r.s * r.lines * 1.35; }
}
const note = (x, y, w, h, rand) => ({ id: nid(), type: 'note', text: '', x, y, w, h, rot: (rand() * 2 - 1) * 1.5 });
const areaOf = (side) => ({ x: side === 'right' ? GUTTER : OUTER, w: PW - GUTTER - OUTER, y: 58, h: PH - 116 });

const BGS = [[COLORS.kraft, 'kraft'], [COLORS.cream, 'paper'], ['#D9C6AB', 'kraft'], [COLORS.cream, 'grid'], [COLORS.kraft, 'dots']];
const bgOf = (rand) => { const [color, texture] = BGS[Math.floor(rand() * BGS.length)]; return { color, texture }; };
const top = (l) => [...l].sort((a, b) => score(b) - score(a))[0];
const inset = (c, d) => ({ x: c.x + d, y: c.y + d, w: c.w - d * 2, h: c.h - d * 2 });
const short = (d) => d.replace(/^\d+年/, '');

function makePage(photos, kind, ctx, bg) {
  const { rand, place } = ctx, side = kind === 'single' ? 'single' : kind, area = areaOf(side), few = photos.length < 4;
  if (kind === 'single') area.x = (PW - area.w) / 2;
  const { from, to } = dateRange(photos), date = dateLabel(from, to), main = top(photos), info = kind !== 'right';
  const paper = kind === 'left' ? { a: [1.2, 3], w: 330, h: 185, max: few ? 0.3 : 0.14 } : { a: [0.9, 2.6], w: 350, h: kind === 'single' ? 340 : 230, max: few ? 0.34 : kind === 'single' ? 0.2 : 0.17 };
  const { ph, P } = collage(photos, main, area, paper, rand), items = photoItems(ph, main, rand), c = inset(P, 8), rows = [['date', date, 58, COLORS.ink], ['place', place, 44, '#8A6248']];
  if (!date && !place) rows.push([null, ctx.title, 54, COLORS.ink]);
  const has = rows.some((r) => r[1]);
  if (kind === 'left') { if (has) card(items, c, rows, '#FBF8F1'); else items.push({ id: nid(), type: 'ticket', date: '', place: '', x: c.x, y: c.y, w: c.w, h: c.h, rot: 0 }); }
  else {
    // ひとこと用の紙に、日付の紙（片ページ）かチケット（右ページ）を少し重ねる
    const sideBy = c.w / c.h > 1.75, a = sideBy ? { x: c.x, y: c.y, w: c.w * 0.58, h: c.h } : { x: c.x, y: c.y, w: c.w, h: c.h * 0.6 };
    const b = sideBy ? { x: c.x + c.w * 0.55, y: c.y + c.h * 0.08, w: c.w * 0.45, h: c.h * 0.84 } : { x: c.x + c.w * 0.1, y: c.y + c.h * 0.57, w: c.w * 0.9, h: c.h * 0.43 };
    items.push(note(a.x, a.y, a.w, a.h, rand));
    if (info && has) card(items, b, rows, '#FBF8F1');
    else { const w = Math.min(b.w, b.h * 2.6), h = Math.min(b.h, w / 1.7); items.push({ id: nid(), type: 'ticket', date: short(date), place: place || '', x: b.x + (b.w - w) / 2, y: b.y + (b.h - h) / 2, w, h, rot: 1 + rand() * 2 }); }
  }
  // 日付が変わる写真に、その日のラベルを付ける
  if (from !== to) { let last = null; for (const p of photos) { const d = photoDay(p); if (d && d !== last) { const f = items.find((i) => i.photoId === p.id), t = short(dateLabel(d, d)), size = 30, w = wide(t) * size + 40; items.push(text(null, t, f.x + 18, f.y + f.h - 62, w, size, '#FFFDF7', { plate: COLORS.ink, rot: f.rot })); } last = d || last; } }
  addStickers(items, ph, P, rand, few ? 2 : 3, side);
  return { id: nid(), kind, bg, items };
}

// ---------- 表紙 ----------
// 候補を増やす時は、ここに1つ足すだけ
export const COVERS = [
  { id: 'kraft', name: 'クラフト紙', bg: { color: COLORS.kraft, texture: 'kraft' }, label: '#FBF8F1', ink: COLORS.ink, tape: 'pink' },
  { id: 'sage', name: 'セージ', bg: { color: '#A9B09B', texture: 'paper' }, label: COLORS.cream, ink: COLORS.ink, tape: 'kraft' },
  { id: 'cream', name: 'クリーム', bg: { color: COLORS.cream, texture: 'dots' }, label: '#FFFDF8', ink: COLORS.ink, tape: 'sage' },
];
// others：表紙に小さく添える写真の候補（良さそうな順に3枚まで使う）
export function coverPage(album, photo, seed, others = []) {
  const st = COVERS.find((c) => c.id === album.coverStyle) || COVERS[0], rand = rng(seed ^ 0x51ED), date = dateLabel(album.dateFrom, album.dateTo);
  const rows = [['title', album.title, 96, st.ink], ['date', date, 38, '#5E5A50'], ['place', album.place, 38, '#8A6248']], box = { x: 34, y: 34, w: PW - 68, h: PH - 68 };
  const sub = coverCandidates(others.filter((p) => p !== photo && p.id !== photo?.id)).slice(0, 3), ps = photo ? [photo, ...sub] : [];
  let items = [], ph = [], P = { x: 90, y: 400, w: 720, h: 400 };
  if (photo) { ({ ph, P } = collage(ps, photo, box, { a: [1.3, 2.8], w: 470, h: 270, max: 0.27 }, rand, 2.6)); items = photoItems(ph, photo, rand); items.sort((a, b) => !!b.main - !!a.main); }
  for (const t of items.filter((i) => i.type === 'tape')) t.color = st.tape;
  if (rows.some((r) => r[1])) card(items, inset(P, 8), rows, st.label, 2);
  if (photo) addStickers(items, ph, P, rand, 3, 'cover');
  return { id: nid(), kind: 'cover', bg: { ...st.bg }, items };
}

// ---------- 全体 ----------
export function buildAlbum(album, all, seed = 1) {
  const { use: photos } = selectPhotos(all), coverPhoto = all.find((p) => p.id === album.coverPhotoId) || coverCandidates(photos)[0] || null;
  const pages = [coverPage(album, coverPhoto, seed, photos)];
  paginate(photos).forEach((g, i) => {
    const ctx = { rand: rng(seed * 7919 + i * 104729), place: album.place || '', title: album.title || '' }, bg = bgOf(ctx.rand);
    if (g.length === 1) pages.push(makePage(g[0], 'single', ctx, bg));
    else { const spread = nid(); pages.push({ ...makePage(g[0], 'left', ctx, bg), spread }, { ...makePage(g[1], 'right', ctx, { ...bg }), spread }); }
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
    if (!o.text || !(o.type === 'note' || (o.type === 'text' && !o.role && !o.plate && o.text !== '文字'))) continue; // 本人が足した文字も紙へ移す
    const mine = ids(u), s = slots.map((x) => ({ x, n: [...mine].filter((i) => x.ids.has(i)).length })).sort((a, b) => b.n - a.n)[0].x;
    s.note.text = s.note.text ? `${s.note.text}\n${o.text}` : o.text;
  }
}
