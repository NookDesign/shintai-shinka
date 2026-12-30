// 思い出アルバム：一覧（#album）・作成（?make=ID）・見る（?id=ID）。ページの編集は albumEdit.js、書き出しは albumExport.js
import { h, esc, toast, modal, confirmDialog, jpDateFull, dayOf } from '../util.js';
import { PW, PH, COVERS, LAYOUT, buildAlbum, coverPage, coverCandidates, dateLabel, dateRange, photoDay, selectPhotos, sortPhotos, unitsOf, paginate } from '../albumLayout.js';
import { drawPage, loadFonts } from '../albumDraw.js';
import * as st from '../albumStore.js';
import { markSimilar } from '../albumSimilar.js';

const ic = (p) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const I = {
  back: ic('<path d="m15 5-7 7 7 7"/>'), next: ic('<path d="m9 5 7 7-7 7"/>'), photo: ic('<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="8.7" cy="10" r="1.6"/><path d="m4 17 5-4.5 3.5 3 3-2.5 4.5 4"/>'),
  edit: ic('<path d="M4.5 19.5 5.7 15 16 4.7l3.3 3.3L9 18.3z"/>'), share: ic('<path d="M12 15V4M8 7.5 12 3.5l4 4M6 11H5v9h14v-9h-1"/>'), shuffle: ic('<path d="M19.5 12a7.5 7.5 0 1 1-2.6-5.7"/><path d="M19.8 3.5v4.3h-4.3"/>'),
  cover: ic('<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M8.5 3.5v17M11.5 8h4.5"/>'), info: ic('<path d="M4 7h16M4 12h16M4 17h10"/>'), trash: ic('<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>'), x: ic('<path d="m7 7 10 10M17 7 7 17"/>'),
};
let cssP = null;
function loadCss() {
  cssP ||= new Promise((ok) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/album.css', import.meta.url).href; l.onload = ok; l.onerror = () => { l.remove(); cssP = null; ok(); }; document.head.appendChild(l); });
  return cssP;
}
const go = (q) => { location.hash = `album${q ? `?${q}` : ''}`; };
const titleOf = (a) => a.title || '名前のないアルバム';
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(st.friendly(e), 'err'); } };

export async function renderAlbum(c, params) {
  await loadCss();
  const w = h('<div class="mem"></div>'); c.appendChild(w);
  const id = params.id || params.make, album = id ? await st.getAlbum(id) : null;
  if (!album) return renderList(w);
  const photos = await st.photosOf(album.id);
  if (album.pages.length && (album.lay || 1) < LAYOUT) upgrade(w, album, photos, params); else open(w, album, photos, params);
}
const open = (w, album, photos, params) => (params.make || !album.pages.length ? renderMake(w, album, photos) : renderView(w, album, photos, Number(params.p) || 0));
// 似た写真に印を付けて保存する（写真は消さない）
async function mark(photos, onTick) { for (const p of await markSimilar(photos, st.loadThumb, onTick)) await st.savePhoto(p); }
// 前の版で作ったアルバムを、新しい配置に直す。書いた文は残り、1つ前の配置に戻せる
async function upgrade(w, album, photos, params) {
  w.innerHTML = '<div class="mem-prog" data-keep role="status" style="margin-top:30px"><b>新しい配置に直しています</b><div><i></i></div><small>写真はそのまま残ります。前の配置にも戻せます。</small></div>';
  try {
    await mark(photos, (d, t) => { const i = w.querySelector('.mem-prog i'); if (i) i.style.width = `${(d / t) * 100}%`; });
    rebuild(album, photos, album.seed || 1); await st.saveAlbum(album);
    const n = selectPhotos(photos).out.length; if (w.isConnected) toast(`新しい配置にしました${n ? `（似た写真${n}枚を外しました）` : ''}`);
  } catch (e) { console.error(e); toast(st.friendly(e), 'err'); }
  w.innerHTML = ''; open(w, album, photos, params);
}

