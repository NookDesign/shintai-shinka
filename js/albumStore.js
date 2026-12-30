// 思い出アルバム：保存・写真の読み込み・分析。すべて端末の中で行い、写真は外へ送らない
import { openDB, uid } from './db.js';

const VIEW = 1600, THUMB = 420; // 表示用・一覧用の長辺
const STORES = ['albums', 'albumPhotos', 'albumFiles'];
const wait = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
async function run(mode, fn, stores = STORES) {
  const t = (await openDB()).transaction(stores, mode);
  const done = new Promise((ok, ng) => { t.oncomplete = ok; t.onabort = () => ng(t.error || new Error('保存できませんでした')); t.onerror = () => {}; });
  let r; try { r = await fn((s) => t.objectStore(s)); } catch (e) { try { t.abort(); } catch (_) { /* 既に終わっている */ } done.catch(() => {}); throw e; }
  await done; return r;
}
export const friendly = (e) => (e?.name === 'QuotaExceededError' ? 'この端末の保存容量が足りません。不要なアルバムや端末のデータを減らしてください' : e?.message || '保存できませんでした');

// ---------- アルバム ----------
export const listAlbums = async () => (await run('readonly', (s) => wait(s('albums').getAll()), ['albums'])).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
export const getAlbum = (id) => run('readonly', (s) => wait(s('albums').get(id)), ['albums']);
export async function saveAlbum(a) { a.updatedAt = new Date().toISOString(); await run('readwrite', (s) => { s('albums').put(a); }, ['albums']); return a; }
export const newAlbum = () => saveAlbum({ id: uid(), createdAt: new Date().toISOString(), title: '', dateFrom: null, dateTo: null, dateSource: null, place: '', coverPhotoId: null, coverStyle: 'kraft', seed: 1, status: 'draft', pages: [] });
const keysOf = (st, id) => wait(st.index('albumId').getAllKeys(id));
export const deleteAlbum = (id) => run('readwrite', async (s) => {
  for (const n of ['albumPhotos', 'albumFiles']) for (const k of await keysOf(s(n), id)) s(n).delete(k);
  s('albums').delete(id);
});

// ---------- 写真 ----------
export const photosOf = (albumId) => run('readonly', (s) => wait(s('albumPhotos').index('albumId').getAll(albumId)), ['albumPhotos']);
export const savePhoto = (p) => run('readwrite', (s) => { s('albumPhotos').put(p); }, ['albumPhotos']);
export async function removePhoto(id) { // アプリの中の写しだけを消す。iPhoneの写真アプリの写真には触れない
  await run('readwrite', (s) => { s('albumPhotos').delete(id); s('albumFiles').delete(`${id}:orig`); s('albumFiles').delete(`${id}:view`); });
  dropImage(id);
}
export const getFile = (photoId, kind = 'orig') => run('readonly', (s) => wait(s('albumFiles').get(`${photoId}:${kind}`)), ['albumFiles']);
const urls = new Map();
export function thumbUrl(p) { if (!urls.has(p.id)) urls.set(p.id, URL.createObjectURL(new Blob([p.thumb], { type: 'image/jpeg' }))); return urls.get(p.id); }

export async function decode(buf, type) {
  const url = URL.createObjectURL(new Blob([buf], { type: type || 'image/jpeg' }));
  try { const i = new Image(); i.src = url; await i.decode(); return i; } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
// 表示用の画像。使った順に最大14枚だけ持っておく（メモリを使いすぎない）
const cache = new Map();
export const cached = (id) => cache.get(id)?.img || null;
export function dropImage(id) { cache.delete(id); if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); } }
export async function loadImage(id) {
  let c = cache.get(id);
  if (!c) {
    c = {}; c.p = getFile(id, 'view').then((f) => (f ? decode(f.buf, f.type) : null)).then((img) => { c.img = img; return img; }).catch(() => { cache.delete(id); return null; });
  }
  cache.delete(id); cache.set(id, c);
  while (cache.size > 14) cache.delete(cache.keys().next().value);
  return c.p;
}
export async function loadThumb(p) { try { return await decode(p.thumb, 'image/jpeg'); } catch (_) { return null; } }

