// 自己投資 — 思考・自己成長の「Audible」タブ（#mind?tab=audible）
// 作品の登録・作品別の起動（計測開始）・計測中の確定・聴取時間の集計・聴取履歴・設定
import { GENRES, STATUS, BASIS_LABEL, addBook, saveBook, removeBook, learningRows, sumMinutes, updateLearning, removeLearning } from '../books.js';
import { parseShared, launchUrl, LAUNCH, prefs, savePrefs, getTimer, startTimer, finishDialog, elapsedSec, audibleBooks, minutesLabel as hm, clearTimer } from '../audible.js';
import { h, esc, today, addDays, weekStart, jpDate, modal, toast, confirmDialog } from '../util.js';

function style() {
  if (document.getElementById('aud-style')) return;
  const s = document.createElement('style');
  s.id = 'aud-style';
  s.textContent = `
  .aud-books { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
  @container main (max-width: 520px) { .aud-books { grid-template-columns: minmax(0, 1fr); } }
  .aud-book { display: flex; gap: 12px; align-items: stretch; background: var(--card-solid); border: 1px solid var(--line); border-radius: 14px; padding: 12px; min-width: 0; }
  .aud-book.on { border-color: var(--accent); background: rgba(120,189,232,.08); }
  .aud-cover { flex: 0 0 64px; width: 64px; height: 64px; border-radius: 10px; background: var(--card-sub); border: 1px solid var(--line); object-fit: cover; display: flex; align-items: center; justify-content: center; color: var(--dim); font-size: 12px; overflow: hidden; }
  .aud-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
  .aud-info .t { font-weight: 700; overflow-wrap: anywhere; line-height: 1.35; }
  .aud-info .s { color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
  .aud-info .acts { display: flex; gap: 8px; margin-top: auto; padding-top: 6px; flex-wrap: wrap; }
  .aud-play { text-decoration: none; }
  .aud-sum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
  .aud-sum > div { background: var(--card-sub); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; min-width: 0; }
  .aud-sum span { display: block; font-size: 12px; color: var(--muted); }
  .aud-sum b { font-size: 20px; font-variant-numeric: tabular-nums; color: #fff; white-space: nowrap; }
  .aud-timer { border-color: var(--accent) !important; }
  .aud-timer .big { font-size: 30px; font-weight: 800; font-variant-numeric: tabular-nums; color: #fff; }
  .aud-steps { margin: 6px 0 0; padding-left: 20px; font-size: 13px; line-height: 1.7; color: var(--muted); }
  .aud-steps code { font-size: 12px; background: var(--card-sub); border: 1px solid var(--line); border-radius: 6px; padding: 1px 5px; overflow-wrap: anywhere; color: var(--text); }
  `;
  document.head.appendChild(s);
}