// ---------- 一覧 ----------
async function renderList(w) {
  let albums = await st.listAlbums();
  const u = await st.usage(), job = st.currentJob();
  // 何も入れずに閉じた作りかけは片付ける
  for (const a of albums.filter((x) => !x.pages.length && !x.title && !x.place && !u.by[x.id] && job?.albumId !== x.id)) { await st.deleteAlbum(a.id); albums = albums.filter((x) => x !== a); }
  w.innerHTML = `<header class="mem-top"><h1>思い出アルバム</h1><p>MEMORIES｜大切な瞬間を、一冊の思い出に。</p></header>
    <button class="mb mb-main mem-new">新しいアルバムを作る</button><div class="mem-shelf"></div><div class="mem-foot"></div>`;
  w.querySelector('.mem-new').onclick = guard(async () => { const a = await st.newAlbum(); go(`make=${a.id}`); });
  const shelf = w.querySelector('.mem-shelf');
  if (!albums.length) shelf.replaceWith(h('<p class="mem-empty">写真をまとめて選ぶと、表紙とページが自動でできあがります。</p>'));
  for (const a of albums) {
    const n = u.by[a.id]?.count || 0, done = a.pages.length > 0;
    const b = h(`<button class="mem-book"><span class="cov">${done ? '<canvas></canvas>' : `<i>${I.photo}</i>`}</span><b>${esc(titleOf(a))}</b><small>${done ? esc(dateLabel(a.dateFrom, a.dateTo) || `${n}枚`) : `作成中・${n}枚`}</small></button>`);
    b.onclick = () => go(`${done ? 'id' : 'make'}=${a.id}`); shelf.appendChild(b);
    if (done) drawCover(b.querySelector('canvas'), a, 340);
  }
  const foot = w.querySelector('.mem-foot');
  foot.innerHTML = `<h2>容量とバックアップ</h2><p>アルバムの写真：<b>${st.fmtBytes(u.bytes)}</b>${u.quota ? `（アプリ全体の使用量 約${st.fmtBytes(u.used)}、上限の目安 ${st.fmtBytes(u.quota)}）` : ''}</p>
    <p>写真はこの端末の中だけに保存し、外へは送りません。端末の同期とマイページのバックアップには入らないので、ここで別にバックアップしてください。</p>
    <div class="mem-btns">${albums.length ? '<button class="mb" data-a="out">バックアップを書き出す</button>' : ''}<label class="mb">バックアップから復元<input type="file" hidden></label></div>`;
  foot.querySelector('[data-a=out]')?.addEventListener('click', () => backupDialog());
  foot.querySelector('input').onchange = guard(async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f && await restoreDialog(f)) { w.innerHTML = ''; renderList(w); } });
}
async function drawCover(cv, a, px) {
  await loadFonts();
  const page = a.pages[0], imgs = new Map();
  for (const it of page.items) if (it.type === 'photo') imgs.set(it.photoId, await st.loadImage(it.photoId));
  cv.width = px; cv.height = Math.round(px * PH / PW); drawPage(cv.getContext('2d'), page, px, (id) => imgs.get(id));
}

