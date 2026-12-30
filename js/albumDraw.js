// 思い出アルバム：ページを描く（プレビュー・一覧の表紙・書き出しで同じ描き方を使う）
import { PW, PH, COLORS, BORDER, BOTTOM } from './albumLayout.js';

// ---------- 文字 ----------
export const FONTS = { // 端末にある書体と、同梱の手書き書体（vendor/fonts、SIL OFL）
  hand: { name: '手書き', css: '"AlbumHand", "Hiragino Maru Gothic ProN", sans-serif' },
  maru: { name: '丸ゴシック', css: '"Hiragino Maru Gothic ProN", "Hiragino Sans", sans-serif' },
  gothic: { name: 'ゴシック', css: '"Hiragino Sans", "Noto Sans JP", sans-serif' },
  mincho: { name: '明朝', css: '"Hiragino Mincho ProN", "Noto Serif JP", serif' },
};
const fontOf = (k) => (FONTS[k] || FONTS.hand).css;
let fontP = null;
export function loadFonts() {
  fontP ||= new FontFace('AlbumHand', `url(${new URL('../vendor/fonts/yomogi.woff2', import.meta.url).href})`).load().then((f) => { document.fonts.add(f); }).catch(() => { fontP = null; });
  return fontP; // 読めない時（初回が圏外など）は端末の丸ゴシックで描く
}
const HEAD = /^[、。，．・）」』】！？!?)\]ー々ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/; // 行の先頭に置かない文字
export function wrapText(g, text, width) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
    let line = '';
    for (const ch of para) {
      if (line && g.measureText(line + ch).width > width) {
        if (HEAD.test(ch) && line.length > 1) { out.push(line.slice(0, -1)); line = line.slice(-1) + ch; } else { out.push(line); line = ch; }
      } else line += ch;
    }
    out.push(line);
  }
  return out;
}
export const LINE = 1.35;
export function measure(it) { // 文字の高さ（編集の選択枠に使う）
  const g = (measure.g ||= document.createElement('canvas').getContext('2d'));
  g.font = `${it.size}px ${fontOf(it.font)}`;
  return wrapText(g, it.text, it.w).length * it.size * LINE;
}
function drawLines(g, lines, x, y, w, size, align) {
  g.textAlign = align || 'left'; g.textBaseline = 'middle';
  const tx = align === 'center' ? x + w / 2 : align === 'right' ? x + w : x;
  lines.forEach((l, i) => g.fillText(l, tx, y + size * LINE * (i + 0.5)));
}

// ---------- 紙 ----------
const tint = { pink: COLORS.pink, sage: COLORS.sage, kraft: '#D3BE9F', brown: COLORS.brown, blue: '#8FA6B5', yellow: '#DDBD74', ink: COLORS.ink };
export const TINTS = tint;
export const colorOf = (c) => tint[c] || c || COLORS.pink;
let grain = null;
function grainTile() {
  if (grain) return grain;
  const c = document.createElement('canvas'), n = 180; c.width = c.height = n;
  const g = c.getContext('2d'), d = g.createImageData(n, n); let s = 7;
  for (let i = 0; i < d.data.length; i += 4) { s = (s * 16807) % 2147483647; const v = s % 256; d.data[i] = d.data[i + 1] = d.data[i + 2] = v > 128 ? 255 : 90; d.data[i + 3] = Math.abs(v - 128) / 10; }
  g.putImageData(d, 0, 0); return (grain = c);
}
function paper(g, bg = {}) {
  g.fillStyle = bg.color || COLORS.cream; g.fillRect(0, 0, PW, PH);
  const t = bg.texture || 'paper';
  if (t === 'dots') { g.fillStyle = 'rgba(120,96,70,.17)'; for (let y = 24; y < PH; y += 36) for (let x = 18; x < PW; x += 36) { g.beginPath(); g.arc(x, y, 2, 0, 7); g.fill(); } }
  if (t === 'grid') { g.strokeStyle = 'rgba(120,96,70,.11)'; g.lineWidth = 1.2; g.beginPath(); for (let y = 24; y < PH; y += 40) { g.moveTo(0, y); g.lineTo(PW, y); } for (let x = 10; x < PW; x += 40) { g.moveTo(x, 0); g.lineTo(x, PH); } g.stroke(); }
  if (t !== 'plain') { g.save(); g.globalAlpha = t === 'kraft' ? 1 : 0.6; g.fillStyle = g.createPattern(grainTile(), 'repeat'); g.fillRect(0, 0, PW, PH); g.restore(); }
  if (t === 'kraft') { let s = 11; g.strokeStyle = 'rgba(120,84,52,.16)'; g.lineWidth = 1.4; for (let i = 0; i < 150; i++) { const r = () => (s = (s * 16807) % 2147483647) / 2147483647; const x = r() * PW, y = r() * PH, a = r() * 6.3, l = 6 + r() * 16; g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); g.stroke(); } }
}
function spine(g, side) { // 綴じ目の影
  const x = side === 'left' ? PW : 0, d = side === 'left' ? -1 : 1, gr = g.createLinearGradient(x, 0, x + d * 56, 0);
  gr.addColorStop(0, 'rgba(70,50,32,.24)'); gr.addColorStop(0.35, 'rgba(70,50,32,.07)'); gr.addColorStop(1, 'rgba(70,50,32,0)');
  g.fillStyle = gr; g.fillRect(side === 'left' ? PW - 56 : 0, 0, 56, PH);
}

