// 自己投資（旧 人生再構築・身体進化）— アプリ本体（ルーター・シェル）
import { openDB, requestPersist } from './db.js';
import { initDefaults, seedPhotos, migrateShoulderWidth, seedReportedSizes, applyMonthlyGoals } from './data.js';
import { getPlan } from './plan.js';
import { h, esc, today } from './util.js';
import { initAutoUpdate } from './autoUpdate.js';

export const APP_VERSION = '0.36.0';

// 左メニュー。cat は見出し（分類）。分類の見出しの下に、いつも全部の画面を出す（v0.27.0）。
// 画面のID（#training など）は既存のまま（ブックマーク・下部ナビ・画面内のリンクを壊さない）。
// parent がある画面はメニューに出さず、親の項目を選択中にする。
const ROUTES = [
  { id: 'home', label: 'ホーム', ic: '⌂', mod: './views/home.js', fn: 'renderHome' },
  { id: 'body', cat: '身体', label: '身体管理', ic: '⚖', mod: './views/body.js', fn: 'renderBody' },
  { id: 'training', cat: '身体', label: '筋トレ', ic: '🏋', mod: './views/training.js', fn: 'renderTraining' },
  { id: 'meals', cat: '身体', label: '食事・栄養', ic: '🍚', mod: './views/meals.js', fn: 'renderMeals' },
  { id: 'recovery', cat: '身体', label: '回復・体調', ic: '☾', mod: './views/recovery.js', fn: 'renderRecovery' },
  { id: 'analysis', cat: '身体', label: '成長・進捗', ic: '📈', mod: './views/analysis.js', fn: 'renderAnalysis' },
  { id: 'roadmap', label: '成長ロードマップ', mod: './views/roadmap.js', fn: 'renderRoadmap', parent: 'analysis' },
  { id: 'achievements', label: '達成記録', mod: './views/achievements.js', fn: 'renderAchievements', parent: 'analysis' },
  { id: 'coach', cat: '身体', label: '専属トレーナー', ic: '♥', mod: './views/coach.js', fn: 'renderCoach' },
  { id: 'schedule', cat: '毎日', label: '生活・時間管理', ic: '🗓', mod: './views/time.js', fn: 'renderTime' },
  { id: 'biz', cat: '仕事・お金', label: '事業管理', ic: '💼', mod: './views/biz.js', fn: 'renderBiz' },
  { id: 'money', cat: '仕事・お金', label: 'お金・資産管理', ic: '¥', mod: './views/money.js', fn: 'renderMoney' },
  { id: 'life', cat: '人生・成長', label: '人生設計', ic: '🧭', mod: './views/lifeDesign.js', fn: 'renderLifeDesign' },
  { id: 'mind', cat: '人生・成長', label: '思考・自己成長', ic: '💡', mod: './views/mind.js', fn: 'renderMind' },
  { id: 'album', cat: '人生・成長', label: '思い出アルバム', ic: '📷', mod: './views/album.js', fn: 'renderAlbum' },
  { id: 'learn', cat: '人生・成長', label: '今日の学び', ic: '📖', mod: './views/learn.js', fn: 'renderLearn' },
  { id: 'people', cat: '大切な人', label: '恩返しする人', ic: '🎁', mod: './views/people.js', fn: 'renderPeople' },
  { id: 'notices', label: 'お知らせ', mod: './views/notices.js', fn: 'renderNotices', parent: 'people' }, // ホーム右上のベルから開く
  { id: 'settings', cat: '設定', label: 'マイページ', ic: '⚙', mod: './views/settings.js', fn: 'renderSettings' },
  { id: 'calendar', label: 'カレンダー連携', mod: './views/calSync.js', fn: 'renderCalendar', parent: 'settings' }, // マイページから開く（メニューには出さない）
  { id: 'sync', label: '端末の同期', mod: './views/sync.js', fn: 'renderSync', parent: 'settings' },
];
const MOVED = { daily: '#schedule?tab=report' }; // 統合した画面の以前のURL

const main = document.getElementById('main');
const nav = document.getElementById('nav');