// ---------- 作成 ----------
function renderMake(w, album, photos0) {
  let photos = photos0, timer = null;
  const had = album.pages.length > 0, old = { title: album.title, place: album.place, from: album.dateFrom, to: album.dateTo };
  w.innerHTML = `<div class="mem-bar"><button class="mb-ic" data-a="back" aria-label="戻る">${I.back}</button><b>${had ? '写真と情報' : '新しいアルバム'}</b></div>
    <section class="mem-pick"></section><section class="mem-form">
    <label class="mf"><span>アルバム名</span><input name="title" maxlength="40" placeholder="例：宮崎旅行" value="${esc(album.title)}"></label><div class="mem-chips" data-c="title"></div>
    <div class="mf"><span>日付<small data-c="dn"></small></span><div class="mf-dates"><input type="date" name="from" aria-label="始まりの日" value="${album.dateFrom || ''}"><i>〜</i><input type="date" name="to" aria-label="終わりの日" value="${album.dateTo || ''}"></div></div>
    <label class="mf"><span>場所</span><input name="place" maxlength="40" placeholder="入力した時だけ載ります" value="${esc(album.place)}"></label></section>
    <div class="mem-act"></div>`;
  const pick = w.querySelector('.mem-pick'), act = w.querySelector('.mem-act'), f = (n) => w.querySelector(`[name=${n}]`);
  const save = () => { clearTimeout(timer); timer = null; return st.saveAlbum(album).catch((e) => toast(st.friendly(e), 'err')); };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 400); };
  const leave = async (q) => { if (timer) await save(); go(q); };
  w.querySelector('[data-a=back]').onclick = () => leave(had ? `id=${album.id}` : '');
  f('title').oninput = (e) => { album.title = e.target.value.trim(); chips(); later(); };
  f('place').oninput = (e) => { album.place = e.target.value.trim(); chips(); later(); };
  for (const [n, k] of [['from', 'dateFrom'], ['to', 'dateTo']]) f(n).onchange = (e) => { album[k] = e.target.value || null; album.dateSource = 'user'; if (album.dateFrom && album.dateTo && album.dateFrom > album.dateTo) { [album.dateFrom, album.dateTo] = [album.dateTo, album.dateFrom]; } showDates(); later(); };
  const showDates = () => { f('from').value = album.dateFrom || ''; f('to').value = album.dateTo || ''; w.querySelector('[data-c=dn]').textContent = album.dateSource === 'photo' ? '写真の撮影日から' : ''; };
  function chips() { // 題名の候補。タップした時だけ入る
    const y = (album.dateFrom || '').slice(0, 4), l = [album.place && `${album.place}の思い出`, y && `${y}年の思い出`, '旅の記録', '忘れたくない時間', '最高の休日'].filter((x) => x && x !== album.title).slice(0, 4);
    const box = w.querySelector('[data-c=title]'); box.innerHTML = album.title ? '' : `<small>候補</small>${l.map((x) => `<button>${esc(x)}</button>`).join('')}`;
    box.querySelectorAll('button').forEach((b) => { b.onclick = () => { album.title = b.textContent; f('title').value = album.title; chips(); later(); }; });
  }
  function drawPick() {
    const job = st.currentJob(), mine = job?.albumId === album.id;
    if (mine) {
      job.onTick = tick; pick.innerHTML = '<div class="mem-prog" data-keep role="status"><b></b><div><i></i></div><small>読み込んだ分から保存しています。このまま画面を開いておいてください。</small></div>'; tick(job);
    } else {
      const { use, out } = selectPhotos(photos), nod = use.filter((p) => !p.takenAt).length, dayN = new Set(use.map(photoDay).filter(Boolean)).size;
      pick.innerHTML = `<label class="mb ${photos.length ? '' : 'mb-main big'}">${photos.length ? '写真を追加' : '写真をまとめて選ぶ'}<input type="file" accept="image/*" multiple hidden></label>
        ${photos.length ? `<p class="mem-sum"><b>使う写真 ${use.length}枚</b>${dayN ? `・${dayN}日分` : ''}${nod ? `・撮影日の記録なし ${nod}枚（最後に並べます）` : ''}</p><div class="mem-grid" data-g="use"></div>` : '<p class="mem-sum">選んだ写真は撮影した順に並びます。似た写真は、良さそうな1枚だけを使います。</p>'}
        ${out.length ? `<p class="mem-sum mem-out"><b>外した写真 ${out.length}枚</b>　似ている写真などです。タップすると戻せます。</p><div class="mem-grid" data-g="out"></div><button class="mem-link" data-a="purge">外した写真をアプリから消して容量を空ける</button>` : ''}`;
      const pg = pick.querySelector('[data-a=purge]'); if (pg) pg.onclick = guard(() => drop(out));
      const cell = (p, box, used) => {
        const when = p.takenAt ? jpDateFull(dayOf(p.takenAt)) : '撮影日の記録なし';
        const el = h(`<div class="mt ${used ? '' : 'off'}"><img src="${st.thumbUrl(p)}" alt="${esc(when)}の写真" loading="lazy">${used ? `<button class="rm" aria-label="アルバムから外す">${I.x}</button>` : '<button class="put" aria-label="この写真をアルバムに戻す"><span>戻す</span></button>'}</div>`);
        el.querySelector('button').onclick = guard(() => choose(p, !used));
        box.appendChild(el);
      };
      for (const [k, l] of [['use', use], ['out', out]]) { const g = pick.querySelector(`[data-g=${k}]`); if (g) for (const p of sortPhotos(l)) cell(p, g, k === 'use'); }
      pick.querySelector('input').onchange = (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) add(files); };
    }
    act.innerHTML = '';
    if (mine) return;
    const { use } = selectPhotos(photos); if (!use.length) return;
    const units = paginate(use), sp = units.filter((x) => x.length > 1).length, si = units.length - sp;
    if (had) {
      const keep = h('<button class="mb">配置はそのままで、名前・日付・場所だけ反映</button>'); keep.onclick = guard(async () => { applyInfo(album, photos, old); await save(); go(`id=${album.id}`); }); act.appendChild(keep);
    }
    const mk = h(`<button class="mb mb-main big">${had ? '自動で作り直す' : '自動作成'}</button>`); mk.onclick = guard(make);
    act.append(mk, h(`<p class="mem-sum">表紙${sp ? `・見開き${sp}` : ''}${si ? `・片ページ${si}` : ''} になります。あとから自由に直せます。</p>`));
  }
  function tick(j) { const b = pick.querySelector('.mem-prog'); if (!b) return; b.querySelector('b').textContent = `写真を読み込み中　${j.done} / ${j.total}枚`; b.querySelector('i').style.width = `${(j.done / j.total) * 100}%`; }
  async function add(files) {
    const p = st.addPhotos(album.id, files); p.catch((e) => toast(st.friendly(e), 'err')); drawPick();
    const j = await p.catch(() => null);
    await refresh(); if (!j) return;
    if (j.error) toast(`${j.done}枚まで読み込みました。${j.error}`, 'err');
    else if (j.failed.length) toast(`${j.failed.length}枚は開けませんでした`, 'err');
  }
  async function refresh() {
    photos = await st.photosOf(album.id);
    if (photos.length) { act.innerHTML = ''; pick.innerHTML = '<div class="mem-prog" data-keep role="status"><b>似た写真を調べています</b><div><i></i></div></div>'; await mark(photos, (d, t) => { const i = pick.querySelector('.mem-prog i'); if (i) i.style.width = `${(d / t) * 100}%`; }); }
    if (album.dateSource !== 'user') { const r = dateRange(photos); album.dateFrom = r.from; album.dateTo = r.to; album.dateSource = r.from ? 'photo' : null; }
    showDates(); chips(); drawPick(); await save();
  }
  async function choose(p, on) { // 使う・使わない。外す時は、似た写真が代わりに入ってこないようにまとめて外す
    const l = on ? [p] : photos.filter((q) => q === p || (p.sim && q.sim === p.sim && q.keep == null));
    for (const q of l) { q.keep = on; await st.savePhoto(q); }
    drawPick();
  }
  async function drop(l) {
    if (!(await confirmDialog('外した写真を消す', `外した写真${l.length}枚を、アプリの中から消します。元に戻せません。iPhoneの写真アプリの写真は消えません。`, '消す'))) return;
    const ids = new Set(l.map((p) => p.id));
    for (const id of ids) await st.removePhoto(id);
    for (const pg of [...album.pages, ...(album.prev?.pages || [])]) pg.items = pg.items.filter((i) => !ids.has(i.photoId));
    if (ids.has(album.coverPhotoId)) album.coverPhotoId = null;
    await refresh();
  }
  async function make() {
    if (had && album.edited && !(await confirmDialog('自動で作り直す', '直した配置や追加した飾り・文字は新しい配置に置き換わります。紙に書いた文は残ります。1つ前の配置に戻すこともできます。', '作り直す'))) return;
    act.innerHTML = '<div class="mem-prog" data-keep role="status"><b>アルバムを作っています…</b></div>';
    await new Promise((r) => setTimeout(r, 30));
    rebuild(album, photos, album.seed); await save(); go(`id=${album.id}`);
  }
  showDates(); chips(); drawPick();
  // 別の画面へ行って戻ってきた時：読み込みの続きを待つ
  const j = st.currentJob();
  if (j?.albumId === album.id) { const t = setInterval(() => { if (!w.isConnected) return clearInterval(t); if (st.currentJob() !== j) { clearInterval(t); refresh(); } }, 500); }
}
function rebuild(album, photos, seed) {
  if (album.pages.length) album.prev = { pages: album.pages, seed: album.seed, edited: !!album.edited };
  album.seed = seed; album.pages = buildAlbum(album, photos, seed); album.edited = false; album.status = 'done'; album.lay = LAYOUT;
}
const coverPhotoOf = (album, photos) => photos.find((p) => p.id === (album.coverPhotoId || album.pages[0]?.items.find((i) => i.type === 'photo')?.photoId)) || coverCandidates(selectPhotos(photos).use)[0];
function applyInfo(album, photos, old) {
  if (!album.edited) album.pages[0] = coverPage(album, coverPhotoOf(album, photos), album.seed, selectPhotos(photos).use);
  else for (const [role, text] of [['title', album.title], ['date', dateLabel(album.dateFrom, album.dateTo)], ['place', album.place]]) { const it = album.pages[0].items.find((i) => i.role === role); if (it) it.text = text; }
  if (old.place !== album.place) for (const p of album.pages.slice(1)) for (const it of p.items) {
    if (it.role === 'place' && it.text === old.place) it.text = album.place;
    if (it.type === 'ticket' && (it.place || '') === (old.place || '')) it.place = album.place;
  }
}

