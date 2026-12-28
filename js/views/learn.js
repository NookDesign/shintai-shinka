// 自己投資 — 「今日の学び」の画面（今日の学び／これまで／ニュース）と、ホームのカード
import { h, esc, today, jpDate, toast, groupTabs, dayStamp } from '../util.js';
import { vizHtml, artHtml } from '../learnViz.js';
import { loadLessons, lessonFor, pastLessons, progressMap, saveProgress, loadNews, cachedNews, relatedNews, NEWS_CATS } from '../learn.js';

const TABS = [['today', '今日の学び'], ['past', 'これまで'], ['news', 'ニュース']];
const safeUrl = (u) => (/^https?:\/\//.test(u || '') ? u : '#');
const newsLink = (n) => `<a class="ln-news" href="${esc(safeUrl(n.link))}" target="_blank" rel="noopener noreferrer"><b>${esc(n.title)}</b><small>${esc(n.src)}${n.at ? `・${dayStamp(n.at)}` : ''}</small></a>`;

// 教材の本文。home＝ホームでは図と結論だけ見せて、続きはタップで開く
function lessonEl(x, prog, { home = false, day = today() } = {}) {
  let p = prog[x.id] || {};
  const sec = (t, body) => (body ? `<div class="ln-sec"><h4>${t}</h4><p>${esc(body)}</p></div>` : '');
  const el = h(`<article class="ln">
    <div class="ln-meta"><span class="ln-cat">${esc(x.cat)}</span><span>約3分</span>${x.asOf ? `<span>${esc(x.asOf.replace('-', '年'))}月時点</span>` : ''}</div>
    <h3 class="ln-title">${esc(x.title)}</h3><p class="ln-lead">${esc(x.lead)}</p>
    ${artHtml(x.art)}
    ${home ? '<button type="button" class="btn btn-block ln-open" aria-expanded="false">図解で学ぶ</button>' : ''}
    <div class="ln-body" ${home ? 'hidden' : ''}>
      ${vizHtml(x.visual)}
      <ul class="ln-points">${x.points.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${sec('なぜ大事か', x.why)}${sec('自分に置き換えると', x.you)}
      ${x.quiz ? `<div class="ln-quiz"><h4>確認クイズ</h4><p>${esc(x.quiz.q)}</p>${x.quiz.choices.map((c, i) => `<button type="button" class="btn ln-ch" data-i="${i}">${esc(c)}</button>`).join('')}<p class="ln-ans" role="status"></p></div>` : ''}
      ${x.action ? `<div class="ln-act"><h4>今日の行動</h4><p>${esc(x.action)}</p></div>` : ''}
      ${x.ask ? `<div class="ln-sec ln-ask"><h4>考える問い</h4><p>${esc(x.ask)}</p><textarea rows="2" aria-label="自分の答え" placeholder="自分の答えを書く（書かなくてもよい）"></textarea></div>` : ''}
      <div class="ln-related" hidden></div>
      <p class="ln-src">出典：${(x.src || []).map((s) => `<a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(s.label)}</a>`).join('、')}${x.checked ? `（確認日 ${esc(x.checked)}）` : ''}</p>
      <div class="ln-done"><button type="button" class="btn" data-k="read_at"></button><button type="button" class="btn" data-k="done_at"></button></div>
      <button type="button" class="btn btn-ghost btn-sm ln-fav"></button>
    </div></article>`);
  const paint = () => {
    [['read_at', '学習済み', '学習済みにする'], ['done_at', '実践済み', '行動したら押す']].forEach(([k, on, off]) => { const b = el.querySelector(`[data-k="${k}"]`); b.textContent = p[k] ? `✓ ${on}` : off; b.classList.toggle('on', !!p[k]); b.setAttribute('aria-pressed', String(!!p[k])); });
    const f = el.querySelector('.ln-fav'); f.textContent = p.fav ? '★ お気に入り' : '☆ お気に入りに入れる'; f.setAttribute('aria-pressed', String(!!p.fav));
  };
  const put = async (patch, msg) => { try { p = await saveProgress(x.id, patch) || { ...p, ...patch }; paint(); if (msg) toast(msg); } catch (e) { console.error(e); toast('保存できませんでした。もう一度押してください', 'err'); } };
  el.querySelectorAll('.ln-done [data-k]').forEach((b) => { b.onclick = () => { const k = b.dataset.k, on = !p[k]; put({ [k]: on ? new Date().toISOString() : null, title: x.title, cat: x.cat, day }, on ? (k === 'read_at' ? '学習済みにしました' : '実践済みにしました') : '取り消しました'); }; });
  el.querySelector('.ln-fav').onclick = () => put({ fav: !p.fav, title: x.title, cat: x.cat });
  const ta = el.querySelector('.ln-ask textarea');
  if (ta) { ta.value = p.note || ''; ta.onchange = () => put({ note: ta.value.trim(), title: x.title, cat: x.cat }, '答えを保存しました'); }
  el.querySelectorAll('.ln-ch').forEach((b) => { b.onclick = () => {
    const i = Number(b.dataset.i), ok = i === x.quiz.a;
    el.querySelectorAll('.ln-ch').forEach((c, j) => { c.disabled = true; c.classList.toggle('ok', j === x.quiz.a); c.classList.toggle('ng', j === i && !ok); });
    const a = el.querySelector('.ln-ans'); a.textContent = `${ok ? '正解。' : `正解は「${x.quiz.choices[x.quiz.a]}」。`}${x.quiz.why || ''}`; a.className = `ln-ans ${ok ? 'ok' : 'ng'}`;
  }; });
  const open = el.querySelector('.ln-open');
  if (open) open.onclick = () => { const b = el.querySelector('.ln-body'); b.hidden = !b.hidden; open.setAttribute('aria-expanded', String(!b.hidden)); open.textContent = b.hidden ? '図解で学ぶ' : '閉じる'; };
  paint();
  // その日の関連ニュース：届いてから差し込む（本文の表示は待たせない）
  const rel = (v) => { const n = relatedNews(x, v?.items || []), box = el.querySelector('.ln-related'); if (n) { box.innerHTML = `<h4>関係する今のニュース</h4>${newsLink(n)}`; box.hidden = false; } };
  if (day === today()) { rel(cachedNews()); loadNews().then(rel).catch(() => {}); }
  return el;
}

