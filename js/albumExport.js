// 思い出アルバム：書き出し（画像・PDF）・共有・バックアップ。すべて端末の中で作り、外へは送らない
import { openDB, get } from './db.js';
import { today, download } from './util.js';
import { PW, PH, COLORS, BORDER, BOTTOM, unitsOf } from './albumLayout.js';
import { drawPage, loadFonts } from './albumDraw.js';
import { listAlbums, photosOf, getFile, decode, loadThumb, friendly } from './albumStore.js';

const PAGE = 1500, PRINT = 1754, Q = 0.92; // 1ページの幅（画面用・印刷用）と JPEG の画質
const rest = () => new Promise((r) => setTimeout(r)); // 画面の操作と表示を止めない
const fileName = (t) => (t || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 60).trim() || '思い出アルバム';

// ---------- ページの絵 ----------
// 元の写真から読む。開けない時は表示用、それも無ければ一覧用
async function openPhoto(id, meta) {
  for (const kind of ['orig', 'view']) {
    try { const f = await getFile(id, kind); if (f) return await decode(f.buf, f.type); } catch (_) { /* 次の画像で試す */ }
  }
  return meta?.thumb ? loadThumb(meta) : null;
}
// ページに使う写真だけを1枚ずつ開き、必要な大きさに縮めてすぐ放す（元の写真を何枚も同時に開かない）
async function loadPhotos(pages, px, metas) {
  const items = new Map(), out = new Map(), k = px / PW;
  for (const it of pages.flatMap((p) => p.items)) if (it.type === 'photo') items.set(it.photoId, [...(items.get(it.photoId) || []), it]);
  for (const [id, its] of items) {
    const img = await openPhoto(id, metas.get(id)); if (!img) continue;
    const iw = img.naturalWidth, ih = img.naturalHeight;
    const z = Math.max(...its.map((i) => Math.max((i.w - BORDER * 2) / iw, (i.h - BORDER - BOTTOM) / ih) * (i.crop?.s || 1))) * k * 1.5; // 回転でぼけないよう少し大きめ
    if (z >= 1) { out.set(id, img); continue; }
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(iw * z)); c.height = Math.max(1, Math.round(ih * z));
    const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
    img.src = ''; out.set(id, c);
  }
  return out;
}
const release = (m) => { for (const i of m.values()) if (i instanceof HTMLCanvasElement) i.width = i.height = 0; else i.src = ''; };
// 1〜2ページを横に並べて1枚の画像にする
async function render(pages, px, type, metas, gutter) {
  const imgs = await loadPhotos(pages, px, metas), c = document.createElement('canvas');
  try {
    c.width = px * pages.length; c.height = Math.round(px * PH / PW);
    const g = c.getContext('2d'); if (!g) throw new Error('画像を作れませんでした。ほかのアプリを閉じてからもう一度お試しください');
    pages.forEach((p, i) => drawPage(g, p, px, (id) => imgs.get(id) || null, i * px, { gutter }));
    const blob = await new Promise((ok) => c.toBlob(ok, type, Q));
    if (!blob) throw new Error('画像を作れませんでした。ほかのアプリを閉じてからもう一度お試しください');
    return { blob, w: c.width, h: c.height };
  } finally { c.width = c.height = 0; release(imgs); } // iPhone はキャンバスのメモリをすぐ返さないため、空にしておく
}
const pagesOf = (album) => { if (!album?.pages?.length) throw new Error('書き出すページがありません'); return album.pages; };
const metaMap = (photos) => new Map((photos || []).map((p) => [p.id, p]));