// ---------- 見る ----------
function renderView(w, album, photos, start) {
  const KEY = 'albumView'; let mode = localStorage.getItem(KEY) || (window.innerWidth >= 700 ? 'spread' : 'page'), cur = 0, W = 0, slides = [], io = null, gen = 0;
  w.classList.add('mem-view');
  w.innerHTML = `<div class="mem-bar"><button class="mb-ic" data-a="back" aria-label="一覧へ">${I.back}</button><b>${esc(titleOf(album))}</b><div class="mem-seg"><button data-m="page">1ページ</button><button data-m="spread">見開き</button></div></div>
    <div class="mem-stage" tabindex="0" aria-label="アルバムのページ"></div>
    <div class="mem-nav"><button class="mb-ic" data-a="prev" aria-label="前のページ">${I.back}</button><span></span><button class="mb-ic" data-a="next" aria-label="次のページ">${I.next}</button></div>
    <div class="mem-tools"><button data-a="edit">${I.edit}<span>編集</span></button><button data-a="shuffle">${I.shuffle}<span>別の配置</span></button><button data-a="cover">${I.cover}<span>表紙</span></button><button data-a="info">${I.info}<span>写真・情報</span></button><button data-a="share">${I.share}<span>書き出し</span></button></div>
    <div class="mem-sub"></div>`;
  const stage = w.querySelector('.mem-stage'), $ = (a) => w.querySelector(`[data-a=${a}]`);
  const pageAt = () => slides[cur]?.pages[0] ?? 0;
  function layout(goPage) {
    W = stage.clientWidth; if (!W) return;
    gen++; io?.disconnect(); stage.innerHTML = '';
    w.querySelectorAll('[data-m]').forEach((b) => b.classList.toggle('on', b.dataset.m === mode));
    let i = 0; slides = (mode === 'spread' ? unitsOf(album.pages) : album.pages.map((p) => [p])).map((u) => ({ pages: u.map(() => i++) }));
    const H = Math.max(300, window.innerHeight - 330), two = mode === 'spread', pw = Math.floor(Math.min((W - 28) / (two ? 2 : 1), H * PW / PH, 620));
    io = new IntersectionObserver((es) => es.forEach((e) => { const s = slides[Number(e.target.dataset.i)]; if (e.isIntersecting) paint(s); else if (s.cv) { s.cv.width = s.cv.height = 0; s.drawn = false; } }), { root: stage, rootMargin: '0px 100% 0px 100%' });
    slides.forEach((s, n) => {
      const el = h(`<div class="ms" data-i="${n}"><canvas role="img" aria-label="${n === 0 ? '表紙' : `${n}ページ目`}"></canvas></div>`);
      s.cv = el.firstChild; s.pw = pw; s.cv.style.width = `${pw * s.pages.length}px`; s.cv.style.height = `${pw * PH / PW}px`;
      s.cv.onclick = (e) => tap(s, e); stage.appendChild(el);
    });
    cur = Math.max(0, slides.findIndex((s) => s.pages.includes(goPage))); stage.scrollLeft = cur * W; slides.forEach((s, n) => io.observe(stage.children[n])); count();
  }
  async function paint(s) {
    if (s.drawn) return; s.drawn = true; const G = gen;
    await loadFonts();
    const ps = s.pages.map((i) => album.pages[i]), imgs = new Map(), dpr = Math.min(3, window.devicePixelRatio || 1), px = Math.round(s.pw * dpr);
    await Promise.all(ps.flatMap((p) => p.items).filter((i) => i.type === 'photo').map(async (i) => imgs.set(i.photoId, await st.loadImage(i.photoId))));
    if (G !== gen || !s.drawn) return;
    s.cv.width = px * ps.length; s.cv.height = Math.round(px * PH / PW);
    ps.forEach((p, n) => drawPage(s.cv.getContext('2d'), p, px, (id) => imgs.get(id), n * px));
  }
  const count = () => { w.querySelector('.mem-nav span').textContent = cur === 0 ? '表紙' : `${cur} / ${slides.length - 1}`; $('prev').disabled = cur === 0; $('next').disabled = cur >= slides.length - 1; };
  const move = (n) => { cur = Math.max(0, Math.min(slides.length - 1, n)); stage.scrollTo({ left: cur * W, behavior: 'smooth' }); count(); };
  stage.addEventListener('scroll', () => { if (!W) return; const n = Math.round(stage.scrollLeft / W); if (n !== cur && slides[n]) { cur = n; count(); } }, { passive: true });
  stage.onkeydown = (e) => { if (e.key === 'ArrowRight') move(cur + 1); else if (e.key === 'ArrowLeft') move(cur - 1); else return; e.preventDefault(); };
  $('prev').onclick = () => move(cur - 1); $('next').onclick = () => move(cur + 1);
  w.querySelectorAll('[data-m]').forEach((b) => { b.onclick = () => { const p = pageAt(); mode = b.dataset.m; localStorage.setItem(KEY, mode); layout(p); }; });
  new ResizeObserver(() => { if (stage.clientWidth && stage.clientWidth !== W) layout(W ? pageAt() : start); }).observe(stage);
  const again = async () => { const p = Math.min(pageAt(), album.pages.length - 1); await st.saveAlbum(album); layout(p); sub(); };

  // 紙をタップしたら、その場で文を書ける
  async function tap(s, e) {
    const r = s.cv.getBoundingClientRect(), x = (e.clientX - r.left) / s.pw * PW, y = (e.clientY - r.top) / s.pw * PW, page = album.pages[s.pages[Math.floor(x / PW)] ?? s.pages[0]], lx = x % PW;
    const it = page.items.find((i) => i.type === 'note' && lx > i.x && lx < i.x + i.w && y > i.y && y < i.y + i.h);
    if (it && await noteDialog(it)) guard(again)();
  }
  const edit = guard(async () => {
    const { openEditor } = await import('./albumEdit.js'), i = pageAt();
    const cv0 = album.pages[0].items.filter((x) => x.type === 'photo').map((x) => x.photoId).join();
    await openEditor({ album, photos, pageIndex: i, onClose: guard(async () => {
      const cvs = album.pages[0].items.filter((x) => x.type === 'photo').map((x) => x.photoId);
      if (cvs.length && cvs.join() !== cv0) album.coverPhotoId = cvs[0]; // 編集で表紙の写真を替えたら、作り直した時もそれを使う
      w.querySelector('.mem-bar b').textContent = titleOf(album); await again();
    }) });
  });
  $('back').onclick = () => go(''); $('edit').onclick = edit; $('info').onclick = () => go(`make=${album.id}`);
  $('shuffle').onclick = guard(async () => {
    if (album.edited && !(await confirmDialog('別の配置にする', '直した配置や追加した飾り・文字は新しい配置に置き換わります。紙に書いた文は残ります。1つ前の配置に戻すこともできます。', '配置を変える'))) return;
    rebuild(album, photos, (album.seed || 1) + 1); await again(); toast('別の配置にしました');
  });
  $('cover').onclick = guard(async () => { if (await coverDialog(album, photos)) { cur = 0; await again(); layout(0); } });
  $('share').onclick = () => exportDialog(album, photos, slides[cur].pages);
  function sub() {
    const el = w.querySelector('.mem-sub'); el.innerHTML = `${album.prev ? '<button class="mem-link" data-a="undo">1つ前の配置に戻す</button>' : ''}<button class="mem-link" data-a="del">アルバムを削除</button>`;
    const un = el.querySelector('[data-a=undo]');
    if (un) un.onclick = guard(async () => {
      const now = { pages: album.pages, seed: album.seed, edited: !!album.edited }, ids = new Set(photos.map((p) => p.id));
      album.pages = album.prev.pages; album.seed = album.prev.seed; album.edited = album.prev.edited; album.prev = now;
      for (const p of album.pages) p.items = p.items.filter((i) => i.type !== 'photo' || ids.has(i.photoId)); // その後に外した写真は戻さない
      await again(); toast('1つ前の配置に戻しました');
    });
    el.querySelector('[data-a=del]').onclick = guard(async () => {
      if (!(await confirmDialog('アルバムを削除', `「${titleOf(album)}」と、アプリの中に保存した写真${photos.length}枚を消します。元に戻せません。iPhoneの写真アプリの写真は消えません。`))) return;
      await st.deleteAlbum(album.id); photos.forEach((p) => st.dropImage(p.id)); toast('削除しました'); go('');
    });
  }
  sub();
}