// ホームのカード（1日1つ）
export async function homeLearnCard() {
  const el = h('<div class="card full home-learn"><h2><span>今日の学び</span><a class="small" href="#learn">すべて見る ›</a></h2></div>');
  try {
    const [data, prog] = await Promise.all([loadLessons(), progressMap()]), x = lessonFor(data, today());
    el.appendChild(x ? lessonEl(x, prog, { home: true }) : h('<p class="muted small">教材がまだありません。</p>'));
  } catch (e) { console.warn(e); el.appendChild(h('<p class="muted small">学びを読み込めませんでした。通信できる場所で開き直してください。</p>')); }
  return el;
}

export async function renderLearn(c, params = {}) {
  const tab = TABS.some(([k]) => k === params.tab) ? params.tab : 'today';
  c.appendChild(groupTabs(TABS, tab, '#learn'));
  if (tab === 'news') return newsTab(c);
  const [data, prog] = await Promise.all([loadLessons(), progressMap()]);
  const past = pastLessons(data);
  if (tab === 'today') {
    const hit = params.id && past.find((p) => p.lesson.id === params.id), day = hit?.day || today(), x = hit?.lesson || lessonFor(data, today());
    if (!x) { c.appendChild(h('<div class="card"><p class="muted">教材がまだありません。</p></div>')); return; }
    const card = h(`<div class="card full"><h2><span>${jpDate(day)}の学び</span></h2></div>`);
    card.appendChild(lessonEl(x, prog, { day })); c.appendChild(card);
    return;
  }
  const n = (k) => past.filter((p) => prog[p.lesson.id]?.[k]).length, read = n('read_at'), did = n('done_at');
  c.appendChild(h(`<div class="card full"><h2><span>学びの記録</span></h2><div class="ln-stat"><div><b>${read}</b><small>学習済み</small></div><div><b>${did}</b><small>実践済み</small></div><div><b>${read ? `${Math.round((past.filter((p) => prog[p.lesson.id]?.read_at && prog[p.lesson.id]?.done_at).length / read) * 100)}%` : '—'}</b><small>実践率</small></div></div><p class="small muted" style="margin:8px 0 0">実践率は、学習済みのうち行動までできた割合。</p></div>`));
  const list = h('<div class="card full"><h2><span>これまでの学び</span><button type="button" class="btn btn-sm ln-only" aria-pressed="false">★ だけ</button></h2><div></div></div>');
  const box = list.querySelector('div'), btn = list.querySelector('.ln-only');
  const draw = () => {
    const only = btn.getAttribute('aria-pressed') === 'true', xs = past.filter((p) => !only || prog[p.lesson.id]?.fav);
    box.innerHTML = xs.length ? xs.map(({ day, lesson: x }) => { const p = prog[x.id] || {}; return `<a class="ln-row" href="#learn?id=${encodeURIComponent(x.id)}"><span class="ln-d">${jpDate(day)}</span><span class="ln-t"><b>${p.fav ? '★ ' : ''}${esc(x.title)}</b><small>${esc(x.cat)}</small></span><span class="ln-s ${p.done_at ? 'on' : ''}">${p.done_at ? '実践済み' : p.read_at ? '学習済み' : '未読'}</span></a>`; }).join('') : '<p class="muted small">お気に入りはまだありません。</p>';
  };
  btn.onclick = () => { btn.setAttribute('aria-pressed', String(btn.getAttribute('aria-pressed') !== 'true')); btn.classList.toggle('btn-primary'); draw(); };
  draw(); c.appendChild(list);
}