// ---------- 撮影日時（写真の中の記録だけを使う） ----------
// 見つからない時は null。ファイルの更新日時は撮影日と違うことがあるので使わない
export function readTakenAt(buf) {
  try {
    const v = new DataView(buf), n = v.byteLength, u8 = new Uint8Array(buf);
    const at = (i, s) => { for (let j = 0; j < s.length; j++) if (u8[i + j] !== s.charCodeAt(j)) return false; return true; };
    if (n > 4 && v.getUint16(0) === 0xFFD8) {
      for (let p = 2; p + 4 < n && u8[p] === 0xFF && u8[p + 1] !== 0xDA;) { if (u8[p + 1] === 0xE1 && at(p + 4, 'Exif\0\0')) { const d = tiff(v, p + 10); if (d) return d; } p += 2 + v.getUint16(p + 2); }
      return null;
    }
    // HEIC・PNG など：中にある Exif のかたまりを探す
    for (let i = 0; i + 12 < n; i++) {
      if (u8[i] === 0x45 && at(i, 'Exif\0\0')) { const d = tiff(v, i + 6); if (d) return d; }
      if (u8[i] === 0x65 && at(i, 'eXIf')) { const d = tiff(v, i + 4); if (d) return d; }
    }
  } catch (_) { /* 壊れた情報は無いものとして扱う */ }
  return null;
}
function tiff(v, o) {
  if (o + 8 > v.byteLength) return null;
  const bo = v.getUint16(o), le = bo === 0x4949; if (!le && bo !== 0x4D4D) return null;
  const u16 = (p) => v.getUint16(o + p, le), u32 = (p) => v.getUint32(o + p, le);
  if (u16(2) !== 42) return null;
  const find = (ifd, tag) => { const c = u16(ifd); for (let i = 0; i < c; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return e; } return 0; };
  const text = (e) => { if (!e) return null; const len = u32(e + 4), p = len > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < Math.min(len, 32); i++) s += String.fromCharCode(v.getUint8(o + p + i)); const m = /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/.exec(s); return m && m[1] > '1900' && m[2] > '00' && m[2] < '13' && m[3] > '00' && m[3] < '32' ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}` : null; };
  const i0 = u32(4), ex = find(i0, 0x8769); if (!ex) return null; // 0x9003 撮影日時、0x9004 デジタル化した日時
  const sub = u32(ex + 8); return text(find(sub, 0x9003)) || text(find(sub, 0x9004));
}

// ---------- 分析 ----------
function analyze(img) {
  const read = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h); return g.getImageData(0, 0, w, h).data; };
  const gray = (d) => { const o = new Float32Array(d.length / 4); for (let i = 0; i < o.length; i++) o[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114; return o; };
  const N = 160, d = read(N, N), g = gray(d), n = g.length, rgb = [0, 0, 0];
  let sum = 0, sq = 0; for (let i = 0; i < n; i++) { sum += g[i]; sq += g[i] * g[i]; for (let c = 0; c < 3; c++) rgb[c] += d[i * 4 + c]; }
  const mean = sum / n; let lap = 0;
  for (let y = 1; y < N - 1; y++) for (let x = 1; x < N - 1; x++) { const i = y * N + x; lap += Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - N] - g[i + N]); }
  const s = gray(read(9, 8)); let hash = '';
  for (let y = 0; y < 8; y++) for (let q = 0; q < 2; q++) { let b = 0; for (let x = 0; x < 4; x++) { const i = y * 9 + q * 4 + x; b = b * 2 + (s[i] > s[i + 1] ? 1 : 0); } hash += b.toString(16); }
  return { bright: Math.round(mean), contrast: Math.round(Math.sqrt(Math.max(0, sq / n - mean * mean))), sharp: Math.round((lap / n) * 10) / 10, rgb: rgb.map((x) => Math.round(x / n)), hash };
}
async function shrink(img, side, q) {
  const w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, side / Math.max(w, h)), c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
  const b = await new Promise((ok, ng) => c.toBlob((x) => (x ? ok(x) : ng(new Error('画像を変換できません'))), 'image/jpeg', q));
  const buf = await b.arrayBuffer(); c.width = c.height = 0; // iPhone はキャンバスのメモリをすぐ返さないため、空にしておく
  return buf;
}
// ---------- まとめて読み込む ----------
// 1枚ずつ保存するので、途中で閉じても読み込み済みの分は残る。job は画面を移っても続く
let job = null;
export const currentJob = () => job;
export function addPhotos(albumId, files, onTick = () => {}) {
  if (job) return Promise.reject(new Error('ほかの写真を読み込み中です'));
  job = { albumId, done: 0, total: files.length, failed: [], error: null, onTick };
  const J = job;
  return (async () => {
    let order = (await photosOf(albumId)).reduce((m, p) => Math.max(m, p.order + 1), 0);
    for (const f of files) {
      let img = null;
      try {
        const buf = await f.arrayBuffer();
        try { img = await decode(buf, f.type); } catch (_) { throw Object.assign(new Error('この形式は開けません'), { skip: true }); }
        const [view, thumb] = [await shrink(img, VIEW, 0.86), await shrink(img, THUMB, 0.8)], id = uid();
        const p = { id, albumId, order: order++, name: f.name || '', type: f.type || '', bytes: buf.byteLength, viewBytes: view.byteLength + thumb.byteLength, takenAt: readTakenAt(buf), w: img.naturalWidth, h: img.naturalHeight, ...analyze(img), thumb, addedAt: new Date().toISOString() };
        await run('readwrite', (s) => { s('albumPhotos').put(p); s('albumFiles').put({ id: `${id}:orig`, albumId, type: f.type, name: f.name, buf }); s('albumFiles').put({ id: `${id}:view`, albumId, type: 'image/jpeg', buf: view }); });
      } catch (e) {
        if (!e.skip) { J.error = friendly(e); break; } // 容量不足など：ここまでの分は残して止める
        J.failed.push(f.name || '名前なし');
      }
      if (img) img.src = '';
      J.done++; J.onTick(J);
      await new Promise((r) => setTimeout(r)); // 画面の操作と表示を止めない
    }
    return J;
  })().finally(() => { job = null; });
}

// ---------- 容量 ----------
export async function usage() {
  const photos = await run('readonly', (s) => wait(s('albumPhotos').getAll()), ['albumPhotos']);
  const by = {}; let bytes = 0;
  for (const p of photos) { const b = p.bytes + p.viewBytes, a = (by[p.albumId] ||= { bytes: 0, count: 0 }); a.bytes += b; a.count++; bytes += b; }
  let est = null; try { est = await navigator.storage.estimate(); } catch (_) { /* 対応していない */ }
  return { bytes, by, used: est?.usage ?? null, quota: est?.quota ?? null };
}
export const fmtBytes = (b) => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(1)}GB` : b >= 1e6 ? `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)}MB` : `${Math.max(1, Math.round(b / 1e3))}KB`);
