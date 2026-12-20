// 自己投資 — 本のファイル（TXT・EPUB・DOCX・PDF）から書名・著者・表紙・章ごとの本文を取り出す。
// すべて端末内で処理し、ファイルを外部に送らない。EPUB・DOCX は ZIP をブラウザ標準の展開機能（DecompressionStream）で読む。
// PDF だけは PDF.js（vendor/pdfjs、Apache-2.0）を、PDF を取り込むときにだけ読み込む。
// 戻り値: { format, title, author, cover (dataURL|null), chapters: [{ title, text }] }

export const FORMATS = { txt: 'テキスト', epub: 'EPUB', docx: 'Word', pdf: 'PDF' };
export const ACCEPT = '.txt,.epub,.docx,.pdf,text/plain,application/epub+zip,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export function formatOf(file) {
  const n = (file.name || '').toLowerCase();
  if (n.endsWith('.txt')) return 'txt';
  if (n.endsWith('.epub')) return 'epub';
  if (n.endsWith('.docx')) return 'docx';
  if (n.endsWith('.pdf')) return 'pdf';
  if (file.type === 'application/pdf') return 'pdf';
  if (file.type === 'application/epub+zip') return 'epub';
  if (file.type.startsWith('text/')) return 'txt';
  return null;
}

export async function sha256(buf) {
  const d = await crypto.subtle.digest('SHA-256', buf);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const baseName = (name) => (name || '').replace(/\.[^.]+$/, '').trim() || '無題';

// 本文の整形：空白をまとめ、連続する空行を1つにする
export function tidy(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t\u3000]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function parseBook(file) {
  const format = formatOf(file);
  if (!format) throw new Error('対応していない形式です（TXT・EPUB・Word・PDF に対応）');
  const buf = await file.arrayBuffer();
  let r;
  if (format === 'txt') r = parseTxt(buf, file.name);
  else if (format === 'epub') r = await parseEpub(buf, file.name);
  else if (format === 'docx') r = await parseDocx(buf, file.name);
  else r = await parsePdf(buf, file.name);
  r.chapters = r.chapters.map((c) => ({ title: (c.title || '').trim() || '本文', text: tidy(c.text) })).filter((c) => c.text);
  if (!r.chapters.length) throw new Error(format === 'pdf' ? '文字を取り出せませんでした（画像だけのPDFは読み上げできません）' : '本文が見つかりませんでした');
  return { format, ...r };
}

// ── TXT ──
export function decodeText(buf) {
  const u8 = new Uint8Array(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(u8).replace(/^\uFEFF/, ''); } catch (_) {}
  for (const enc of ['shift_jis', 'euc-jp', 'utf-16le']) {
    try { return new TextDecoder(enc, { fatal: true }).decode(u8); } catch (_) {}
  }
  return new TextDecoder('utf-8').decode(u8);
}
// 青空文庫の記法（ルビ《》・注記［＃…］・ルビ開始｜）を外す
export function stripAozora(t) {
  return t.replace(/《[^》\n]*》/g, '').replace(/［＃[^］\n]*］/g, '').replace(/｜/g, '');
}
function parseTxt(buf, name) {
  let text = decodeText(buf);
  let title = baseName(name), author = '';
  // 青空文庫形式：1行目=書名、2行目=著者、記号の説明ブロックと末尾の底本情報を除く
  const isAozora = /《[^》]+》|［＃/.test(text) || /-{20,}\n【テキスト中に現れる記号について】/.test(text);
  if (isAozora) {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    if (lines[0] && lines[0].length < 60) title = lines[0].trim();
    if (lines[1] && lines[1].length < 40 && !/^-+$/.test(lines[1].trim())) author = lines[1].trim();
    text = text.replace(/\r\n?/g, '\n');
    text = text.replace(/^[\s\S]*?-{20,}\n【テキスト中に現れる記号について】[\s\S]*?-{20,}\n/, '');
    text = text.replace(/\n底本：[\s\S]*$/, '');
    text = stripAozora(text);
    if (!/-{20,}/.test(lines.slice(0, 40).join('\n'))) text = lines.slice(2).join('\n');
  }
  return { title, author, cover: null, chapters: splitTextChapters(text) };
}
// 「第一章」「第1話」「序章」などの見出し行で章に分ける。見出しが無ければ約8,000字ごとに区切る
export function splitTextChapters(text) {
  const lines = tidy(text).split('\n');
  const head = /^\s*(第[0-9０-９一二三四五六七八九十百千]+[章話部編節回]|序章|終章|序文|はじめに|おわりに|あとがき|まえがき|プロローグ|エピローグ|Chapter\s*\d+)/i;
  const chapters = []; let cur = { title: '', lines: [] };
  for (const ln of lines) {
    if (head.test(ln) && ln.trim().length <= 40) {
      if (cur.lines.join('').trim()) chapters.push(cur);
      cur = { title: ln.trim(), lines: [] };
    } else cur.lines.push(ln);
  }
  if (cur.lines.join('').trim()) chapters.push(cur);
  const out = chapters.map((c) => ({ title: c.title, text: c.lines.join('\n') }));
  if (out.length > 1) return out.map((c, i) => ({ ...c, title: c.title || (i === 0 ? '冒頭' : `第${i}部`) }));
  return chunkText(out[0] ? out[0].text : '', 8000);
}
function chunkText(text, size) {
  const paras = text.split('\n'); const out = []; let buf = [];
  let len = 0;
  for (const p of paras) {
    buf.push(p); len += p.length;
    if (len >= size) { out.push(buf.join('\n')); buf = []; len = 0; }
  }
  if (buf.join('').trim()) out.push(buf.join('\n'));
  if (out.length <= 1) return [{ title: '本文', text: out[0] || text }];
  return out.map((t, i) => ({ title: `パート${i + 1}`, text: t }));
}

// ── ZIP（EPUB・DOCX 共通）──
async function inflateRaw(u8) {
  const ds = new DecompressionStream('deflate-raw');
  const stream = new Blob([u8]).stream().pipeThrough(ds);
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
export async function readZip(buf) {
  const u8 = new Uint8Array(buf); const dv = new DataView(buf);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
  if (eocd < 0) throw new Error('ファイルが壊れているか、ZIP形式ではありません');
  const count = dv.getUint16(eocd + 10, true); let p = dv.getUint32(eocd + 16, true);
  const entries = new Map(); const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const local = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    entries.set(name, { method, csize, local });
    p += 46 + nlen + elen + clen;
  }
  const get = async (name) => {
    const e = entries.get(name) || entries.get(decodeURIComponent(name));
    if (!e) return null;
    const lnl = dv.getUint16(e.local + 26, true), lel = dv.getUint16(e.local + 28, true);
    const start = e.local + 30 + lnl + lel; const data = u8.subarray(start, start + e.csize);
    if (e.method === 0) return data.slice();
    if (e.method === 8) return inflateRaw(data);
    throw new Error('対応していない圧縮方式です');
  };
  return { names: [...entries.keys()], get, text: async (name) => { const b = await get(name); return b ? new TextDecoder().decode(b) : null; } };
}
const xml = (s, type = 'application/xml') => new DOMParser().parseFromString(s, type);
const resolvePath = (base, rel) => {
  const parts = (base.includes('/') ? base.slice(0, base.lastIndexOf('/') + 1) : '').concat(rel.split('#')[0]).split('/');
  const out = [];
  for (const s of parts) { if (s === '..') out.pop(); else if (s && s !== '.') out.push(s); }
  return out.join('/');
};
const byLocal = (root, name) => [...root.getElementsByTagName('*')].filter((e) => e.localName === name);

// HTML/XHTML の本文を、段落ごとの改行つきテキストにする（ルビの読みは除く）
export function htmlToText(doc) {
  const body = doc.body || doc.documentElement;
  body.querySelectorAll('rt, rp, script, style, nav[epub\\:type="toc"]').forEach((e) => e.remove());
  const blocks = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'LI', 'BR', 'TR', 'BLOCKQUOTE', 'SECTION', 'ARTICLE', 'DT', 'DD', 'PRE']);
  let out = '';
  const walk = (n) => {
    if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); return; }
    if (n.nodeType !== 1) return;
    const tag = n.tagName.toUpperCase();
    if (tag === 'BR') { out += '\n'; return; }
    const blk = blocks.has(tag);
    if (blk) out += '\n';
    n.childNodes.forEach(walk);
    if (blk) out += '\n';
  };
  walk(body);
  return out.split('\n').map((l) => l.trim()).join('\n');
}
async function imageDataUrl(bytes, mime, max = 360) {
  try {
    const blob = new Blob([bytes], { type: mime || 'image/jpeg' });
    const bmp = await createImageBitmap(blob);
    const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas'); cv.width = Math.round(bmp.width * s); cv.height = Math.round(bmp.height * s);
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.8);
  } catch (_) { return null; }
}

