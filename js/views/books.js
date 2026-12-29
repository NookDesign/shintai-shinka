// 自己投資 — 思考・自己成長「本棚」：本の登録（TXT・EPUB・Word・PDF）、一覧・検索・ジャンル・状態、読む画面（章・しおり・メモ・進捗）、
// 画面表示中の読み上げ（bookTts.js）と、画面ロック中も聴ける章ごとの音声ファイル再生（bookPlayer.js）。
// 本の情報は rebuild の books 表（js/books.js）、本文と音声は端末内の bookFiles・bookAudio ストア（JSON バックアップには含めない）。
// 読んだ・聴いた時間は learning_logs に1回1行（source: read / tts / audio、time_basis: measured）。
import * as db from '../db.js';
import { listBooks, getBook, addBook, saveBook, removeBook, findDuplicate, logLearning, learningRows, sumMinutes, GENRES, STATUS, localDate } from '../books.js';
import { parseBook, sha256, ACCEPT, FORMATS } from '../bookParse.js';
import * as tts from '../bookTts.js';
import * as player from '../bookPlayer.js';
import { h, esc, today, modal, toast, confirmDialog, dayOf } from '../util.js';

const SHORTCUT_NAME = '自己投資 読み上げ';
const RATES = [0.8, 1, 1.2, 1.4, 1.6, 1.8, 2];

function ensureStyle() {
  if (document.getElementById('books-style')) return;
  const s = document.createElement('style');
  s.id = 'books-style';
  s.textContent = `
  .bk-tools { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 4px 0 14px; }
  .bk-tools .inp { flex: 1 1 180px; height: 44px; padding: 8px 12px; }
  .bk-tools select.inp { flex: 0 1 150px; }
  .bk-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 12px; }
  .bk-card { background: var(--card-solid); border: 1px solid var(--line); border-radius: 14px; padding: 10px; text-decoration: none; color: var(--text); display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .bk-card:active { transform: scale(.98); }
  .bk-cover { aspect-ratio: 3 / 4; border-radius: 9px; overflow: hidden; background: linear-gradient(160deg, var(--card-sub), var(--bg-teal)); border: 1px solid var(--line); display: grid; place-items: center; }
  .bk-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .bk-cover span { padding: 10px; font-weight: 700; font-size: 14px; line-height: 1.45; text-align: center; color: var(--text); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
  .bk-card .t { font-weight: 700; font-size: 14px; line-height: 1.4; overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .bk-card .a { color: var(--muted); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .bk-card .m { display: flex; flex-wrap: wrap; gap: 4px; }
  .bk-card .progress { height: 6px; margin-top: 2px; }
  .bk-card .p { font-size: 11px; color: var(--dim); display: flex; justify-content: space-between; }
  .bk-head { display: flex; gap: 14px; align-items: flex-start; }
  .bk-head .bk-cover { width: 84px; flex: 0 0 84px; }
  .bk-head .grow { flex: 1; min-width: 0; }
  .bk-head h1 { font-size: 20px; margin: 0 0 2px; line-height: 1.4; overflow-wrap: anywhere; }
  .bk-back { display: inline-block; margin-bottom: 10px; font-size: 14px; text-decoration: none; }
  .bk-chap { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; }
  .bk-chap select { flex: 1; min-width: 0; height: 44px; }
  .bk-text { font-size: 17px; line-height: 1.95; color: var(--text); }
  .bk-text p { margin: 0 0 .9em; padding: 2px 6px; border-radius: 8px; overflow-wrap: anywhere; scroll-margin: calc(66px + var(--top-gap) + var(--safe-t)) 0 120px; }
  .bk-text p.cur { background: rgba(120,189,232,.14); box-shadow: inset 3px 0 0 var(--accent); }
  .bk-text p.mark::before { content: '🔖'; font-size: 12px; margin-right: 4px; }
  .bk-bar { position: sticky; bottom: 12px; z-index: 20; margin-top: 14px; background: rgba(16,24,39,.96); backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border: 1px solid var(--line); border-radius: 16px; padding: 8px; box-shadow: 0 8px 30px rgba(0,0,0,.4); }
  @media (max-width: 860px) { body.has-tabbar .bk-bar { bottom: calc(76px + var(--safe-b)); } }
  .bk-bar .seg { width: 100%; display: grid; grid-template-columns: 1fr 1fr; margin-bottom: 6px; padding: 2px; }
  .bk-bar .seg button { padding: 5px 6px; font-size: 12px; }
  .bk-ctl { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
  .bk-ctl { flex-wrap: nowrap; }
  .bk-ctl .btn { padding: 8px 10px; min-width: 40px; font-size: 14px; }
  .bk-ctl .play { flex: 1 1 auto; }
  .bk-ctl select { height: 38px; padding: 2px 4px; min-width: 0; border-radius: 10px; background: var(--card-sub); border: 1px solid var(--line); font-size: 15px; }
  .bk-ctl .time { font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; margin-left: auto; }
  .bk-note { padding: 8px 0; border-bottom: 1px solid var(--line); } .bk-note:last-child { border-bottom: 0; }
  .bk-note .s { font-size: 12px; color: var(--dim); }
  .bk-note .x { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; }
  details.bk-det { margin-top: 10px; } details.bk-det summary { cursor: pointer; color: var(--muted); font-size: 14px; padding: 6px 0; }
  .bk-steps { margin: 6px 0 0 1.2em; padding: 0; font-size: 14px; line-height: 1.7; } .bk-steps li { margin-bottom: 4px; }
  .bk-loading { position: fixed; inset: 0; z-index: 90; display: grid; place-items: center; background: rgba(11,18,32,.7); }
  .bk-loading div { background: var(--card-solid); border: 1px solid var(--line); border-radius: 14px; padding: 18px 22px; color: var(--text); }
  `;
  document.head.appendChild(s);
}

