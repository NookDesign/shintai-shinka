// お知らせ（v0.36.0）：恩返しする人の記念日が近づいた時の、アプリ内のお知らせ。ホーム右上のベルから開く（#notices、確認済みは ?tab=read）
// 作成・確認済みの計算は js/people.js。ここは表示と操作だけ。確認済みは履歴として残す。
import { h, esc, jpDate, jpDateFull, toast, groupTabs } from '../util.js';
import { refreshNotices, loadNotices, loadPeople, markRead, markUnread, markAllRead, noticeText, untilText, offsetLabel, datesBetween, jpToday } from '../people.js';

export async function renderNotices(c, params = {}) {
  const tab = params.tab === 'read' ? 'read' : 'unread';
  try { await refreshNotices(); } catch (e) { console.warn('お知らせを更新できませんでした', e); } // 作れなくても、今あるお知らせは見せる
  const [list, data] = await Promise.all([loadNotices(), loadPeople()]);
  const t = jpToday(), unread = list.filter((n) => !n.read_at), read = list.filter((n) => n.read_at);
  const people = new Set(data.people.map((p) => p.id)), annivs = new Map(data.annivs.map((a) => [a.id, a]));
  const box = h('<div></div>');

  // 保存してから一覧を描き直す。二重に押せないよう、終わるまで全部のボタンを止める
  const run = async (work, done) => {
    const btns = [...box.querySelectorAll('button')];
    btns.forEach((b) => { b.disabled = true; });
    try { await work(); await done(); } catch (e) { console.error(e); btns.forEach((b) => { b.disabled = false; }); toast('保存できませんでした。もう一度お試しください', 'err'); }
  };
  const redraw = (msg) => async () => { await renderNotices(c, params); toast(msg); };
  // 記念日を消した・お知らせを止めた後の履歴は、未確認に戻すと片づけられて消えてしまうため、戻すボタンを出さない
  const canReopen = (n) => { const a = annivs.get(n.anniversary_id); return !!(a && a.notify && a.offsets.includes(n.offset) && datesBetween(a, n.occ_date, n.occ_date).length); };

  const item = (n) => {
    const isRead = !!n.read_at;
    const when = isRead ? jpDateFull(n.occ_date) : `<b>${untilText(n.occ_date, t)}</b>${jpDate(n.occ_date)}`;
    const el = h(`<article class="card nt-item ${isRead ? 'done' : 'unread'}">
      <button type="button" class="nt-open"><span class="nt-ic" aria-hidden="true">${esc(n.ic)}</span><span class="nt-title">${esc(n.title)}</span><span class="nt-go" aria-hidden="true">›</span>
        <span class="nt-when ${n.occ_date < t ? 'past' : ''}">${when}</span>
        ${isRead ? '' : `<span class="nt-body">${esc(noticeText(n, t))}</span>`}
        <span class="nt-meta">${esc(offsetLabel(n.offset))}のお知らせ・${jpDate(n.notify_on)}${isRead ? `<br>${jpDate(jpToday(Date.parse(n.read_at)))}に確認` : ''}</span></button>
      ${!isRead || canReopen(n) ? `<div class="nt-acts"><button type="button" class="btn btn-sm ${isRead ? 'btn-ghost' : ''}" data-mark>${isRead ? '未確認に戻す' : '確認済みにする'}</button></div>` : ''}</article>`);
    el.querySelector('.nt-open').onclick = () => {
      if (!people.has(n.person_id)) { toast('この人の登録は削除されています', 'err'); return; }
      run(async () => { if (!isRead) await markRead(n); }, () => { location.hash = `#people?${new URLSearchParams({ id: n.person_id })}`; });
    };
    const mark = el.querySelector('[data-mark]');
    if (mark) mark.onclick = () => (isRead ? run(() => markUnread(n), redraw('未確認に戻しました')) : run(() => markRead(n), redraw('確認済みにしました')));
    return el;
  };

  box.appendChild(h('<div class="page-head"><div><a class="small" href="#home">‹ ホーム</a><h1>お知らせ</h1><p>大切な人の記念日が近づくとお知らせします</p></div></div>'));
  box.appendChild(groupTabs([['unread', `未確認 ${unread.length}件`], ['read', '確認済み']], tab, '#notices'));
  const shown = tab === 'read' ? read : unread;
  if (tab === 'unread' && unread.length >= 2) {
    const all = h('<div class="nt-all"><button type="button" class="btn btn-sm">すべて確認済みにする</button></div>');
    all.firstElementChild.onclick = () => run(markAllRead, redraw('すべて確認済みにしました'));
    box.appendChild(all);
  }
  if (shown.length) {
    const wrap = h('<div class="nt-list"></div>');
    shown.forEach((n) => wrap.appendChild(item(n)));
    box.appendChild(wrap);
  } else {
    box.appendChild(h(tab === 'read'
      ? '<div class="card empty nt-empty">確認済みのお知らせはまだありません。</div>'
      : `<div class="card empty nt-empty">未確認のお知らせはありません。${data.people.length ? '' : '<br>大切な人の記念日を登録すると、近づいた時にここでお知らせします。'}<br><a class="btn btn-sm" href="#people">恩返しする人を開く</a></div>`));
  }
  box.appendChild(h('<p class="small muted nt-note">確認済みにしても記念日は消えません。<br>お知らせが出るのはこのアプリの中だけです（スマホの通知は届きません）。</p>'));
  c.replaceChildren(box);
}