// ---------- 画像 ----------
// pages は album.pages の番号。見開きの片方だけを選んだ時は、そのページだけの画像になる
export async function exportImages(album, photos, { format = 'jpeg', spread = true, pages = null } = {}, onTick = () => {}) {
  const list = pagesOf(album).filter((_, i) => !pages || pages.includes(i)), units = spread ? unitsOf(list) : list.map((p) => [p]);
  if (!units.length) throw new Error('書き出すページがありません');
  const png = format === 'png', type = png ? 'image/png' : 'image/jpeg', name = fileName(album.title), metas = metaMap(photos), out = [], label = '画像を作っています';
  onTick({ done: 0, total: units.length, label }); await loadFonts();
  for (const u of units) {
    const { blob } = await render(u, PAGE, type, metas, u.length > 1);
    out.push(new File([blob], `${name}-${String(out.length + 1).padStart(2, '0')}.${png ? 'png' : 'jpg'}`, { type }));
    onTick({ done: out.length, total: units.length, label }); await rest();
  }
  return out;
}

// ---------- PDF ----------
const MM = 72 / 25.4, W = 148.5 * MM, H = 198 * MM; // 1ページ 148.5×198mm（3:4）
const hex16 = (s) => { let o = '<FEFF'; for (let i = 0; i < s.length; i++) o += s.charCodeAt(i).toString(16).padStart(4, '0'); return `${o.toUpperCase()}>`; };
const BLANK = { kind: 'blank', bg: { color: COLORS.cream, texture: 'paper' }, items: [] };
// 右とじ側をそろえる：表紙が1ページ目（右）、left は偶数、right は奇数ページに置く。合わない所は白紙をはさむ
function printOrder(pages) {
  const out = [];
  for (const p of pages) { if ((p.kind === 'left' && out.length % 2 === 0) || (p.kind === 'right' && out.length % 2 === 1)) out.push(BLANK); out.push(p); }
  return out;
}
export async function exportPdf(album, photos, { layout = 'spread' } = {}, onTick = () => {}) {
  const print = layout === 'print', list = pagesOf(album), units = print ? printOrder(list).map((p) => [p]) : unitsOf(list);
  const title = album.title || '思い出アルバム', metas = metaMap(photos), label = 'PDFを作っています', enc = new TextEncoder();
  const parts = [], at = []; let size = 0, blank = 0;
  const add = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); size += b.size ?? b.length; };
  const obj = (n, ...body) => { at[n] = size; add(`${n} 0 obj\n`); body.forEach(add); add('\nendobj\n'); };
  onTick({ done: 0, total: units.length, label }); await loadFonts();
  add('%PDF-1.7\n'); add(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A]));
  // 1=目次 2=ページ一覧 3=題名など。4番以降に、画像・描き方・ページを順に置く
  let n = 4; const kids = [];
  for (const u of units) {
    let im = u[0] === BLANK ? blank : 0;
    if (!im) {
      const { blob, w, h } = await render(u, print ? PRINT : PAGE, 'image/jpeg', metas, !print && u.length > 1);
      im = n++; if (u[0] === BLANK) blank = im;
      obj(im, `<< /Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${blob.size} >>\nstream\n`, blob, '\nendstream');
    }
    const pw = (W * u.length).toFixed(3), ph = H.toFixed(3), draw = `q ${pw} 0 0 ${ph} 0 0 cm /Im0 Do Q`, ct = n++, pg = n++;
    obj(ct, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    obj(pg, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pw} ${ph}] /Resources << /XObject << /Im0 ${im} 0 R >> >> /Contents ${ct} 0 R >>`);
    kids.push(`${pg} 0 R`); onTick({ done: kids.length, total: units.length, label }); await rest();
  }
  obj(1, `<< /Type /Catalog /Pages 2 0 R /Lang (ja-JP) /PageMode /UseNone /PageLayout /${print ? 'TwoPageRight' : 'SinglePage'} /ViewerPreferences << /DisplayDocTitle true${print ? ' /PrintScaling /None /Duplex /DuplexFlipLongEdge' : ''} >> >>`);
  obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.join(' ')}] >>`);
  obj(3, `<< /Title ${hex16(title)} /Creator ${hex16('自己投資 思い出アルバム')} /CreationDate (D:${new Date().toISOString().slice(0, 19).replace(/\D/g, '')}Z) >>`);
  const xref = size;
  add(`xref\n0 ${n}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${n} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new File(parts, `${fileName(album.title)}${print ? '-印刷用' : ''}.pdf`, { type: 'application/pdf' });
}

// ---------- 共有 ----------
// 書き出しに時間がかかると iPhone は共有を止める（NotAllowedError）。その時は投げるので、画面側でもう一度ボタンを押してもらう
export async function shareFiles(files, title = '') {
  if (navigator.canShare?.({ files })) {
    try { await navigator.share(title ? { files, title } : { files }); return 'shared'; } catch (e) { if (e?.name === 'AbortError') return 'cancelled'; throw e; }
  }
  for (const [i, f] of files.entries()) { if (i) await new Promise((r) => setTimeout(r, 300)); download(f.name, f); }
  return 'downloaded';
}

// ---------- バックアップ ----------
// 形：'JTALBUM1' ＋ 見出しの長さ（uint32 LE）＋ 見出し（JSON）＋ 画像を続けて並べたもの。offset は画像部分の先頭から
const MAGIC = 'JTALBUM1', APP = 'jiko-toushi-album', VERSION = 1, HEAD = MAGIC.length + 4;
export async function exportBackup(albumIds = null, { originals = true } = {}, onTick = () => {}) {
  const albums = (await listAlbums()).filter((a) => !albumIds || albumIds.includes(a.id));
  if (!albums.length) throw new Error('バックアップするアルバムがありません');
  const lists = []; let total = 0; for (const a of albums) { const l = (await photosOf(a.id)).map((p) => p.id); lists.push(l); total += l.length; }
  const label = 'バックアップを作っています', photos = [], files = [], blobs = []; let offset = 0, done = 0;
  const add = (id, albumId, type, name, buf) => { files.push({ id, albumId, type, name, offset, length: buf.byteLength }); blobs.push(new Blob([buf])); offset += buf.byteLength; };
  onTick({ done, total, label });
  for (const ids of lists) for (const id of ids) { // 1枚ずつ読んで Blob にし、メモリにためない
    const p = await get('albumPhotos', id);
    if (p) {
      const { thumb, ...meta } = p; photos.push(originals ? meta : { ...meta, bytes: 0 }); // bytes は元の写真の容量
      if (thumb) add(`${id}:thumb`, p.albumId, 'image/jpeg', p.name, thumb);
      for (const kind of originals ? ['view', 'orig'] : ['view']) { const f = await getFile(id, kind); if (f) add(f.id, f.albumId, f.type || '', p.name, f.buf); }
    }
    onTick({ done: ++done, total, label }); await rest();
  }
  const head = new TextEncoder().encode(JSON.stringify({ app: APP, version: VERSION, exportedAt: new Date().toISOString(), originals: !!originals, albums, photos, files }));
  const len = new DataView(new ArrayBuffer(4)); len.setUint32(0, head.length, true);
  return new File([MAGIC, len.buffer, head, ...blobs], `omoide-album-backup-${today()}.jtalbum`, { type: 'application/octet-stream' });
}

async function readHead(file) {
  const bad = (m) => new Error(m), cut = 'バックアップファイルが途中で切れているか、壊れています。もう一度ファイルを選び直してください';
  const top = await file.slice(0, HEAD).arrayBuffer();
  if (new TextDecoder().decode(top.slice(0, MAGIC.length)) !== MAGIC) throw bad('思い出アルバムのバックアップファイルではありません');
  if (top.byteLength < HEAD) throw bad(cut);
  const start = HEAD + new DataView(top).getUint32(MAGIC.length, true);
  if (start > file.size) throw bad(cut);
  let d; try { d = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await file.slice(HEAD, start).arrayBuffer())); } catch (_) { throw bad(cut); }
  if (d?.app !== APP) throw bad('思い出アルバムのバックアップファイルではありません');
  if (!(d.version <= VERSION)) throw bad('新しい版のアプリで作られたバックアップです。アプリを更新してから読み込んでください');
  const str = (v) => typeof v === 'string' && v, int = (v) => Number.isSafeInteger(v) && v >= 0;
  const ok = Array.isArray(d.albums) && Array.isArray(d.photos) && Array.isArray(d.files)
    && d.albums.every((a) => str(a?.id) && str(a.updatedAt) && Array.isArray(a.pages)) && d.photos.every((p) => str(p?.id) && str(p.albumId))
    && d.files.every((f) => str(f?.id) && int(f.offset) && int(f.length) && start + f.offset + f.length <= file.size);
  if (!ok) throw bad(cut);
  return { d, start };
}
export async function readBackup(file) {
  const { d } = await readHead(file);
  return {
    albums: d.albums.map((a) => ({ id: a.id, title: a.title || '', dateFrom: a.dateFrom || null, dateTo: a.dateTo || null, photos: d.photos.filter((p) => p.albumId === a.id).length })),
    photos: d.photos.length, bytes: file.size, exportedAt: d.exportedAt || null, originals: !!d.originals,
  };
}

async function putAll(rows) { // [[保存先, 記録]…] をまとめて保存（途中までの保存は残らない）
  const t = (await openDB()).transaction([...new Set(rows.map((r) => r[0]))], 'readwrite');
  await new Promise((ok, ng) => { t.oncomplete = ok; t.onabort = () => ng(t.error || new Error('保存できませんでした')); try { for (const [s, r] of rows) t.objectStore(s).put(r); } catch (e) { t.abort(); ng(e); } });
}
async function fileKeys(id) { // 保存済みの画像（中身は読まない）
  const r = (await openDB()).transaction('albumFiles').objectStore('albumFiles').getAllKeys(IDBKeyRange.bound(`${id}:`, `${id};`));
  return new Promise((ok, ng) => { r.onsuccess = () => ok(new Set(r.result)); r.onerror = () => ng(r.error); });
}
// 足りないものだけを足す。端末にあるアルバムの方が新しい（同じ）時は上書きせず、写真も消さない
// 戻り値：albums＝戻したアルバム、photos＝足した（画像を補った）写真、skipped＝端末にそろっていた写真、albumsSkipped＝上書きしなかったアルバム
export async function importBackup(file, onTick = () => {}) {
  const { d, start } = await readHead(file), files = new Map(d.files.map((f) => [f.id, f])), total = d.photos.length, label = '復元しています';
  const read = (f) => file.slice(start + f.offset, start + f.offset + f.length).arrayBuffer(), n = { albums: 0, photos: 0, skipped: 0, albumsSkipped: 0 };
  let done = 0; onTick({ done, total, label });
  try {
    // アルバムを先に戻す（途中で容量が足りなくなっても、一覧から見えて消せるように）
    for (const a of d.albums) {
      const mine = await get('albums', a.id);
      if (mine && (mine.updatedAt || '') >= a.updatedAt) n.albumsSkipped++; else { await putAll([['albums', a]]); n.albums++; }
    }
    for (const p of d.photos) {
      const mine = await get('albumPhotos', p.id), have = await fileKeys(p.id), rows = [];
      for (const kind of ['view', 'orig']) {
        const f = files.get(`${p.id}:${kind}`);
        if (f && !have.has(f.id)) rows.push(['albumFiles', { id: f.id, albumId: p.albumId, type: f.type, ...(kind === 'orig' ? { name: f.name } : {}), buf: await read(f) }]);
      }
      const orig = rows.find((r) => r[1].id === `${p.id}:orig`);
      if (!mine) { const t = files.get(`${p.id}:thumb`); rows.push(['albumPhotos', { ...p, thumb: t ? await read(t) : new ArrayBuffer(0) }]); }
      else if (orig && !mine.bytes) rows.push(['albumPhotos', { ...mine, bytes: orig[1].buf.byteLength }]);
      if (rows.length) { await putAll(rows); n.photos++; } else n.skipped++;
      onTick({ done: ++done, total, label }); await rest();
    }
  } catch (e) {
    throw new Error(e?.name === 'QuotaExceededError' ? `${friendly(e)}。ここまでに復元した${n.photos}枚は残っています。容量を空けてから同じファイルを選ぶと、続きから復元できます` : friendly(e), { cause: e });
  }
  return n;
}