const charLabel = (n) => (n >= 10000 ? `約${Math.round(n / 10000)}万字` : n >= 1000 ? `約${(n / 1000).toFixed(1)}千字` : `${n}字`);
const pct = (x) => `${Math.round((Number(x) || 0) * 100)}%`;
const minLabel = (m) => { m = Math.round(m); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? (m % 60) + '分' : ''}` : `${m}分`; };
const coverHtml = (b) => `<div class="bk-cover">${b.cover ? `<img src="${esc(b.cover)}" alt="">` : `<span>${esc(b.title)}</span>`}</div>`;
const fmtFor = (b) => (b.format === 'audible' ? 'Audible' : FORMATS[b.format] || '');
function loading(text) {
  const el = h(`<div class="bk-loading"><div>${esc(text)}</div></div>`);
  document.body.appendChild(el);
  return { set: (t) => { el.firstElementChild.textContent = t; }, close: () => el.remove() };
}

// ── 入口（思考・自己成長の「本棚」タブ）──
export async function renderBooks(c, params = {}) {
  ensureStyle();
  cleanupReader();
  if (params.book) return renderReader(c, params.book);
  return renderShelf(c, params);
}

// ── 本棚 ──
async function renderShelf(c, params) {
  const [books, rowsAll] = await Promise.all([listBooks(), learningRows({})]);
  const bookRows = rowsAll.filter((x) => x.book_id);
  const t = today(), month = t.slice(0, 7), year = t.slice(0, 4);
  const mMin = sumMinutes(bookRows.filter((x) => x.date.startsWith(month)));
  const dMin = sumMinutes(bookRows.filter((x) => x.date === t));
  const doneYear = books.filter((b) => b.status === 'done' && String(b.finished_on || '').startsWith(year)).length;

  const head = h(`<div class="row" style="margin-bottom:12px"><button class="btn btn-primary" data-a="add">＋ 本を追加</button><button class="btn" data-a="guide">ロック中に聴く準備</button>
    <input type="file" accept="${ACCEPT}" multiple hidden></div>`);
  const fileIn = head.querySelector('input');
  head.querySelector('[data-a=add]').onclick = () => fileIn.click();
  head.querySelector('[data-a=guide]').onclick = () => shortcutGuide();
  fileIn.onchange = async () => { const files = [...fileIn.files]; fileIn.value = ''; const id = await importFiles(files); if (id) location.hash = `#mind?tab=books&book=${encodeURIComponent(id)}`; else rerender(); };
  c.appendChild(head);

  const g = h('<div class="grid g4" style="margin-bottom:14px"></div>');
  [
    ['本棚の本', `${books.length}<small>冊</small>`, `読書中 ${books.filter((b) => b.status === 'reading').length}冊・未読 ${books.filter((b) => b.status === 'unread').length}冊`],
    ['今日の読書・聴取', dMin ? minLabel(dMin) : '—', dMin ? '本の画面と音声で記録した時間' : 'まだ記録なし'],
    ['今月の読書・聴取', mMin ? minLabel(mMin) : '—', `${month.slice(5).replace(/^0/, '')}月の合計`],
    ['今年の読了', `${doneYear}<small>冊</small>`, `${year}年`],
  ].forEach(([l, v, s]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:24px">${v}</div><div class="sub">${esc(s)}</div></div>`)));
  c.appendChild(g);

  const f = { q: params.q || '', st: params.st || 'all', genre: params.genre || '' };
  const tools = h(`<div class="bk-tools"><input class="inp" type="search" placeholder="書名・著者で検索" value="${esc(f.q)}">
    <select class="inp"><option value="">すべてのジャンル</option>${GENRES.map((x) => `<option ${x === f.genre ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>
    <div class="seg">${[['all', 'すべて'], ...Object.entries(STATUS)].map(([k, l]) => `<button data-st="${k}" class="${k === f.st ? 'active' : ''}">${l}</button>`).join('')}</div></div>`);
  c.appendChild(tools);
  const grid = h('<div class="bk-grid"></div>');
  const card = h('<div class="card"></div>'); card.appendChild(grid); c.appendChild(card);
  const draw = () => {
    const q = f.q.normalize('NFKC').toLowerCase();
    const list = books.filter((b) => (f.st === 'all' || b.status === f.st) && (!f.genre || b.genre === f.genre)
      && (!q || `${b.title} ${b.author || ''}`.normalize('NFKC').toLowerCase().includes(q)));
    grid.innerHTML = '';
    if (!books.length) { grid.appendChild(h('<div class="empty" style="grid-column:1/-1">まだ本がありません。「＋ 本を追加」から、TXT・EPUB・Word・PDF のファイルを選んでください。</div>')); return; }
    if (!list.length) { grid.appendChild(h('<div class="empty" style="grid-column:1/-1">条件に合う本がありません</div>')); return; }
    list.forEach((b) => {
      const min = sumMinutes(bookRows.filter((x) => x.book_id === b.id));
      grid.appendChild(h(`<a class="bk-card" href="#mind?tab=books&book=${encodeURIComponent(b.id)}">${coverHtml(b)}
        <div class="t">${esc(b.title)}</div><div class="a">${esc(b.author || '著者未設定')}</div>
        <div class="m"><span class="badge ${b.status === 'done' ? 'badge-real' : b.status === 'reading' ? 'badge-init' : 'badge-todo'}">${STATUS[b.status] || '未読'}</span><span class="badge">${esc(b.genre || 'その他')}</span></div>
        <div class="progress"><div style="width:${pct(b.progress)}"></div></div><div class="p"><span>${pct(b.progress)}</span><span>${min ? minLabel(min) : fmtFor(b)}</span></div></a>`));
    });
  };
  const sync = () => { const p = new URLSearchParams({ tab: 'books' }); if (f.q) p.set('q', f.q); if (f.st !== 'all') p.set('st', f.st); if (f.genre) p.set('genre', f.genre); history.replaceState(null, '', `#mind?${p}`); };
  tools.querySelector('input').oninput = (e) => { f.q = e.target.value; draw(); sync(); };
  tools.querySelector('select').onchange = (e) => { f.genre = e.target.value; draw(); sync(); };
  tools.querySelectorAll('[data-st]').forEach((b) => { b.onclick = () => { f.st = b.dataset.st; tools.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x === b)); draw(); sync(); }; });
  draw();
  c.appendChild(h(`<p class="small muted" style="margin-top:12px">本のファイルと音声はこの端末の中だけに保存します（外部には送りません）。設定の「書き出し」（JSON）には本の情報・進捗・しおり・メモ・読書時間が含まれますが、ファイル本体は含まれません。コピー防止（DRM）が付いた購入済みの電子書籍は取り込めません。</p>`));
}
function rerender() { window.dispatchEvent(new HashChangeEvent('hashchange')); }

// ファイルの取り込み（複数可）。最後に登録した本のidを返す
async function importFiles(files) {
  let lastId = null;
  for (const file of files) {
    const ld = loading(`「${file.name}」を読み込んでいます…`);
    let parsed, hash;
    try {
      const buf = await file.arrayBuffer();
      hash = await sha256(buf);
      const dup = await findDuplicate({ file_hash: hash });
      if (dup) { ld.close(); toast(`「${dup.title}」はすでに本棚にあります`, 'warn'); lastId = dup.id; continue; }
      parsed = await parseBook(file);
    } catch (e) { ld.close(); toast(e.message || '読み込めませんでした', 'err'); continue; }
    ld.close();
    const ok = await confirmImport(parsed, file);
    if (!ok) continue;
    const chars = parsed.chapters.map((x) => ({ title: x.title, chars: x.text.length }));
    const { book, created } = await addBook({ source: 'file', format: parsed.format, title: ok.title, author: ok.author, genre: ok.genre, status: 'unread', progress: 0, cover: parsed.cover, file_hash: hash, chapters: chars, pos: { ch: 0, idx: 0 }, bookmarks: [], notes: [] });
    if (!created) { toast(`「${book.title}」はすでに本棚にあります`, 'warn'); lastId = book.id; continue; }
    try {
      await db.put('bookFiles', { id: book.id, name: file.name, type: file.type, size: file.size, blob: file, chapters: parsed.chapters });
    } catch (e) {
      await removeBook(book);
      toast(e && e.name === 'QuotaExceededError' ? '端末の保存容量が足りません' : '本文を保存できませんでした', 'err');
      continue;
    }
    toast(`「${book.title}」を本棚に追加しました（${chars.length}章）`);
    lastId = book.id;
  }
  return lastId;
}
function confirmImport(p, file) {
  const body = h(`<div>
    <p class="small muted" style="margin-top:0">${esc(file.name)}・${FORMATS[p.format]}・${p.chapters.length}章・${charLabel(p.chapters.reduce((a, x) => a + x.text.length, 0))}</p>
    <div class="field"><label>書名</label><input name="title" value="${esc(p.title)}"></div>
    <div class="field"><label>著者</label><input name="author" value="${esc(p.author || '')}" placeholder="不明なら空欄のまま"></div>
    <div class="field"><label>ジャンル</label><select name="genre">${GENRES.map((g) => `<option ${g === 'その他' ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  let out = null;
  return modal({
    title: '本棚に追加', body,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '追加する', cls: 'btn-primary', value: true,
      onClick: (wrap) => {
        const v = (n) => wrap.querySelector(`[name=${n}]`).value.trim();
        if (!v('title')) { const e = wrap.querySelector('.form-err'); e.textContent = '書名を入力してください'; e.style.display = ''; return false; }
        out = { title: v('title'), author: v('author'), genre: v('genre') };
      },
    }],
  }).then((v) => (v ? out : null));
}

function shortcutGuide() {
  return modal({
    title: 'ロック中に聴く準備（最初の1回だけ）',
    body: `<div><p class="small" style="margin-top:0">iPhone の読み上げは、画面をロックすると止まります。ロック中も聴くには、iPhone 標準の「ショートカット」アプリで章を音声ファイルにして、このアプリで再生します。費用はかかりません。</p>
      <p class="small"><b>ショートカットを1つ作る</b></p>
      <ol class="bk-steps">
        <li>「ショートカット」アプリを開き、右上の「＋」を押す</li>
        <li>名前を「${SHORTCUT_NAME}」にする（この名前で呼び出します）</li>
        <li>アクションを3つ順に追加する：<br>①「クリップボードを取得」<br>②「テキストから音声を作成」（検索欄に「音声」と入力。英語名 Make Spoken Audio from Text）。言語は日本語、声は Kyoko などを選ぶ<br>③「ファイルを保存」</li>
        <li>完了を押して閉じる</li></ol>
      <p class="small"><b>毎回の使い方</b></p>
      <ol class="bk-steps"><li>本の画面の「音声ファイル」で「この章を音声にする」を押す（本文がコピーされ、ショートカットが動きます）</li>
        <li>保存先を選んで保存し、このアプリに戻る</li>
        <li>「音声ファイルを選ぶ」で、いま保存したファイルを選ぶ</li></ol>
      <p class="small muted">アクション名は iOS の版によって少し違うことがあります。長い章で変換に失敗する場合はお知らせください（章を分ける対応をします）。</p></div>`,
    actions: [{ label: '閉じる', cls: 'btn-primary', value: true }],
  });
}

// ── 読む画面 ──
let reader = null; // 開いている本の状態（画面を離れたら片付ける）
function cleanupReader() {
  if (!reader) return;
  const r = reader; reader = null;
  tts.stop(true);
  r.tracker.flush(true);
  r.dispose.forEach((fn) => fn());
}
window.addEventListener('hashchange', () => { if (reader && !location.hash.includes(`book=${encodeURIComponent(reader.id)}`)) cleanupReader(); });

// 読書時間の計測：画面が表示されていて、読み上げ中か、2分以内に操作（スクロール・タップ）があった秒だけ数える
function makeTracker(bookId) {
  const acc = { read: null, tts: null };
  let lastAct = Date.now();
  const tick = () => {
    if (document.hidden) return;
    const s = tts.state();
    const kind = s.on && !s.paused ? 'tts' : (Date.now() - lastAct < 120000 ? 'read' : null);
    if (!kind) return;
    if (!acc[kind]) acc[kind] = { start: new Date().toISOString(), sec: 0, saved: 0 };
    acc[kind].sec++;
    if (acc[kind].sec - acc[kind].saved >= 120) save(kind, false);
  };
  const save = async (kind, end) => {
    const a = acc[kind]; if (!a) return;
    if (end) acc[kind] = null;
    if (a.sec < 30) return;
    a.saved = a.sec;
    try { const book = await getBook(bookId); if (book) await logLearning({ book, source: kind, started_at: a.start, ended_at: new Date().toISOString(), seconds: a.sec, time_basis: 'measured' }); } catch (_) {}
  };
  const iv = setInterval(tick, 1000);
  const act = () => { lastAct = Date.now(); };
  const vis = () => { if (document.hidden) { save('read', true); save('tts', true); } else lastAct = Date.now(); };
  ['scroll', 'touchstart', 'pointerdown', 'keydown'].forEach((e) => window.addEventListener(e, act, { passive: true }));
  document.addEventListener('visibilitychange', vis);
  return {
    act,
    flush: (end) => { save('read', end); save('tts', end); if (end) { clearInterval(iv); ['scroll', 'touchstart', 'pointerdown', 'keydown'].forEach((e) => window.removeEventListener(e, act)); document.removeEventListener('visibilitychange', vis); } },
  };
}

async function renderReader(c, id) {
  let book = await getBook(id);
  if (!book || book.deleted_at) { c.appendChild(h('<div class="card"><p>この本は見つかりません（削除された可能性があります）。</p><a class="btn" href="#mind?tab=books">本棚に戻る</a></div>')); return; }
  const file = book.source === 'file' ? await db.get('bookFiles', id) : null;
  c.appendChild(h('<a class="bk-back" href="#mind?tab=books">← 本棚に戻る</a>'));

  // 見出し・状態・ジャンル
  const top = h(`<div class="card"><div class="bk-head">${coverHtml(book)}<div class="grow"><h1>${esc(book.title)}</h1><div class="muted small">${esc(book.author || '著者未設定')}・${esc(fmtFor(book))}</div>
    <div class="progress"><div style="width:${pct(book.progress)}"></div></div><div class="small muted" data-k="pg" style="margin-top:4px">進捗 ${pct(book.progress)}</div></div></div>
    <div class="row" style="margin-top:12px;align-items:center"><div class="seg" data-k="st">${Object.entries(STATUS).map(([k, l]) => `<button data-st="${k}" class="${book.status === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    <select class="inp" data-k="genre" style="flex:1 1 140px;height:40px;padding:4px 10px">${GENRES.map((g) => `<option ${g === book.genre ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select></div>
    <div class="row" style="margin-top:10px"><button class="btn btn-sm" data-a="mark">🔖 しおりを挟む</button><button class="btn btn-sm" data-a="note">✎ メモを書く</button><button class="btn btn-sm" data-a="edit">書名・著者を編集</button><button class="btn btn-sm btn-danger" data-a="del">削除</button>
    ${book.source === 'audible' || book.asin ? '<span data-k="aud"></span>' : ''}</div>
    <details class="bk-det" data-k="marks"><summary></summary><div></div></details>
    <details class="bk-det" data-k="notes"><summary></summary><div></div></details></div>`);
  c.appendChild(top);
  // Audible 作品：Audible タブと同じ開き方で、聴いた時間の計測を始めてから開く（js/audible.js）
  const audSlot = top.querySelector('[data-k=aud]');
  if (audSlot) {
    const au = await import('../audible.js');
    const pf = await au.prefs();
    const a = h(`<a class="btn btn-sm btn-primary" href="${esc(au.launchUrl(book, pf.launch))}" target="_blank" rel="noopener">▶ Audibleで聴く（時間を計測）</a>`);
    a.onclick = (e) => { if (!au.startTimer(book)) { e.preventDefault(); au.finishDialog(); } };
    audSlot.replaceWith(a);
  }
  const persist = async (patch) => { book = await saveBook({ ...(await getBook(id)), ...patch }); return book; };
  top.querySelectorAll('[data-st]').forEach((b) => { b.onclick = async () => {
    const st = b.dataset.st; top.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x === b));
    await persist({ status: st, finished_on: st === 'done' ? (book.finished_on || today()) : null, ...(st === 'done' ? { progress: 1 } : {}) });
    toast(`「${STATUS[st]}」にしました`);
  }; });
  top.querySelector('[data-k=genre]').onchange = async (e) => { await persist({ genre: e.target.value }); toast('ジャンルを変更しました'); };
  top.querySelector('[data-a=edit]').onclick = async () => {
    const body = h(`<div><div class="field"><label>書名</label><input name="title" value="${esc(book.title)}"></div><div class="field"><label>著者</label><input name="author" value="${esc(book.author || '')}"></div></div>`);
    let v = null;
    if (await modal({ title: '書名・著者を編集', body, actions: [{ label: 'キャンセル', value: null }, { label: '保存', cls: 'btn-primary', value: true, onClick: (w) => { const t = w.querySelector('[name=title]').value.trim(); if (!t) return false; v = { title: t, author: w.querySelector('[name=author]').value.trim() }; } }] }) && v) { await persist(v); rerender(); }
  };
  top.querySelector('[data-a=del]').onclick = async () => {
    if (!(await confirmDialog('本を削除', `「${book.title}」を本棚から削除します。端末内の本文と音声ファイルも消えます（読書時間の記録は残ります）。`))) return;
    tts.stop(true);
    for (const a of await player.listAudio(id)) await player.removeAudio(id, a.ch);
    await db.del('bookFiles', id); await removeBook(await getBook(id));
    toast('削除しました'); location.hash = '#mind?tab=books';
  };

  if (!file) {
    c.appendChild(h(`<div class="card section-gap"><p class="muted" style="margin:0">${book.source === 'audible' ? 'Audible の作品です。「Audibleで聴く」を押すと聴いた時間の計測が始まり、戻ってきたときに記録できます。' : 'この本の本文ファイルがこの端末にありません（別の端末で登録したか、バックアップから戻した本です）。同じファイルをもう一度「＋ 本を追加」で選ぶと本文が戻ります。'}</p></div>`));
    drawMarks(); return;
  }

  // 章と段落
  const chapters = file.chapters;
  const totalChars = chapters.reduce((a, x) => a + x.text.length, 0) || 1;
  const parasOf = (ch) => chapters[ch].text.split(/\n+/).map((x) => x.trim()).filter(Boolean);
  let pos = { ch: Math.min(book.pos?.ch || 0, chapters.length - 1), idx: book.pos?.idx || 0 };
  let paras = parasOf(pos.ch);

  const chapCard = h(`<div class="card section-gap"><div class="bk-chap"><button class="btn btn-sm" data-a="pc" aria-label="前の章">◀</button>
    <select class="inp">${chapters.map((x, i) => `<option value="${i}">${esc(x.title)}</option>`).join('')}</select><button class="btn btn-sm" data-a="nc" aria-label="次の章">▶</button></div>
    <p class="small muted" style="margin:0 0 8px">段落をタップすると、そこから読み上げます。読み上げは画面をロックすると止まります（ロック中は「音声ファイル」）。</p>
    <div class="bk-text"></div>
    <div class="row" style="justify-content:space-between"><button class="btn btn-sm" data-a="pc2">◀ 前の章</button><button class="btn btn-sm" data-a="nc2">次の章 ▶</button></div></div>`);
  c.appendChild(chapCard);
  const textEl = chapCard.querySelector('.bk-text');
  const sel = chapCard.querySelector('select');

  const progressAt = (p) => (chapters.slice(0, p.ch).reduce((a, x) => a + x.text.length, 0) + paras.slice(0, p.idx).reduce((a, x) => a + x.length + 1, 0)) / totalChars;
  let saveTimer = null;
  const savePos = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const prog = Math.max(book.status === 'done' ? 1 : 0, Math.min(1, progressAt(pos)));
      const cur = await getBook(id); if (!cur) return;
      book = await saveBook({ ...cur, pos: { ch: pos.ch, idx: pos.idx }, progress: Math.max(prog, Number(cur.progress) || 0) >= 0.999 ? Math.max(prog, Number(cur.progress) || 0) : prog, status: cur.status === 'unread' ? 'reading' : cur.status });
      top.querySelector('[data-k=pg]').textContent = `進捗 ${pct(book.progress)}`;
      top.querySelector('.progress > div').style.width = pct(book.progress);
      if (cur.status === 'unread') top.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('active', x.dataset.st === 'reading'));
    }, 800);
  };
  const highlight = (scroll) => {
    textEl.querySelectorAll('p.cur').forEach((x) => x.classList.remove('cur'));
    const el = textEl.querySelector(`p[data-i="${pos.idx}"]`);
    if (el) {
      el.classList.add('cur');
      if (scroll) { const r = el.getBoundingClientRect(); if (r.top < 80 || r.bottom > window.innerHeight - 200) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
    }
  };
  const drawText = () => {
    sel.value = String(pos.ch);
    const marks = new Set((book.bookmarks || []).filter((m) => m.ch === pos.ch).map((m) => m.idx));
    textEl.innerHTML = paras.map((p, i) => `<p data-i="${i}" class="${marks.has(i) ? 'mark' : ''}">${esc(p)}</p>`).join('');
    highlight(false);
  };
  const gotoChapter = (ch, idx = 0, { scroll = true, keepTts = false } = {}) => {
    if (ch < 0 || ch >= chapters.length) return;
    const speaking = tts.state().on;
    pos = { ch, idx }; paras = parasOf(ch);
    drawText(); savePos(); drawAudio();
    if (scroll) { const el = textEl.querySelector(`p[data-i="${idx}"]`); (el && idx ? el : chapCard).scrollIntoView({ behavior: 'smooth', block: idx ? 'center' : 'start' }); }
    if (speaking && keepTts) startTts(); else if (speaking) tts.stop();
  };
  sel.onchange = () => gotoChapter(Number(sel.value), 0, { keepTts: true });
  chapCard.querySelectorAll('[data-a=pc],[data-a=pc2]').forEach((b) => { b.onclick = () => gotoChapter(pos.ch - 1, 0, { keepTts: true }); });
  chapCard.querySelectorAll('[data-a=nc],[data-a=nc2]').forEach((b) => { b.onclick = () => gotoChapter(pos.ch + 1, 0, { keepTts: true }); });
  // 段落をタップ：そこを現在位置にする（読み上げ中ならそこから読み直す）
  textEl.onclick = (e) => {
    const p = e.target.closest('p[data-i]'); if (!p) return;
    pos.idx = Number(p.dataset.i); highlight(false); savePos();
    if (tts.state().on) tts.restartAt(pos.idx, 0);
  };
  drawText();
  if (pos.idx) setTimeout(() => { const el = textEl.querySelector(`p[data-i="${pos.idx}"]`); if (el) el.scrollIntoView({ block: 'center' }); }, 80);

  // スクロールで読んだ位置を更新（読み上げしていないとき）
  const io = new IntersectionObserver((ents) => {
    if (tts.state().on) return;
    const vis = ents.filter((x) => x.isIntersecting).map((x) => Number(x.target.dataset.i));
    if (!vis.length) return;
    const top1 = Math.min(...vis);
    if (top1 > pos.idx) { pos.idx = top1; highlight(false); savePos(); }
  }, { rootMargin: '-35% 0px -55% 0px' });
  const observeAll = () => { io.disconnect(); textEl.querySelectorAll('p[data-i]').forEach((p) => io.observe(p)); };
  observeAll();
  new MutationObserver(observeAll).observe(textEl, { childList: true });

  // しおり・メモ
  function drawMarks() {
    const mk = top.querySelector('[data-k=marks]'); const nt = top.querySelector('[data-k=notes]');
    const marks = book.bookmarks || []; const notes = book.notes || [];
    mk.querySelector('summary').textContent = `しおり（${marks.length}）`;
    nt.querySelector('summary').textContent = `メモ（${notes.length}）`;
    const ml = mk.querySelector('div'); ml.innerHTML = marks.length ? '' : '<p class="small muted">まだありません。読んでいる位置で「しおりを挟む」を押すと残ります。</p>';
    marks.slice().sort((a, b) => a.ch - b.ch || a.idx - b.idx).forEach((m) => {
      const el = h(`<div class="bk-note"><div class="s">${esc(chapters?.[m.ch]?.title || book.chapters?.[m.ch]?.title || '')}・${esc(m.at ? dayOf(m.at) : '')}</div><div class="row" style="align-items:center;flex-wrap:nowrap"><div class="x" style="flex:1">${esc(m.label)}</div><button class="btn btn-sm" data-a="go">移動</button><button class="icon-btn" data-a="x" aria-label="削除">🗑</button></div></div>`);
      el.querySelector('[data-a=go]').onclick = () => { if (file) gotoChapter(m.ch, m.idx); };
      el.querySelector('[data-a=x]').onclick = async () => { await persist({ bookmarks: (book.bookmarks || []).filter((x) => x !== m && !(x.ch === m.ch && x.idx === m.idx && x.at === m.at)) }); drawMarks(); if (file) drawText(); };
      ml.appendChild(el);
    });
    const nl = nt.querySelector('div'); nl.innerHTML = notes.length ? '' : '<p class="small muted">学んだこと・気づき・やることを残せます。</p>';
    notes.slice().reverse().forEach((n) => {
      const el = h(`<div class="bk-note"><div class="s">${esc(n.at ? dayOf(n.at) : '')}${n.ch !== null && n.ch !== undefined ? '・' + esc(chapters?.[n.ch]?.title || book.chapters?.[n.ch]?.title || '') : ''}</div><div class="row" style="align-items:flex-start;flex-wrap:nowrap"><div class="x" style="flex:1">${esc(n.text)}</div><button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="x" aria-label="削除">🗑</button></div></div>`);
      el.querySelector('[data-a=e]').onclick = () => noteForm(n);
      el.querySelector('[data-a=x]').onclick = async () => { if (await confirmDialog('メモを削除', 'このメモを削除します。')) { await persist({ notes: (book.notes || []).filter((x) => x.id !== n.id) }); drawMarks(); } };
      nl.appendChild(el);
    });
  }
  async function noteForm(n = null) {
    const body = h(`<div><div class="field"><label>メモ（学んだこと・気づき・やること）</label><textarea name="t" rows="5">${esc(n?.text || '')}</textarea></div></div>`);
    let text = null;
    const ok = await modal({ title: n ? 'メモを編集' : 'メモを書く', body, draftKey: `book-note:${id}:${n?.id || 'new'}`, actions: [{ label: 'キャンセル', value: null }, { label: '保存', cls: 'btn-primary', value: true, onClick: (w) => { text = w.querySelector('[name=t]').value.trim(); if (!text) return false; } }] });
    if (!ok || !text) return;
    const cur = (await getBook(id)).notes || [];
    const list = n ? cur.map((x) => (x.id === n.id ? { ...x, text } : x)) : [...cur, { id: db.uid(), text, ch: file ? pos.ch : null, at: new Date().toISOString() }];
    await persist({ notes: list }); drawMarks(); toast('メモを保存しました');
    top.querySelector('[data-k=notes]').open = true;
  }
  top.querySelector('[data-a=note]').onclick = () => noteForm();
  top.querySelector('[data-a=mark]').onclick = async () => {
    if (!file) return;
    const label = (paras[pos.idx] || '').slice(0, 40) + ((paras[pos.idx] || '').length > 40 ? '…' : '');
    const list = (await getBook(id)).bookmarks || [];
    if (list.some((m) => m.ch === pos.ch && m.idx === pos.idx)) { toast('この位置にはしおりがあります', 'warn'); return; }
    await persist({ bookmarks: [...list, { ch: pos.ch, idx: pos.idx, label, at: new Date().toISOString() }] });
    drawMarks(); drawText(); toast('しおりを挟みました');
  };
  drawMarks();

  // ── 再生バー（読み上げ／音声ファイル）──
  const mode = { v: localStorage.getItem('bookMode') || 'tts' };
  const bar = h(`<div class="bk-bar"><div class="seg"><button data-m="tts">読み上げ</button><button data-m="audio">音声ファイル</button></div><div class="bk-body"></div></div>`);
  c.appendChild(bar);
  const barBody = bar.querySelector('.bk-body');
  const setMode = (m) => { mode.v = m; localStorage.setItem('bookMode', m); bar.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('active', b.dataset.m === m)); draw(); };
  bar.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { if (b.dataset.m === 'audio') tts.stop(); setMode(b.dataset.m); }; });

  const rate = { v: Number(localStorage.getItem('bookTtsRate')) || 1 };
  const voice = { v: localStorage.getItem('bookTtsVoice') || '' };
  function startTts() {
    if (!tts.supported()) { toast('この端末では読み上げを使えません', 'err'); return; }
    player.stop();
    tts.start(paras, pos.idx, 0, {
      rate: rate.v, voiceURI: voice.v || null,
      onPos: (p) => { if (p !== pos.idx) { pos.idx = p; savePos(); } highlight(true); tracker.act(); },
      onEnd: () => {
        if (pos.ch + 1 < chapters.length) { gotoChapter(pos.ch + 1, 0, { scroll: true }); startTts(); }
        else { persist({ status: 'done', finished_on: book.finished_on || today(), progress: 1 }); toast('最後まで読み上げました。「読了」にしました'); drawTts(); }
      },
      onState: () => drawTts(),
    });
  }
  function drawTts() {
    if (mode.v !== 'tts') return;
    const s = tts.state();
    const vs = tts.voiceList();
    barBody.innerHTML = '';
    const el = h(`<div class="bk-ctl"><button class="btn btn-primary play" data-a="p">${s.on ? (s.paused ? '▶ 再開' : '⏸ 一時停止') : '▶ 読み上げ'}</button>
      <button class="btn" data-a="s" aria-label="停止">■</button><button class="btn" data-a="b" aria-label="前の段落">⏮</button><button class="btn" data-a="f" aria-label="次の段落">⏭</button>
      <select data-k="r" aria-label="速度">${RATES.map((r) => `<option value="${r}" ${r === rate.v ? 'selected' : ''}>${r}倍</option>`).join('')}</select>
      ${vs.length > 1 ? `<select data-k="v" aria-label="声">${vs.map((v) => `<option value="${esc(v.voiceURI)}" ${v.voiceURI === voice.v ? 'selected' : ''}>${esc(v.name)}</option>`).join('')}</select>` : ''}</div>`);
    el.querySelector('[data-a=p]').onclick = () => { if (!s.on) startTts(); else tts.pause(); };
    el.querySelector('[data-a=s]').onclick = () => tts.stop();
    el.querySelector('[data-a=b]').onclick = () => { pos.idx = Math.max(0, pos.idx - 1); highlight(true); savePos(); tts.restartAt(pos.idx); };
    el.querySelector('[data-a=f]').onclick = () => { pos.idx = Math.min(paras.length - 1, pos.idx + 1); highlight(true); savePos(); tts.restartAt(pos.idx); };
    el.querySelector('[data-k=r]').onchange = (e) => { rate.v = Number(e.target.value); localStorage.setItem('bookTtsRate', String(rate.v)); tts.restartAt(pos.idx, tts.state().s, { rate: rate.v }); };
    const vsel = el.querySelector('[data-k=v]'); if (vsel) vsel.onchange = (e) => { voice.v = e.target.value; localStorage.setItem('bookTtsVoice', voice.v); tts.restartAt(pos.idx, tts.state().s, { voiceURI: voice.v }); };
    barBody.appendChild(el);
  }

  const fmtT = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
  async function drawAudio() {
    if (mode.v !== 'audio') return;
    const rec = await player.getAudio(id, pos.ch);
    const s = player.status();
    const mine = s.bookId === id && s.ch === pos.ch;
    barBody.innerHTML = '';
    const pick = h(`<input type="file" accept="audio/*,.m4a,.mp3,.aac,.wav,.caf" hidden>`);
    pick.onchange = async () => {
      const f = pick.files[0]; pick.value = ''; if (!f) return;
      try { await player.saveAudio(id, pos.ch, f); toast(`「${chapters[pos.ch].title}」の音声を保存しました`); }
      catch (e) { toast(e && e.name === 'QuotaExceededError' ? '端末の保存容量が足りません' : '保存できませんでした', 'err'); return; }
      await player.play(id, pos.ch); drawAudio();
    };
    if (!rec) {
      const el = h(`<div><p class="small" style="margin:0 2px 8px">この章（${esc(chapters[pos.ch].title)}）の音声はまだありません。</p>
        <div class="bk-ctl"><button class="btn btn-primary" data-a="mk">この章を音声にする</button><button class="btn" data-a="pick">音声ファイルを選ぶ</button><button class="btn btn-ghost btn-sm" data-a="g">準備のしかた</button></div></div>`);
      el.querySelector('[data-a=mk]').onclick = async () => {
        try { await navigator.clipboard.writeText(`${chapters[pos.ch].title}。\n${chapters[pos.ch].text}`); }
        catch (_) { toast('本文をコピーできませんでした', 'err'); return; }
        toast('本文をコピーしました。ショートカットを開きます');
        setTimeout(() => { location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(SHORTCUT_NAME)}`; }, 400);
      };
      el.querySelector('[data-a=pick]').onclick = () => pick.click();
      el.querySelector('[data-a=g]').onclick = () => shortcutGuide();
      el.appendChild(pick);
      barBody.appendChild(el); return;
    }
    const el = h(`<div><div class="bk-ctl"><button class="btn btn-primary play" data-a="p">${mine && s.playing ? '⏸ 一時停止' : '▶ 再生'}</button>
      <button class="btn" data-a="b">−15秒</button><button class="btn" data-a="f">＋30秒</button>
      <select data-k="r" aria-label="速度">${RATES.map((r) => `<option value="${r}" ${r === s.rate ? 'selected' : ''}>${r}倍</option>`).join('')}</select>
      <button class="btn" data-a="more" aria-label="その他">⋯</button></div>
      <div class="small muted" style="display:flex;justify-content:space-between;margin:4px 2px 0"><span>${esc(chapters[pos.ch].title)}</span><span class="time">${mine ? `${fmtT(s.time)} / ${fmtT(s.duration)}` : `前回 ${fmtT((book.audio_pos || {})[pos.ch] || 0)} から`}</span></div></div>`);
    el.querySelector('[data-a=p]').onclick = async () => { if (mine) player.toggle(); else await player.play(id, pos.ch); };
    el.querySelector('[data-a=b]').onclick = () => { if (mine) player.skip(-15); };
    el.querySelector('[data-a=f]').onclick = () => { if (mine) player.skip(30); };
    el.querySelector('[data-k=r]').onchange = (e) => player.setRate(Number(e.target.value));
    el.querySelector('[data-a=more]').onclick = async () => {
      const v = await modal({ title: 'この章の音声', body: `<p class="small muted">${esc(rec.name)}（${(rec.size / 1048576).toFixed(1)}MB）</p>`, actions: [{ label: '閉じる', value: null }, { label: '別の音声に差し替え', value: 're' }, { label: '削除', cls: 'btn-danger', value: 'x' }] });
      if (v === 're') pick.click();
      if (v === 'x' && await confirmDialog('音声を削除', 'この章の音声ファイルを削除します（本文は残ります）。')) { await player.removeAudio(id, pos.ch); drawAudio(); }
    };
    el.appendChild(pick);
    barBody.appendChild(el);
  }
  const draw = () => (mode.v === 'audio' ? drawAudio() : drawTts());
  // 音声の状態が変わったら表示を更新（1秒に1回まで）。別の章に自動で進んだら本文もその章へ
  let lastDraw = 0;
  const off = player.onChange((s) => {
    if (!reader || mode.v !== 'audio') return;
    if (s.bookId === id && s.ch !== null && s.ch !== pos.ch && s.playing) { gotoChapter(s.ch, 0, { scroll: false }); return; }
    const now = Date.now(); if (now - lastDraw < 900 && s.playing) { const tEl = barBody.querySelector('.time'); if (tEl && s.bookId === id && s.ch === pos.ch) tEl.textContent = `${fmtT(s.time)} / ${fmtT(s.duration)}`; return; }
    lastDraw = now; drawAudio();
  });
  setMode(mode.v);

  const tracker = makeTracker(id);
  reader = { id, tracker, dispose: [() => io.disconnect(), off, () => clearTimeout(saveTimer)] };
}