// ---------- 飾り ----------
const shadow = (g, k, blur, dy, a) => { g.shadowColor = `rgba(70,50,32,${a})`; g.shadowBlur = blur * k; g.shadowOffsetY = dy * k; g.shadowOffsetX = 0; };
const noShadow = (g) => { g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetY = 0; };
function tape(g, it) {
  const { w, h } = it, n = 5, s = h / n / 2;
  g.beginPath(); g.moveTo(-w / 2, -h / 2); g.lineTo(w / 2, -h / 2);
  for (let i = 0; i < n; i++) { g.lineTo(w / 2 - 5, -h / 2 + (i * 2 + 1) * s); g.lineTo(w / 2, -h / 2 + (i * 2 + 2) * s); }
  g.lineTo(-w / 2, h / 2);
  for (let i = n - 1; i >= 0; i--) { g.lineTo(-w / 2 + 5, -h / 2 + (i * 2 + 1) * s); g.lineTo(-w / 2, -h / 2 + i * 2 * s); }
  g.closePath(); g.globalAlpha *= 0.82; g.fillStyle = colorOf(it.color); g.fill();
  g.save(); g.clip(); g.fillStyle = 'rgba(255,255,255,.22)'; for (let x = -w / 2 - h; x < w / 2; x += 18) { g.beginPath(); g.moveTo(x, h / 2); g.lineTo(x + h, -h / 2); g.lineTo(x + h + 7, -h / 2); g.lineTo(x + 7, h / 2); g.fill(); } g.restore();
}
export const STICKERS = { bouquet: '花束', flower: '花', star: '星', heart: 'ハート', leaf: '葉', sparkle: 'きらめき', stamp: '切手' };
// シールは白いフチ付きの切り抜き風。1回目で白いフチと影、2回目で絵を描く
function sticker(g, it, k = 1) {
  if (it.kind !== 'stamp' && !it.flat) { g.save(); shadow(g, k, 7, 3, 0.3); shape(g, it, true); g.restore(); }
  shape(g, it, false);
}
function bouquet(g, it, cut) {
  const c = colorOf(it.color), P = (fill, line) => { g.fillStyle = fill; g.fill(); if (cut) { g.lineWidth = 13; g.strokeStyle = '#FFFEFB'; } else { g.lineWidth = 1.6; g.strokeStyle = line; } g.stroke(); };
  const W = '#FFFEFB', leaf = (x, y, a, l) => { g.save(); g.translate(x, y); g.rotate(a); g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(l * 0.5, -l * 0.34, l, 0); g.quadraticCurveTo(l * 0.5, l * 0.34, 0, 0); P(cut ? W : '#9BA886', '#69745A'); if (!cut) { g.beginPath(); g.moveTo(4, 0); g.lineTo(l * 0.85, 0); g.stroke(); } g.restore(); };
  const fl = (x, y, r, n, a0) => { for (let i = 0; i < n; i++) { const a = a0 + (i * 2 * Math.PI) / n; g.beginPath(); g.ellipse(x + Math.cos(a) * r * 0.58, y + Math.sin(a) * r * 0.58, r * 0.52, r * 0.34, a, 0, 7); P(cut ? W : '#FBF3EA', c); } if (cut) return; g.fillStyle = c; g.globalAlpha *= 0.3; g.beginPath(); g.arc(x, y, r * 0.5, 0, 7); g.fill(); g.globalAlpha /= 0.3; g.beginPath(); g.arc(x, y, r * 0.2, 0, 7); P('#DDBD74', '#B98D70'); };
  leaf(2, 12, 0.5, 44); leaf(-2, 14, 1.7, 42); leaf(-6, 8, 2.7, 42); leaf(6, -8, -0.75, 46); leaf(-8, -8, -2.5, 38);
  fl(-13, 6, 27, 6, 0.3); fl(17, -10, 22, 5, 0.9); fl(12, 20, 14, 5, 0.2);
}
function shape(g, it, cut) {
  const c = cut ? '#FFFEFB' : colorOf(it.color); g.save(); g.scale(it.size / 100, it.size / 100); g.lineJoin = g.lineCap = 'round';
  if (it.kind === 'bouquet') bouquet(g, it, cut); else draw1(g, it, c, cut);
  g.restore();
}
function draw1(g, it, c, cut) {
  g.lineWidth = cut ? 20 : 5; g.strokeStyle = c; g.fillStyle = c;
  const soft = () => { const a = g.globalAlpha; g.globalAlpha = cut ? a : a * 0.5; g.fill(); g.globalAlpha = a; g.stroke(); };
  if (it.kind === 'heart') { g.beginPath(); g.moveTo(1, 38); g.bezierCurveTo(-62, -2, -40, -46, -14, -38); g.bezierCurveTo(-4, -35, 0, -26, 1, -18); g.bezierCurveTo(6, -36, 22, -44, 36, -32); g.bezierCurveTo(54, -14, 34, 16, 1, 38); soft(); }
  else if (it.kind === 'star') { g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 19 : 43, a = -Math.PI / 2 + i * Math.PI / 5 + (i % 3) * 0.03; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); soft(); }
  else if (it.kind === 'leaf') { g.beginPath(); g.moveTo(-34, 38); g.quadraticCurveTo(-6, 6, 30, -40); g.stroke(); for (const [x, y, d] of [[-14, 14, 1], [2, -4, -1], [16, -22, 1], [-20, 22, -1]]) { g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + (d > 0 ? 26 : -8), y + (d > 0 ? 8 : -26), x + (d > 0 ? 30 : -24), y + (d > 0 ? -10 : -20)); g.quadraticCurveTo(x + (d > 0 ? 12 : -20), y + (d > 0 ? -8 : -2), x, y); soft(); } }
  else if (it.kind === 'sparkle') { for (const [x, y, r] of [[-8, 6, 34], [30, -28, 16], [28, 30, 10]]) { g.beginPath(); g.moveTo(x, y - r); g.quadraticCurveTo(x, y, x + r, y); g.quadraticCurveTo(x, y, x, y + r); g.quadraticCurveTo(x, y, x - r, y); g.quadraticCurveTo(x, y, x, y - r); soft(); } }
  else if (it.kind === 'stamp') { // 切手（日付や地名は書かない）
    g.fillStyle = '#FFFDF8'; g.fillRect(-38, -48, 76, 96); g.fillStyle = c; g.globalAlpha *= 0.35; g.fillRect(-29, -39, 58, 78); g.globalAlpha /= 0.35;
    g.lineWidth = 2.5; g.setLineDash([1, 7]); g.strokeRect(-38, -48, 76, 96); g.setLineDash([]); g.lineWidth = 4; g.beginPath(); g.moveTo(-24, 24); g.lineTo(-6, -4); g.lineTo(6, 12); g.lineTo(14, 2); g.lineTo(26, 24); g.stroke(); g.beginPath(); g.arc(13, -20, 7, 0, 7); g.stroke();
  } else { // 花
    for (let i = 0; i < 5; i++) { const a = -Math.PI / 2 + i * Math.PI * 0.4; g.beginPath(); g.ellipse(Math.cos(a) * 24, Math.sin(a) * 24, 20, 14, a, 0, 7); soft(); }
    g.beginPath(); g.arc(0, 0, 9, 0, 7); g.fillStyle = cut ? c : '#F4EFE6'; g.fill(); g.stroke();
  }
}
function ticket(g, it, k) {
  const { w, h } = it, r = 13; g.translate(-w / 2, -h / 2);
  g.beginPath(); g.moveTo(0, 0); g.lineTo(w, 0); g.lineTo(w, h / 2 - r); g.arc(w, h / 2, r, -Math.PI / 2, Math.PI / 2, true); g.lineTo(w, h); g.lineTo(0, h); g.lineTo(0, h / 2 + r); g.arc(0, h / 2, r, Math.PI / 2, -Math.PI / 2, true); g.closePath();
  shadow(g, k, 8, 3, 0.2); g.fillStyle = COLORS.kraft; g.fill(); noShadow(g);
  g.strokeStyle = COLORS.brown; g.lineWidth = 2; g.strokeRect(16, 12, w - 32, h - 24);
  g.setLineDash([5, 6]); g.beginPath(); g.moveTo(w - 58, 12); g.lineTo(w - 58, h - 12); g.stroke(); g.setLineDash([]);
  g.save(); g.translate(w - 37, h / 2); shape(g, { kind: 'star', size: 26, color: 'brown' }, false); g.restore();
  const tw = w - 58 - 36, rows = [it.place, it.date].filter(Boolean);
  g.fillStyle = COLORS.ink; g.textBaseline = 'middle'; g.textAlign = 'center';
  if (!rows.length) { g.strokeStyle = COLORS.brown; g.lineWidth = 2; for (const y of [0.36, 0.5, 0.64]) { g.beginPath(); g.moveTo(34, h * y); g.lineTo(26 + tw - 6, h * y); g.stroke(); } return; }
  rows.forEach((t, i) => {
    let s = 26, L; do { g.font = `${s}px ${fontOf('hand')}`; L = wrapText(g, t, tw); s -= 1; } while (L.length > (rows.length > 1 ? 2 : 3) && s > 13);
    if (rows.length > 1 && L.length > 1) { while (s > 15) { s--; g.font = `${s}px ${fontOf('hand')}`; } L = wrapText(g, t, tw).slice(0, 2); }
    const cy = rows.length > 1 ? h * (i ? 0.69 : 0.32) : h / 2;
    L.forEach((l, j) => g.fillText(l, 24 + tw / 2, cy + (j - (L.length - 1) / 2) * (s + 4)));
  });
}
function noteCard(g, it, k) {
  const { w, h } = it; g.translate(-w / 2, -h / 2);
  shadow(g, k, 9, 3, 0.2); g.fillStyle = '#FFFDF7'; g.fillRect(0, 0, w, h); noShadow(g);
  const pad = 24; let s = it.size || 30, L = [];
  if (it.text) { for (;;) { g.font = `${s}px ${fontOf(it.font || 'hand')}`; L = wrapText(g, it.text, w - pad * 2); if (L.length * s * 1.4 <= h - 26 || s <= 15) break; s -= 1; } }
  const lh = it.text ? s * 1.4 : 38, n = Math.max(1, Math.floor((h - 26) / lh)), y0 = (h - n * lh) / 2;
  g.strokeStyle = 'rgba(137,145,122,.4)'; g.lineWidth = 1.5; g.beginPath(); for (let i = 1; i <= n; i++) { g.moveTo(pad - 6, y0 + i * lh - 2); g.lineTo(w - pad + 6, y0 + i * lh - 2); } g.stroke();
  g.fillStyle = it.color || COLORS.ink; g.textBaseline = 'middle'; g.textAlign = it.align || 'left';
  const off = Math.max(0, Math.floor((n - L.length) / 2)), tx = it.align === 'center' ? w / 2 : it.align === 'right' ? w - pad : pad;
  L.slice(0, n).forEach((l, i) => g.fillText(l, tx, y0 + (i + off + 0.5) * lh));
}