// ---------- 紙に書く ----------
const PHRASES = ['この景色、忘れたくない。', 'また来たい場所。', '最高の時間だった。', '何気ない一日が、一番の思い出。'];
async function noteDialog(it) {
  const body = h(`<div><div class="field"><textarea rows="3" maxlength="120" placeholder="ひとこと書く">${esc(it.text)}</textarea></div><div class="mem-chips"><small>候補（タップで入ります）</small>${PHRASES.map((p) => `<button type="button">${p}</button>`).join('')}</div></div>`), t = body.querySelector('textarea');
  body.querySelectorAll('button').forEach((b) => { b.onclick = () => { t.value = b.textContent; }; });
  const r = await modal({ title: 'ひとこと', body, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true }] });
  const v = t.value.trim(); if (!r || v === it.text) return false; it.text = v; return true;
}

// ---------- 表紙を選ぶ ----------
async function coverDialog(album, photos) {
  const { use, out } = selectPhotos(photos); let style = album.coverStyle, photo = coverPhotoOf(album, photos);
  const body = h(`<div class="mem-cover"><div class="mc-row"></div><p class="muted small">写真（良さそうな順。自動の候補です）</p><div class="mem-grid"></div>${album.edited ? '<p class="muted small">表紙に加えた編集は、新しい表紙に置き換わります。</p>' : ''}</div>`), row = body.querySelector('.mc-row'), grid = body.querySelector('.mem-grid');
  await loadFonts();
  const draw = async () => {
    const pg = coverPage(album, photo, album.seed, use), imgs = new Map(); for (const i of pg.items) if (i.type === 'photo') imgs.set(i.photoId, await st.loadImage(i.photoId));
    row.querySelectorAll('button').forEach((b) => { const cv = b.querySelector('canvas'), px = 220; cv.width = px; cv.height = px * PH / PW; drawPage(cv.getContext('2d'), coverPage({ ...album, coverStyle: b.dataset.s }, photo, album.seed, use), px, (id) => imgs.get(id)); b.classList.toggle('on', b.dataset.s === style); });
    grid.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.p === photo.id));
  };
  for (const c of COVERS) { const b = h(`<button type="button" data-s="${c.id}"><canvas></canvas><small>${c.name}</small></button>`); b.onclick = () => { style = c.id; draw(); }; row.appendChild(b); }
  for (const p of [...coverCandidates(use), ...coverCandidates(out)]) { const b = h(`<button type="button" class="mt" data-p="${p.id}"><img src="${st.thumbUrl(p)}" alt="表紙にする写真" loading="lazy"></button>`); b.onclick = () => { photo = p; draw(); }; grid.appendChild(b); }
  draw();
  const r = await modal({ title: '表紙を選ぶ', body, actions: [{ label: 'キャンセル', value: false }, { label: 'この表紙にする', cls: 'btn-primary', value: true }] });
  if (!r) return false;
  album.coverStyle = style; album.coverPhotoId = photo.id; album.pages[0] = coverPage(album, photo, album.seed, use); return true;
}