let tick = null;
export async function renderAudibleTab(c, re) {
  style();
  clearInterval(tick);
  const [books, logs, p] = await Promise.all([audibleBooks(), learningRows({ source: 'audible' }), prefs()]);
  const timer = getTimer();
  const t = today(), ws = weekStart(t), month = t.slice(0, 7);

  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary" data-a="add">＋ 作品を追加</button><button class="btn" data-a="clip">クリップボードから追加</button></div>`);
  head.querySelector('[data-a=add]').onclick = () => addForm('', re);
  head.querySelector('[data-a=clip]').onclick = async () => {
    let text = '';
    try { text = await navigator.clipboard.readText(); } catch (_) { toast('クリップボードを読めませんでした。入力欄に貼り付けてください', 'err'); }
    addForm(text, re);
  };
  c.appendChild(head);

  // 計測中
  if (timer) {
    const tc = h(`<div class="card aud-timer" style="margin-bottom:14px"><h2><span>計測中</span><span class="badge badge-est">推定</span></h2>
      <div class="row" style="align-items:center"><div style="flex:1;min-width:0"><div class="t" style="font-weight:700;overflow-wrap:anywhere">${esc(timer.title)}</div><div class="small muted">開始 ${new Date(timer.start).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}</div></div><div class="big" data-el="el"></div></div>
      <div class="row" style="margin-top:10px"><button class="btn btn-primary" data-a="fin">聴き終わった・記録する</button></div></div>`);
    const el = tc.querySelector('[data-el=el]');
    const upd = () => { const s = elapsedSec(timer); el.textContent = `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    upd(); tick = setInterval(() => { if (!document.body.contains(el)) return clearInterval(tick); upd(); }, 1000);
    tc.querySelector('[data-a=fin]').onclick = async () => { const r = await finishDialog(); if (r === 'saved' || r === 'discarded') re(); };
    c.appendChild(tc);
  }

  // 集計（日・週・月）
  const sum = (from, to) => sumMinutes(logs.filter((x) => x.date >= from && x.date <= to));
  const g = h(`<div class="card"><h2><span>聴取時間</span><span class="badge badge-est">推定を含む</span></h2><div class="aud-sum"></div></div>`);
  [['今日', sum(t, t)], ['今週', sum(ws, addDays(ws, 6))], [`${Number(month.slice(5))}月`, sum(`${month}-01`, `${month}-31`)]].forEach(([l, m]) => {
    g.querySelector('.aud-sum').appendChild(h(`<div><span>${l}</span><b>${m ? esc(hm(m)) : '—'}</b></div>`));
  });
  c.appendChild(g);

  // 作品一覧
  const perBook = {};
  for (const x of logs) { const b = (perBook[x.book_id] ||= { min: 0, last: '' }); b.min += x.seconds ? x.seconds / 60 : Number(x.minutes) || 0; if (x.date > b.last) b.last = x.date; }
  const sorted = books.slice().sort((a, b) => String(perBook[b.id]?.last || '').localeCompare(String(perBook[a.id]?.last || '')) || String(b.created_at).localeCompare(String(a.created_at)));
  const lc = h(`<div class="card section-gap"><h2><span>Audibleの作品</span><span class="small muted">${books.length}作品</span></h2><div class="aud-books"></div>
    <p class="small muted" style="margin:10px 0 0">「聴く」を押すと計測が始まり、Audibleが開きます。聴き終わって自己投資に戻ると、聴いた時間の確認が出ます。</p></div>`);
  const grid = lc.querySelector('.aud-books');
  if (!books.length) grid.outerHTML = '<p class="muted small">まだ作品がありません。「＋ 作品を追加」から、Audibleの作品ページのURLを貼り付けて登録できます。</p>';
  for (const b of sorted) {
    const st = perBook[b.id];
    const on = timer && timer.bookId === b.id;
    const card = h(`<div class="aud-book ${on ? 'on' : ''}">
      ${b.cover ? `<img class="aud-cover" src="${esc(b.cover)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.replaceWith(Object.assign(document.createElement('div'),{className:'aud-cover',textContent:'表紙なし'}))">` : '<div class="aud-cover">表紙なし</div>'}
      <div class="aud-info"><div class="t">${esc(b.title)}</div>
        <div class="s">${esc(b.author || '著者未登録')}・${esc(b.genre || 'その他')}・${esc(STATUS[b.status] || '未読')}</div>
        <div class="s">累計 ${st ? esc(hm(st.min)) : '0分'}${st ? `・最後に聴いた日 ${esc(jpDate(st.last))}` : ''}</div>
        <div class="acts"><a class="btn btn-sm btn-primary aud-play" href="${esc(launchUrl(b, p.launch))}" target="_blank" rel="noopener">${on ? '▶ 続きを聴く' : '▶ 聴く'}</a><button class="btn btn-sm" data-a="hist">履歴</button><button class="btn btn-sm btn-ghost" data-a="edit">編集</button></div></div></div>`);
    const a = card.querySelector('.aud-play');
    a.addEventListener('click', (e) => {
      if (!startTimer(b)) { e.preventDefault(); toast('別の作品を計測中です。先に記録してください', 'err'); finishDialog().then((r) => { if (r === 'saved' || r === 'discarded') re(); }); return; }
      setTimeout(re, 300);
    });
    card.querySelector('[data-a=edit]').onclick = () => editForm(b, re);
    card.querySelector('[data-a=hist]').onclick = () => histDialog(b, logs.filter((x) => x.book_id === b.id), re);
    grid.appendChild(card);
  }
  c.appendChild(lc);

  // 聴取履歴（直近30件）
  const recent = logs.slice().sort((a, b) => String(b.started_at || b.date).localeCompare(String(a.started_at || a.date))).slice(0, 30);
  const hc = h(`<div class="card section-gap"><h2><span>聴取履歴</span><span class="small muted">直近${recent.length}件</span></h2><div class="list"></div>
    <p class="small muted" style="margin:8px 0 0">「推定」はAudibleを開いてから戻るまでの経過時間、「本人入力」は確定時や後から直した時間です。この記録は時間管理・生活管理（日報）・学びの集計にそのまま入ります（同じ時間を別の画面で入れ直さないでください）。</p></div>`);
  const ul = hc.querySelector('.list');
  if (!recent.length) ul.innerHTML = '<p class="muted small">まだ記録がありません。</p>';
  for (const x of recent) ul.appendChild(logItem(x, re));
  c.appendChild(hc);

  // 設定・ショートカット
  c.appendChild(settingsCard(p, re));
}

function logItem(x, re) {
  const li = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${esc(jpDate(x.date))}${x.started_at ? ' ' + new Date(x.started_at).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : ''}・<span class="badge ${x.time_basis === 'elapsed' ? 'badge-est' : 'badge-real'}">${esc(BASIS_LABEL[x.time_basis] || '本人入力')}</span></div></div><div class="v">${esc(hm(x.seconds ? x.seconds / 60 : x.minutes))}</div></div>`);
  li.onclick = () => logEdit(x, re);
  return li;
}

async function logEdit(x, re) {
  const body = h(`<div><p style="margin:0 0 10px"><b>${esc(x.title)}</b><br><span class="small muted">${esc(jpDate(x.date))}</span></p>
    <div class="field"><label>時間（分）</label><input type="number" name="min" inputmode="numeric" min="1" max="1440" value="${Math.round(x.seconds ? x.seconds / 60 : x.minutes)}"></div>
    <p class="small err" style="color:var(--danger);margin:0"></p></div>`);
  const r = await modal({ title: '聴取記録を修正', body, actions: [
    { label: '削除', value: 'del', cls: 'btn-danger' }, { label: 'キャンセル', value: null },
    { label: '保存', value: 'ok', cls: 'btn-primary', onClick: async () => {
      const v = Math.round(Number(body.querySelector('input').value));
      if (!(v >= 1 && v <= 1440)) { body.querySelector('.err').textContent = '1〜1440分で入力してください'; return false; }
      if (v !== Math.round(x.seconds ? x.seconds / 60 : x.minutes)) await updateLearning(x, { seconds: v * 60 });
      return true;
    } }] });
  if (r === 'del') { if (await confirmDialog('聴取記録を削除', `${jpDate(x.date)}の「${x.title}」の記録を削除します。各画面の合計からも外れます。`)) { await removeLearning(x); toast('削除しました'); } }
  if (r) re();
}

function histDialog(b, list, re) {
  const body = h('<div><div class="list"></div></div>');
  const ul = body.querySelector('.list');
  const sorted = list.slice().sort((a, c) => String(c.started_at || c.date).localeCompare(String(a.started_at || a.date)));
  if (!sorted.length) ul.innerHTML = '<p class="muted small">まだ記録がありません。</p>';
  sorted.forEach((x) => ul.appendChild(logItem(x, () => { document.querySelector('.modal-wrap')?.remove(); re(); })));
  modal({ title: `${b.title} の履歴（累計 ${hm(sumMinutes(list))}）`, body, actions: [{ label: '閉じる', value: null }] });
}

const genreSel = (v) => `<select name="genre">${GENRES.map((g) => `<option ${g === (v || 'その他') ? 'selected' : ''}>${g}</option>`).join('')}</select>`;

async function addForm(text, re) {
  const body = h(`<div>
    <div class="field"><label>作品ページのURL・ASIN・ショートカットの結果を貼り付け</label><textarea name="src" rows="3" placeholder="例：https://www.audible.co.jp/pd/…/B0XXXXXXXX">${esc(text)}</textarea></div>
    <p class="small muted" data-el="det" style="margin:-4px 0 10px"></p>
    <div class="field"><label>タイトル</label><input name="title"></div>
    <div class="row"><div class="field"><label>著者</label><input name="author"></div><div class="field"><label>ジャンル</label>${genreSel()}</div></div>
    <p class="small err" style="color:var(--danger);margin:0"></p></div>`);
  const f = (n) => body.querySelector(`[name=${n}]`);
  let info = null;
  const detect = () => {
    info = parseShared(f('src').value);
    const det = body.querySelector('[data-el=det]');
    if (!f('src').value.trim()) { det.textContent = ''; return; }
    if (!info) { det.innerHTML = '<span style="color:var(--warn)">ASIN（作品番号）が見つかりません。作品ページのURLを貼り付けてください。</span>'; return; }
    det.textContent = `ASIN ${info.asin} を読み取りました${info.from === 'json' ? '（タイトル・著者・表紙も取得）' : info.title ? '（タイトルはURLからの候補です。必要なら直してください）' : ''}`;
    if (info.title && (!f('title').value || f('title').dataset.auto)) { f('title').value = info.title; f('title').dataset.auto = '1'; }
    if (info.author && !f('author').value) f('author').value = info.author;
  };
  f('src').addEventListener('input', detect);
  f('title').addEventListener('input', () => { delete f('title').dataset.auto; });
  detect();
  await modal({ title: 'Audibleの作品を追加', body, actions: [
    { label: 'キャンセル', value: null },
    { label: '追加', value: 'ok', cls: 'btn-primary', onClick: async () => {
      const err = (m) => { body.querySelector('.err').textContent = m; return false; };
      if (!info) return err('ASIN（作品番号）が入ったURLを貼り付けてください');
      const title = f('title').value.trim();
      if (!title) return err('タイトルを入力してください');
      const { book, created } = await addBook({ source: 'audible', format: 'audible', asin: info.asin, audible_url: info.url || `https://www.audible.co.jp/pd/${info.asin}`, title, author: f('author').value.trim(), genre: f('genre').value, cover: info.cover || null });
      if (!created) {
        // 既に登録済み：空いている項目だけ補う（作品情報の更新）
        const patch = {};
        if (info.cover && !book.cover) patch.cover = info.cover;
        if (info.author && !book.author) patch.author = info.author;
        if (Object.keys(patch).length) { await saveBook({ ...book, ...patch }); toast('登録済みの作品です。足りない情報を補いました'); }
        else toast('この作品は登録済みです');
      } else toast('追加しました');
      re();
      return true;
    } }] });
}

async function editForm(b, re) {
  const body = h(`<div>
    <div class="field"><label>タイトル</label><input name="title" value="${esc(b.title)}"></div>
    <div class="row"><div class="field"><label>著者</label><input name="author" value="${esc(b.author || '')}"></div><div class="field"><label>ジャンル</label>${genreSel(b.genre)}</div></div>
    <div class="row"><div class="field"><label>状態</label><select name="status">${Object.entries(STATUS).map(([k, l]) => `<option value="${k}" ${k === (b.status || 'unread') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="field"><label>ASIN</label><input value="${esc(b.asin || '')}" disabled></div></div>
    <div class="field"><label>表紙の画像URL（任意）</label><input name="cover" value="${esc(b.cover || '')}" placeholder="https://…"></div>
    <p class="small err" style="color:var(--danger);margin:0"></p></div>`);
  const f = (n) => body.querySelector(`[name=${n}]`);
  const r = await modal({ title: '作品を編集', body, actions: [
    { label: '削除', value: 'del', cls: 'btn-danger' }, { label: 'キャンセル', value: null },
    { label: '保存', value: 'ok', cls: 'btn-primary', onClick: async () => {
      const title = f('title').value.trim();
      if (!title) { body.querySelector('.err').textContent = 'タイトルを入力してください'; return false; }
      const cover = f('cover').value.trim();
      if (cover && !/^https:\/\//.test(cover)) { body.querySelector('.err').textContent = '表紙は https:// で始まるURLにしてください'; return false; }
      const status = f('status').value;
      await saveBook({ ...b, title, author: f('author').value.trim(), genre: f('genre').value, status, cover: cover || null, finished_on: status === 'done' ? (b.finished_on || today()) : null });
      toast('保存しました'); return true;
    } }] });
  if (r === 'del') {
    if (await confirmDialog('作品を削除', `「${b.title}」を本棚から外します。これまでの聴取記録は残り、集計にも含まれます。`)) {
      const tm = getTimer(); if (tm && tm.bookId === b.id) clearTimer();
      await removeBook(b); toast('削除しました');
    }
  }
  if (r) re();
}

function settingsCard(p, re) {
  const api = 'https://api.audible.co.jp/1.0/catalog/products/';
  const c = h(`<div class="card section-gap"><h2><span>Audible連携の設定</span></h2>
    <div class="row"><div class="field" style="flex:1 1 100%"><label>「聴く」で開くもの</label><select name="launch">${Object.entries(LAUNCH).map(([k, v]) => `<option value="${k}" ${k === p.launch ? 'selected' : ''}>${v.label}</option>`).join('')}</select></div>
      <div class="field" style="flex:0 1 160px"><label>戻り忘れの上限（分）</label><input type="number" name="cap" inputmode="numeric" min="30" max="720" value="${p.capMin}"></div></div>
    <p class="small muted" data-el="note" style="margin:-4px 0 10px"></p>
    <details><summary class="small" style="cursor:pointer;color:var(--accent)">作品情報（表紙・著者）を自動で取る iOSショートカットの作り方</summary>
      <ol class="aud-steps">
        <li>ショートカットAppで新規作成し、詳細の「共有シートに表示」をオン（受け取る種類：URLとテキスト）。名前は「自己投資に追加」など。</li>
        <li>「テキストを照合」：入力＝ショートカットの入力、パターン＝<code>(?&lt;=/)[A-Z0-9]{10}(?=[/?]|$)</code>（URLの最後の作品番号だけを取り出す）</li>
        <li>「テキスト」：<code>${api}</code> の後ろに照合結果を入れ、続けて <code>?response_groups=product_desc,contributors,media&amp;image_sizes=500</code></li>
        <li>「URLの内容を取得」（入力＝上のテキスト）→「クリップボードにコピー」</li>
        <li>Audibleアプリの作品画面で「共有」→「自己投資に追加」を選ぶ → 自己投資を開いて「クリップボードから追加」→「追加」</li>
      </ol>
      <p class="small muted" style="margin:6px 0 0">Audibleの作品情報（公開されている書誌情報）を取るだけで、Amazonのログインやパスワードは使いません。この取得先はAudibleが公式に公開しているものではないため、将来使えなくなる可能性があります。その場合もURLの貼り付けだけで登録できます。</p>
    </details></div>`);
  const sel = c.querySelector('[name=launch]');
  const note = c.querySelector('[data-el=note]');
  const showNote = () => { note.textContent = LAUNCH[sel.value].note; };
  showNote();
  sel.onchange = async () => { await savePrefs({ ...p, launch: sel.value }); p.launch = sel.value; showNote(); toast('保存しました'); re(); };
  c.querySelector('[name=cap]').onchange = async (e) => { const v = Math.round(Number(e.target.value)); if (v >= 30 && v <= 720) { p.capMin = v; await savePrefs({ ...p }); toast('保存しました'); } };
  return c;
}