// ---------- 写真 ----------
// crop { x, y, s } … 表示範囲（第2段階の編集用。s=1 で枠いっぱい、x,y は中心のずれ -1〜1）
function photo(g, it, k, img) {
  const { w, h } = it, pw = w - BORDER * 2, ph = h - BORDER - BOTTOM; g.translate(-w / 2, -h / 2);
  shadow(g, k, 14, 5, 0.26); g.fillStyle = '#FFFEFB'; g.fillRect(0, 0, w, h); noShadow(g);
  if (!img) { g.fillStyle = '#DDD3C4'; g.fillRect(BORDER, BORDER, pw, ph); return; }
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, c = it.crop || {}, z = Math.max(pw / iw, ph / ih) * (c.s || 1);
  const sw = pw / z, sh = ph / z, sx = (iw - sw) / 2 * (1 + (c.x || 0)), sy = (ih - sh) / 2 * (1 + (c.y || 0));
  g.imageSmoothingQuality = 'high'; g.drawImage(img, sx, sy, sw, sh, BORDER, BORDER, pw, ph);
}

// ---------- ページ ----------
function plate(g, it, k, h) { // 文字の下に敷く細いラベル
  g.font = `${it.size}px ${fontOf(it.font)}`; const w = Math.min(it.w, Math.max(...wrapText(g, it.text, it.w).map((l) => g.measureText(l).width))) + 32;
  shadow(g, k, 5, 2, 0.25); g.fillStyle = it.plate; g.fillRect(-w / 2, -h / 2 - 2, w, h + 4); noShadow(g);
}
export function drawItem(g, it, k, getImg) {
  const mid = it.type === 'tape' || it.type === 'sticker', h = it.type === 'text' ? measure(it) : it.h;
  g.save(); g.globalAlpha = it.opacity ?? 1;
  g.translate(mid ? it.x : it.x + it.w / 2, mid ? it.y : it.y + h / 2); g.rotate((it.rot || 0) * Math.PI / 180);
  if (it.type === 'photo') photo(g, it, k, getImg(it.photoId));
  else if (it.type === 'tape') tape(g, it);
  else if (it.type === 'sticker') sticker(g, it, k);
  else if (it.type === 'ticket') ticket(g, it, k);
  else if (it.type === 'note') noteCard(g, it, k);
  else if (it.type === 'label') { g.translate(-it.w / 2, -it.h / 2); shadow(g, k, 9, 3, 0.18); g.fillStyle = it.color; g.fillRect(0, 0, it.w, it.h); noShadow(g); g.strokeStyle = 'rgba(185,141,112,.55)'; g.lineWidth = 2; g.strokeRect(12, 12, it.w - 24, it.h - 24); }
  else if (it.type === 'text') { if (it.plate) plate(g, it, k, h); g.font = `${it.size}px ${fontOf(it.font)}`; g.fillStyle = it.color || COLORS.ink; drawLines(g, wrapText(g, it.text, it.w), -it.w / 2, -h / 2, it.w, it.size, it.align); }
  g.restore();
}
// g に x から幅 px のページを1枚描く。getImg(photoId) は読み込み済みの画像か null
export function drawPage(g, page, px, getImg, x = 0, { gutter = true } = {}) {
  const k = px / PW;
  g.save(); g.setTransform(k, 0, 0, k, x, 0); g.beginPath(); g.rect(0, 0, PW, PH); g.clip();
  paper(g, page.bg);
  for (const it of page.items) drawItem(g, it, k, getImg);
  if (gutter && (page.kind === 'left' || page.kind === 'right')) spine(g, page.kind);
  g.restore();
}