// iPhone用の下部ナビ（左メニューはそのまま残す）
const TABBAR = [
  { id: 'home', label: '今日', svg: '<path d="M4 11 12 4l8 7v9h-5v-6H9v6H4z"/>' },
  { id: 'roadmap', label: '進捗', svg: '<path d="M5 20V12M10 20V6M15 20v-9M20 20V9"/>' },
  { id: 'training', label: 'トレーニング', svg: '<circle cx="12" cy="12" r="8.5"/><path d="M12 8v8M8 12h8"/>' },
  { id: 'coach', label: 'コーチ', svg: '<path d="M12 20s-7.5-4.6-7.5-10A4.2 4.2 0 0 1 12 7.2 4.2 4.2 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z"/><path d="M7.5 12h2.5l1.2-2 1.8 4 1.2-2h2.3"/>' },
  { id: 'settings', label: 'マイページ', svg: '<circle cx="12" cy="9" r="3.6"/><path d="M5 20c1.2-3.5 4-5 7-5s5.8 1.5 7 5"/>' },
];
const tabbar = document.createElement('nav');
tabbar.className = 'tabbar';
tabbar.setAttribute('aria-label', '下部メニュー');
tabbar.innerHTML = TABBAR.map((t) => `<a href="${t.to || '#' + t.id}" data-tab="${t.id}"><svg viewBox="0 0 24 24" aria-hidden="true">${t.svg}</svg><span>${esc(t.label)}</span></a>`).join('');
document.body.appendChild(tabbar);
document.body.classList.add('has-tabbar');

// ホーム右上のベル（お知らせ）。幅の狭い画面は上部バーの右端、広い画面はホームの一番上に出す（css/notices.css）
const newBell = () => h('<a class="nt-bell" href="#notices" aria-label="お知らせ"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z"/><path d="M10 21h4M12 5V3.2"/></svg><span class="nt-count" aria-hidden="true" hidden></span></a>');
const topBell = newBell(), homeBar = h('<div class="nt-bar"></div>');
homeBar.appendChild(newBell());
document.querySelector('.topbar').appendChild(topBell);
function showUnread(n) {
  for (const b of [topBell, homeBar.firstElementChild]) {
    b.setAttribute('aria-label', n ? `お知らせ（未確認${n}件）` : 'お知らせ');
    const el = b.querySelector('.nt-count');
    el.hidden = !n; el.textContent = n > 99 ? '99+' : n || '';
  }
}
// 記念日のお知らせを今日の分まで作り、ベルの件数を合わせる。失敗しても画面の表示は止めない
let noticeTimer = null;
function updateNotices(wait = 0) {
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => import('./people.js').then((m) => m.refreshNotices()).then(showUnread).catch((e) => console.warn('お知らせを更新できませんでした', e)), wait);
}
const NOTICE_TABLES = ['people', 'anniversaries', 'person_notices']; // people.js の T.people・T.anniv・T.notice
// table が無い知らせは、まとめて取り込んだ時
window.addEventListener('db-change', (e) => { const d = e.detail; if (d?.store === 'rebuild' && (!d.table || NOTICE_TABLES.includes(d.table))) updateNotices(300); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updateNotices(); });

function buildNav() {
  let cat = null;
  nav.innerHTML = ROUTES.filter((r) => !r.parent).map((r) => {
    const head = r.cat && r.cat !== cat ? `<div class="nav-cat">${esc(r.cat)}</div>` : '';
    cat = r.cat;
    return `${head}<a href="#${r.id}" data-id="${r.id}"><span class="ic">${r.ic}</span>${esc(r.label)}</a>`;
  }).join('');
}

export function parseHash() {
  const raw = location.hash.slice(1) || 'home';
  const [id, q] = raw.split('?');
  return { id, params: Object.fromEntries(new URLSearchParams(q || '')) };
}
export function go(id, params) {
  const q = params ? '?' + new URLSearchParams(params).toString() : '';
  const target = `#${id}${q}`;
  if (location.hash === target) render(); else location.hash = target;
}