// ---------- 書き出し・バックアップ ----------
// iPhone の共有メニューは、タップした直後にしか開けない。先にファイルを作り、できてから「共有・保存」を押してもらう
async function runExport(title, options, work, done = '') {
  const ex = await import('../albumExport.js');
  const body = h(`<div class="mem-export">${options.map(([v, l, s]) => `<button type="button" class="mx" data-v="${v}"><b>${l}</b><small>${s}</small></button>`).join('')}</div>`);
  let alive = true;
  const p = modal({ title, body, actions: [{ label: '閉じる', value: null }] }).then(() => { alive = false; });
  body.querySelectorAll('[data-v]').forEach((b) => { b.onclick = async () => {
    body.innerHTML = '<div class="mem-prog" data-keep role="status"><b>準備しています…</b><div><i></i></div></div>';
    try {
      const out = await work(ex, b.dataset.v, (t) => { const q = body.querySelector('.mem-prog'); if (q) { q.querySelector('b').textContent = `${t.label || '作成中'}　${t.done} / ${t.total}`; q.querySelector('i').style.width = `${t.total ? (t.done / t.total) * 100 : 0}%`; } });
      if (!alive) return;
      const files = [].concat(out), size = files.reduce((s, f) => s + f.size, 0);
      body.innerHTML = `<p class="muted small">できました（${files.length > 1 ? `${files.length}枚・` : ''}${st.fmtBytes(size)}）。${done}</p><button type="button" class="btn btn-primary" style="width:100%">共有・保存する</button>`;
      body.querySelector('button').onclick = async () => { try { const r = await ex.shareFiles(files, files[0].name); if (r === 'downloaded') toast('保存しました'); } catch (e) { toast(st.friendly(e), 'err'); } };
    } catch (e) { console.error(e); if (alive) body.innerHTML = `<p class="red">${esc(st.friendly(e))}</p>`; }
  }; });
  return p;
}
const exportDialog = (album, photos, pages) => runExport('書き出し', [
  ['pdf', 'PDF（見る用）', '表紙から順に、見開きのまま1冊に'], ['print', 'PDF（印刷用）', '1ページずつ。左右が見開きになる順番'],
  ['jpeg', 'JPEG（全部のページ）', '写真アプリに保存・送るのに向いた大きさ'], ['one', 'JPEG（今のページだけ）', '表示中のページを1枚の画像に'], ['png', 'PNG（全部のページ）', '高画質。容量は大きめ'],
], (ex, v, tick) => (v === 'pdf' || v === 'print' ? ex.exportPdf(album, photos, { layout: v === 'print' ? 'print' : 'spread' }, tick)
  : ex.exportImages(album, photos, { format: v === 'png' ? 'png' : 'jpeg', spread: true, pages: v === 'one' ? pages : null }, tick)), '共有メニューから写真アプリや「ファイル」に保存できます。');
