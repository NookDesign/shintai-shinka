// 思い出アルバム：似た写真を見つける（同じ料理・同じ景色を続けて撮ったもの）。端末の中だけで計算する
// 1枚ごとに角や模様の特徴点を取り、2枚の特徴点が「同じ位置関係」でいくつ重なるかを数える（ORB 特徴量＋相似変換の当てはめ）
const SIDE = 260, MAX = 360, R = 11; // 調べる大きさ・特徴点の数・特徴を見る範囲
const CIRCLE = [[0, -3], [1, -3], [2, -2], [3, -1], [3, 0], [3, 1], [2, 2], [1, 3], [0, 3], [-1, 3], [-2, 2], [-3, 1], [-3, 0], [-3, -1], [-2, -2], [-1, -3]];
const PAT = (() => { let s = 20261230; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, g = () => Math.max(-10, Math.min(10, Math.round((r() + r() + r() - 1.5) * 10))); return Array.from({ length: 256 }, () => [g(), g(), g(), g()]); })();
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

export function features(img) {
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height, k = SIDE / Math.max(iw, ih);
  const out = { x: [], y: [], d: new Uint32Array(MAX * 8), n: 0, hist: new Float32Array(216) };
  const hc = canvas(64, 64), hg = hc.getContext('2d', { willReadFrequently: true }); hg.drawImage(img, 0, 0, 64, 64);
  const px = hg.getImageData(0, 0, 64, 64).data; for (let i = 0; i < px.length; i += 4) out.hist[Math.min(5, px[i] / 43 | 0) * 36 + Math.min(5, px[i + 1] / 43 | 0) * 6 + Math.min(5, px[i + 2] / 43 | 0)] += 1 / 4096;
  const pts = [], levels = [];
  for (let l = 0; l < 5; l++) {
    const s = k / 1.22 ** l, w = Math.round(iw * s), h = Math.round(ih * s); if (Math.min(w, h) < 50) break;
    const c = canvas(w, h), g = c.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, a = new Float32Array(w * h); for (let i = 0; i < a.length; i++) a[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
    const b = blur(a, w, h); levels.push({ b, w, h, up: 1.22 ** l });
    const off = CIRCLE.map(([x, y]) => y * w + x), sc = new Float32Array(w * h), M = R + 5;
    for (let y = M; y < h - M; y++) for (let x = M; x < w - M; x++) {
      const i = y * w + x, v = a[i], T = 9; let run = 0, best = 0, sign = 0, sum = 0;
      if (Math.abs(a[i + off[0]] - v) <= T && Math.abs(a[i + off[8]] - v) <= T) continue;
      for (let q = 0; q < 25; q++) { const e = a[i + off[q & 15]] - v, sg = e > T ? 1 : e < -T ? -1 : 0; if (sg && sg === sign) run++; else { sign = sg; run = sg ? 1 : 0; } if (run > best) best = run; if (q < 16 && sg) sum += Math.abs(e) - T; }
      if (best >= 9) sc[i] = sum;
    }
    for (let y = M; y < h - M; y++) for (let x = M; x < w - M; x++) { const i = y * w + x, v = sc[i]; if (!v) continue; let top = true; for (let q = -1; q <= 1 && top; q++) for (let e = -1; e <= 1; e++) if ((q || e) && (sc[i + q * w + e] > v || (sc[i + q * w + e] === v && (q < 0 || (!q && e < 0))))) { top = false; break; } if (top) pts.push({ l, x, y, v }); }
    c.width = c.height = 0;
  }
  // 画面の一部に固まらないよう、区画ごとに強い点から順に選ぶ
  const cells = new Map(); pts.sort((p, q) => q.v - p.v);
  for (const p of pts) { const u = levels[p.l].up, key = `${(p.x * u / 33) | 0},${(p.y * u / 33) | 0}`; (cells.get(key) || cells.set(key, []).get(key)).push(p); }
  const pick = []; for (let r = 0; pick.length < MAX; r++) { let any = false; for (const c of cells.values()) if (c[r]) { any = true; pick.push(c[r]); } if (!any) break; }
  for (const p of pick.slice(0, MAX)) {
    const { b, w, up } = levels[p.l], i = p.y * w + p.x; let mx = 0, my = 0;
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= R * R) { const v = b[i + y * w + x]; mx += x * v; my += y * v; }
    const an = Math.atan2(my, mx), c = Math.cos(an), s = Math.sin(an), n = out.n++;
    for (let q = 0; q < 256; q++) { const [x1, y1, x2, y2] = PAT[q]; if (b[i + Math.round(x1 * s + y1 * c) * w + Math.round(x1 * c - y1 * s)] < b[i + Math.round(x2 * s + y2 * c) * w + Math.round(x2 * c - y2 * s)]) out.d[n * 8 + (q >> 5)] |= 1 << (q & 31); }
    out.x.push(p.x * up); out.y.push(p.y * up);
  }
  return out;
}
function blur(a, w, h) { // 5×5 の平均を2回
  let src = a;
  for (let r = 0; r < 2; r++) {
    const t = new Float32Array(a.length), o = new Float32Array(a.length);
    for (let y = 0; y < h; y++) for (let x = 2; x < w - 2; x++) { const i = y * w + x; t[i] = (src[i - 2] + src[i - 1] + src[i] + src[i + 1] + src[i + 2]) / 5; }
    for (let y = 2; y < h - 2; y++) for (let x = 0; x < w; x++) { const i = y * w + x; o[i] = (t[i - 2 * w] + t[i - w] + t[i] + t[i + w] + t[i + 2 * w]) / 5; }
    src = o;
  }
  return src;
}
const pop = (v) => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };
export const histSim = (a, b) => { let s = 0; for (let i = 0; i < 216; i++) s += Math.sqrt(a.hist[i] * b.hist[i]); return s; };
// 位置関係まで合っている特徴点の数
export function inliers(A, B) {
  const m = [];
  for (let i = 0; i < A.n; i++) {
    let b1 = 999, b2 = 999, j1 = -1;
    for (let j = 0; j < B.n; j++) { let d = 0; for (let q = 0; q < 8 && d < b2; q++) d += pop(A.d[i * 8 + q] ^ B.d[j * 8 + q]); if (d < b1) { b2 = b1; b1 = d; j1 = j; } else if (d < b2) b2 = d; }
    if (b1 < 68 && b1 < 0.82 * b2) m.push([A.x[i], A.y[i], B.x[j1], B.y[j1]]);
  }
  if (m.length < 6) return 0;
  let best = 0, s = 7; const r = () => (s = (s * 16807) % 2147483647) % m.length;
  for (let t = 0; t < 260; t++) { // 2点から 拡大・回転・移動 を求め、同じ変換に従う点を数える
    const p = m[r()], q = m[r()], ax = q[0] - p[0], ay = q[1] - p[1], n = ax * ax + ay * ay; if (n < 400) continue;
    const bx = q[2] - p[2], by = q[3] - p[3], c = (ax * bx + ay * by) / n, e = (ax * by - ay * bx) / n, z = Math.hypot(c, e); if (z < 0.4 || z > 2.5) continue;
    const tx = p[2] - c * p[0] + e * p[1], ty = p[3] - e * p[0] - c * p[1]; let k = 0;
    for (const u of m) { const dx = c * u[0] - e * u[1] + tx - u[2], dy = e * u[0] + c * u[1] + ty - u[3]; if (dx * dx + dy * dy < 81) k++; }
    if (k > best) best = k;
  }
  return best;
}
const FAR = 3 * 3600e3, NEAR = 3 * 60e3;
export function samePair(A, B, gap) { // gap：撮影時刻の差（ms）。分からない時は null
  if (gap != null && gap > FAR) return false;
  const h = histSim(A, B); if (h < 0.55) return false;
  const n = inliers(A, B);
  return n >= 28 || (gap != null && gap <= NEAR && n >= 7 && h >= 0.95); // 続けて撮った時は、寄り・引きの違いも同じものとみなす
}
// photos に印を付ける：p.sim ＝ 同じまとまりの番号（似た写真が無ければ null）。戻り値は変わった写真
const cache = new Map();
export async function markSimilar(photos, load, onTick = () => {}) {
  const F = []; let t0 = performance.now();
  const breathe = async () => { if (performance.now() - t0 > 24) { await new Promise((r) => setTimeout(r)); t0 = performance.now(); } };
  for (const [i, p] of photos.entries()) { let f = cache.get(p.id); if (!f) { const img = await load(p); f = img ? features(img) : null; if (f) { cache.set(p.id, f); if (cache.size > 300) cache.delete(cache.keys().next().value); } } F.push(f); onTick(i + 1, photos.length); await breathe(); }
  const par = photos.map((_, i) => i), root = (i) => (par[i] === i ? i : (par[i] = root(par[i])));
  for (let i = 0; i < photos.length; i++) for (let j = i + 1; j < photos.length; j++) {
    if (!F[i] || !F[j] || root(i) === root(j)) continue;
    const a = photos[i].takenAt, b = photos[j].takenAt;
    if (samePair(F[i], F[j], a && b ? Math.abs(Date.parse(a) - Date.parse(b)) : null)) par[root(j)] = root(i);
    await breathe();
  }
  const size = {}; par.forEach((_, i) => { size[root(i)] = (size[root(i)] || 0) + 1; });
  return photos.filter((p, i) => { const s = size[root(i)] > 1 ? photos[root(i)].id : null, ch = p.sim !== s; p.sim = s; return ch; });
}