let renderToken = 0;
let renderDay = today(); // 今の画面を描いた日付
async function render() {
  renderDay = today();
  const { id, params } = parseHash();
  if (MOVED[id]) { location.replace(MOVED[id]); return; }
  const r = ROUTES.find((x) => x.id === id) || ROUTES[0];
  const navId = r.parent || r.id;
  const tab = params.to === 'trainer' ? 'coach' : navId === 'analysis' ? 'roadmap' : navId; // 下部ナビの「進捗」はロードマップを開く
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.id === navId));
  tabbar.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.classList.remove('rm-theme');
  document.body.classList.toggle('at-home', r.id === 'home');
  document.getElementById('topTitle').textContent = r.label;
  document.title = `${r.label}｜自己投資`;
  document.body.classList.remove('menu-open');
  const token = ++renderToken;
  const container = document.createElement('div');
  try {
    const mod = await import(r.mod);
    await mod[r.fn](container, params, r.id);
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="card"><h3>表示エラー</h3><p class="muted small">${esc(e.message)}</p></div>`;
  }
  if (token !== renderToken) return;
  main.replaceChildren(...(r.id === 'home' ? [homeBar] : []), container);
  window.scrollTo(0, 0);
  // 「コーチ」タブ：ホームのトレーナー評価へ移動
  if (params.to) { const el = document.getElementById(params.to); if (el) { const d = el.closest('details'); if (d) d.open = true; } if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); }
  scheduleAchievementCheck();
  updateNotices();
}

// 実績の新規達成チェック（記録の追加・変更のあと）。達成していれば1度だけ演出を表示
let achTimer = null;
function scheduleAchievementCheck() {
  clearTimeout(achTimer);
  if (/^#training\?(.*&)?(new|edit)=/.test(location.hash)) return; // 筋トレの記録中は画面を覆わない（記録画面を出た時に確認する）
  achTimer = setTimeout(() => import('./views/achievements.js').then((m) => m.checkNew()).catch(() => {}), 900);
}
window.addEventListener('db-change', (e) => { if (['weights', 'sessions', 'meals', 'recovery'].includes(e.detail?.store)) scheduleAchievementCheck(); });

// 現在の画面を再描画（データ変更後）
export const refresh = () => render();

// 他の端末の記録が届いた時：操作中・入力中の画面は勝手に描き直さず、ボタンで知らせる
let lastTouch = 0;
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
const isBusy = () => !!(document.querySelector('.modal-wrap') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || Date.now() - lastTouch < 4000 || ['training', 'meals', 'coach', 'mind', 'sync', 'learn', 'album'].includes(parseHash().id));
function remoteChanged() {
  const busy = isBusy();
  document.querySelector('.remote-bar')?.remove();
  if (!busy) { const y = window.scrollY; render().then(() => window.scrollTo(0, y)); return; }
  if (parseHash().id === 'sync') return;
  const bar = h('<div class="update-bar remote-bar">他の端末の記録が届きました<button class="btn btn-sm btn-primary">表示を更新</button></div>');
  bar.querySelector('button').onclick = () => { bar.remove(); render(); };
  document.body.appendChild(bar);
}
window.addEventListener('hashchange', () => document.querySelector('.remote-bar')?.remove());

// iPhoneでのピンチ拡大を防ぐ（ダブルタップ拡大は CSS の touch-action: manipulation で防止）
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault(), { passive: false }));
document.getElementById('menuBtn').onclick = () => document.body.classList.toggle('menu-open');
document.getElementById('overlay').onclick = () => document.body.classList.remove('menu-open');
window.addEventListener('hashchange', render);

(async () => {
  buildNav();
  try {
    await openDB();
    await initDefaults();
    await migrateShoulderWidth();
    await seedReportedSizes();
    await applyMonthlyGoals();
    await getPlan(); // 筋肥大トレーニング計画（初回のみ作成・既存データは変更しない）
    requestPersist();
  } catch (e) {
    main.innerHTML = `<div class="card"><h3>データベースを開けません</h3><p class="muted">${esc(e.message)}<br>プライベートブラウズでは保存できない場合があります。</p></div>`;
    return;
  }
  render();
  seedPhotos().catch(() => {}); // オフライン時は次回起動で再試行
  initAutoUpdate({ version: APP_VERSION, route: parseHash }); // 開いた時・戻った時に最新版へ自動で切り替える
  import('./sync.js').then((m) => m.initSync(remoteChanged)).catch((e) => console.warn(e)); // 端末どうしの同期（設定した場合だけ動く）
  import('./audible.js').then((m) => m.initReturnCheck()).catch(() => {}); // Audible から戻ったら聴いた時間を確認
  // カレンダー受信API（設定した場合だけ）：起動時と、アプリに戻った時に自動で受け取る
  const calPull = () => import('./calendarSync.js').then((m) => m.pullInbox()).then((st) => { if (st?.batches && ['home', 'schedule', 'biz', 'mind', 'training'].includes(parseHash().id)) render(); }).catch(() => {});
  calPull();
  import('./views/calSync.js').then((m) => m.watchSync()).catch(() => {}); // 同期ボタンのあとにアプリが読み込み直された時の続き
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') calPull(); });
  // 朝5時（29:00）を過ぎて日付が変わったら、今日の画面に描き直す（開いたまま・戻ってきた時。入力中や記録の途中の画面はそのまま）
  const rollDay = () => { if (document.visibilityState === 'visible' && today() !== renderDay && !isBusy()) render(); };
  document.addEventListener('visibilitychange', rollDay); setInterval(rollDay, 60000);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