const backupDialog = () => runExport('アルバムのバックアップ', [
  ['full', '元の写真も含める', 'おすすめ。端末を替えても、そのまま戻せます'], ['light', '表示用の写真だけ', '容量は小さめ。元の画質には戻せません'],
], (ex, v, tick) => ex.exportBackup(null, { originals: v === 'full' }, tick), '「ファイル」やiCloud Driveに保存してください。');
async function restoreDialog(file) {
  const ex = await import('../albumExport.js'), b = await ex.readBackup(file);
  if (!(await confirmDialog('アルバムを復元', `${b.albums.length}冊・写真${b.photos}枚（${st.fmtBytes(b.bytes)}）を戻します。端末にあるアルバムは消えません。${b.originals ? '' : 'このバックアップに元の写真は入っていません。'}`, '復元する'))) return false;
  const body = h('<div class="mem-prog" data-keep role="status"><b>復元しています…</b><div><i></i></div></div>'), wrap = h('<div class="mem-wait"></div>'); wrap.appendChild(body); document.body.appendChild(wrap);
  try { const r = await ex.importBackup(file, (t) => { body.querySelector('b').textContent = `復元しています　${t.done} / ${t.total}`; body.querySelector('i').style.width = `${t.total ? (t.done / t.total) * 100 : 0}%`; }); toast(`アルバム${r.albums}冊・写真${r.photos}枚を復元しました`); return true; } finally { wrap.remove(); }
}