async function newsTab(c) {
  const card = h(`<div class="card full"><h2><span>今日のニュース</span><button type="button" class="btn btn-sm ln-re">更新</button></h2><p class="small muted ln-at"></p><div class="ln-chips">${[['', 'すべて'], ...NEWS_CATS].map(([k, l], i) => `<button type="button" class="btn btn-sm ${i ? '' : 'btn-primary'}" data-c="${k}">${l}</button>`).join('')}</div><div class="ln-list"></div><p class="small muted">見出しだけを表示しています。タップすると配信元の記事が開きます。</p></div>`);
  c.appendChild(card);
  let v = cachedNews(), cat = '';
  const draw = () => {
    const box = card.querySelector('.ln-list'), at = card.querySelector('.ln-at');
    at.textContent = v?.at ? `${dayStamp(v.at)} 取得${v.stale ? '（新しい分を取得できなかったため、前回の分です）' : ''}` : '';
    const items = (v?.items || []).filter((x) => !cat || x.cat === cat);
    if (v?.need) box.innerHTML = '<p class="muted small">ニュースは、カレンダー連携の受信APIを通して届きます。この端末ではまだ設定されていません。<a href="#calendar">設定を開く ›</a></p>';
    else if (v?.error) box.innerHTML = '<p class="muted small">ニュースを取得できませんでした。少し待って「更新」を押してください。</p>';
    else if (!v) box.innerHTML = '<p class="muted small">読み込んでいます…</p>';
    else if (cat) box.innerHTML = items.map(newsLink).join('') || '<p class="muted small">この分野の新しい記事はありません。</p>';
    else box.innerHTML = NEWS_CATS.map(([k, l]) => { const xs = items.filter((x) => x.cat === k).slice(0, 3); return xs.length ? `<h4 class="ln-h">${l}</h4>${xs.map(newsLink).join('')}` : ''; }).join('');
  };
  const get = async (force) => { v = await loadNews({ force }); draw(); };
  card.querySelectorAll('[data-c]').forEach((b) => { b.onclick = () => { cat = b.dataset.c; card.querySelectorAll('[data-c]').forEach((x) => x.classList.toggle('btn-primary', x === b)); draw(); }; });
  card.querySelector('.ln-re').onclick = async (e) => { e.target.disabled = true; await get(true); e.target.disabled = false; };
  draw(); get(false);
}