// ── EPUB ──
async function parseEpub(buf, name) {
  const zip = await readZip(buf);
  if (zip.names.some((n) => /META-INF\/(encryption|rights)\.xml$/.test(n))) {
    const enc = await zip.text('META-INF/encryption.xml');
    if (!enc || /EncryptedData/.test(enc) && !/obfuscation/i.test(enc)) throw new Error('コピー防止（DRM）が付いた本は取り込めません');
  }
  const container = await zip.text('META-INF/container.xml');
  if (!container) throw new Error('EPUBの構成情報が見つかりません');
  const opfPath = byLocal(xml(container), 'rootfile')[0]?.getAttribute('full-path');
  const opf = xml(await zip.text(opfPath));
  const meta = (n) => byLocal(opf, n)[0]?.textContent.trim() || '';
  const title = meta('title') || baseName(name);
  const author = byLocal(opf, 'creator').map((e) => e.textContent.trim()).filter(Boolean).join('、');
  const manifest = new Map(byLocal(opf, 'item').map((e) => [e.getAttribute('id'), { href: resolvePath(opfPath, e.getAttribute('href')), type: e.getAttribute('media-type'), props: e.getAttribute('properties') || '' }]));
  // 表紙
  let cover = null;
  const coverId = byLocal(opf, 'meta').find((m) => m.getAttribute('name') === 'cover')?.getAttribute('content');
  const coverItem = [...manifest.values()].find((m) => m.props.includes('cover-image')) || (coverId && manifest.get(coverId));
  if (coverItem && /^image\//.test(coverItem.type)) { const b = await zip.get(coverItem.href); if (b) cover = await imageDataUrl(b, coverItem.type); }
  // 目次（EPUB3 nav → EPUB2 ncx）から章名を引く
  const tocTitles = new Map();
  const navItem = [...manifest.values()].find((m) => m.props.includes('nav'));
  if (navItem) {
    const nd = xml(await zip.text(navItem.href) || '', 'application/xhtml+xml');
    byLocal(nd, 'a').forEach((a) => { const href = a.getAttribute('href'); if (href) { const p = resolvePath(navItem.href, href); if (!tocTitles.has(p)) tocTitles.set(p, a.textContent.trim()); } });
  }
  const ncxId = byLocal(opf, 'spine')[0]?.getAttribute('toc');
  if (!tocTitles.size && ncxId && manifest.get(ncxId)) {
    const ncxHref = manifest.get(ncxId).href; const nd = xml(await zip.text(ncxHref) || '');
    byLocal(nd, 'navPoint').forEach((np) => {
      const src = byLocal(np, 'content')[0]?.getAttribute('src'); const lbl = byLocal(np, 'text')[0]?.textContent.trim();
      if (src && lbl) { const p = resolvePath(ncxHref, src); if (!tocTitles.has(p)) tocTitles.set(p, lbl); }
    });
  }
  const chapters = [];
  for (const ref of byLocal(opf, 'itemref')) {
    if (ref.getAttribute('linear') === 'no') continue;
    const it = manifest.get(ref.getAttribute('idref'));
    if (!it || !/html/.test(it.type || '')) continue;
    const src = await zip.text(it.href); if (!src) continue;
    let doc = xml(src, 'application/xhtml+xml');
    if (doc.getElementsByTagName('parsererror').length) doc = xml(src, 'text/html');
    const firstHead = doc.querySelector('h1, h2, h3')?.textContent.trim();
    const text = htmlToText(doc);
    if (!text.replace(/\s/g, '')) continue;
    // 目次に載っていない短いページ（扉・奥付など）は直前の章にまとめる
    const t = tocTitles.get(it.href) || '';
    if (!t && chapters.length && text.length < 400) { chapters[chapters.length - 1].text += '\n' + text; continue; }
    chapters.push({ title: t || firstHead || `第${chapters.length + 1}部`, text });
  }
  return { title, author, cover, chapters };
}

// ── DOCX ──
async function parseDocx(buf, name) {
  const zip = await readZip(buf);
  const docXml = await zip.text('word/document.xml');
  if (!docXml) throw new Error('Wordの本文が見つかりません');
  const doc = xml(docXml);
  let title = '', author = '';
  const core = await zip.text('docProps/core.xml');
  if (core) { const c = xml(core); title = byLocal(c, 'title')[0]?.textContent.trim() || ''; author = byLocal(c, 'creator')[0]?.textContent.trim() || ''; }
  const chapters = []; let cur = { title: '', text: '' };
  for (const p of byLocal(doc, 'p')) {
    const style = byLocal(p, 'pStyle')[0]?.getAttribute('w:val') || byLocal(p, 'pStyle')[0]?.getAttributeNS('http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'val') || '';
    let t = '';
    p.querySelectorAll('*').forEach((e) => { if (e.localName === 't') t += e.textContent; else if (e.localName === 'tab') t += ' '; else if (e.localName === 'br') t += '\n'; });
    if (/^(Title|表題)$/i.test(style)) { if (!title) title = t.trim(); continue; }
    const lvl = /^(Heading|見出し)\s*([12])$/i.test(style) || /^[12]$/.test(style);
    if (lvl && t.trim()) {
      if (cur.text.trim()) chapters.push(cur);
      cur = { title: t.trim(), text: '' };
    } else cur.text += t + '\n';
  }
  if (cur.text.trim()) chapters.push(cur);
  const out = chapters.length > 1 ? chapters : splitTextChapters(chapters.map((c) => c.text).join('\n'));
  return { title: title || baseName(name), author, cover: null, chapters: out };
}

// ── PDF ──
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    const base = new URL('../vendor/pdfjs/', import.meta.url).href;
    pdfjsPromise = import(base + 'pdf.min.mjs').then((m) => { m.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs'; return { lib: m, base }; });
  }
  return pdfjsPromise;
}
async function parsePdf(buf, name, onProgress) {
  const { lib, base } = await loadPdfjs();
  let pdf, task;
  try {
    task = lib.getDocument({ data: new Uint8Array(buf), cMapUrl: base + 'cmaps/', cMapPacked: true, isEvalSupported: false });
    pdf = await task.promise;
  } catch (e) {
    if (e && e.name === 'PasswordException') throw new Error('パスワード付きのPDFは取り込めません');
    throw new Error('PDFを読み込めませんでした');
  }
  let title = '', author = '';
  try { const md = await pdf.getMetadata(); title = (md.info?.Title || '').trim(); author = (md.info?.Author || '').trim(); } catch (_) {}
  // しおり（アウトライン）があれば章に、無ければ約10ページごとに区切る
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pg = await pdf.getPage(i);
    const tc = await pg.getTextContent();
    let s = ''; let lastY = null;
    for (const it of tc.items) {
      if (!('str' in it)) continue;
      const y = it.transform ? Math.round(it.transform[5]) : null;
      const fh = it.transform ? Math.abs(it.transform[3]) || 12 : 12;
      // 行が変わったとき：文末か、行間が大きい（見出し・段落の切れ目）なら改行、そうでなければ同じ段落として続ける
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 2 && !s.endsWith('\n')) s += (/[。．.!?！？」』]$/.test(s) || Math.abs(y - lastY) > fh * 1.8) ? '\n' : '';
      s += it.str; if (it.hasEOL) s += /[。．.!?！？」』]$/.test(it.str) ? '\n' : '';
      lastY = y;
    }
    pages.push(s);
    if (onProgress) onProgress(i, pdf.numPages);
  }
  let cover = null;
  try {
    const pg = await pdf.getPage(1); const vp0 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: 360 / Math.max(vp0.width, vp0.height) });
    const cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp, canvas: cv }).promise;
    cover = cv.toDataURL('image/jpeg', 0.8);
  } catch (_) {}
  let chapters = [];
  try {
    const outline = await pdf.getOutline();
    if (outline && outline.length > 1) {
      const starts = [];
      for (const o of outline) {
        let dest = o.dest; if (typeof dest === 'string') dest = await pdf.getDestination(dest);
        if (Array.isArray(dest)) { const idx = await pdf.getPageIndex(dest[0]); starts.push({ title: o.title, page: idx }); }
      }
      starts.sort((a, b) => a.page - b.page);
      if (starts.length > 1) {
        if (starts[0].page > 0) starts.unshift({ title: '冒頭', page: 0 });
        chapters = starts.map((s, i) => ({ title: s.title, text: pages.slice(s.page, i + 1 < starts.length ? Math.max(s.page + 1, starts[i + 1].page) : pages.length).join('\n') }));
      }
    }
  } catch (_) {}
  if (!chapters.length) {
    for (let i = 0; i < pages.length; i += 10) chapters.push({ title: `${i + 1}〜${Math.min(i + 10, pages.length)}ページ`, text: pages.slice(i, i + 10).join('\n') });
  }
  try { await task.destroy(); } catch (_) {}
  return { title: title || baseName(name), author, cover, chapters };
}
