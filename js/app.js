// 自己投資（旧 人生再構築・身体進化）— アプリ本体（ルーター・シェル）
import { openDB, requestPersist } from './db.js';
import { initDefaults, seedPhotos, migrateShoulderWidth } from './data.js';
import { getPlan } from './plan.js';
import { h, esc } from './util.js';

export const APP_VERSION = '0.24.1';

// 左メニュー（ホーム・身体管理・事業管理・生活管理・人生設計・思考・自己成長・お金・資産管理・時間管理・設定）。
// 身体管理（group: 'body'）の画面は、身体管理を開いている間だけ左メニューに小項目として表示する。
// 画面のID（#training など）は既存のまま（ブックマーク・下部ナビ・画面内のリンクを壊さない）。
const ROUTES = [
  { id: 'home', label: 'ホーム', ic: '⌂', mod: './views/home.js', fn: 'renderHome' },
  { id: 'body', label: '身体管理', sub: '体重・サイズ・写真', ic: '⚖', mod: './views/body.js', fn: 'renderBody', group: 'body' },
  { id: 'training', label: '筋トレ', ic: '🏋', mod: './views/training.js', fn: 'renderTraining', group: 'body' },
  { id: 'meals', label: '食事・栄養', ic: '🍚', mod: './views/meals.js', fn: 'renderMeals', group: 'body', phase: 'PHASE 4' },
  { id: 'recovery', label: '回復・体調', ic: '☾', mod: './views/recovery.js', fn: 'renderRecovery', group: 'body' },
  { id: 'analysis', label: '成長分析', ic: '📈', mod: './views/analysis.js', fn: 'renderAnalysis', group: 'body' },
  { id: 'roadmap', label: '成長ロードマップ', ic: '🗺', mod: './views/roadmap.js', fn: 'renderRoadmap', group: 'body' },
  { id: 'achievements', label: '達成記録', ic: '🏆', mod: './views/achievements.js', fn: 'renderAchievements', group: 'body' },
  { id: 'coach', label: '専属トレーナー', ic: '♥', mod: './views/coach.js', fn: 'renderCoach', group: 'body' },
  { id: 'biz', label: '事業管理', ic: '💼', mod: './views/biz.js', fn: 'renderBiz' },
  { id: 'daily', label: '生活管理', ic: '✅', mod: './views/lifeMgmt.js', fn: 'renderLifeMgmt' },
  { id: 'life', label: '人生設計', ic: '🧭', mod: './views/lifeDesign.js', fn: 'renderLifeDesign' },
  { id: 'mind', label: '思考・自己成長', ic: '💡', mod: './views/mind.js', fn: 'renderMind' },
  { id: 'money', label: 'お金・資産管理', ic: '¥', mod: './views/money.js', fn: 'renderMoney' },
  { id: 'schedule', label: '時間管理', ic: '🗓', mod: './views/time.js', fn: 'renderTime' },
  { id: 'settings', label: '設定', ic: '⚙', mod: './views/settings.js', fn: 'renderSettings' },
  { id: 'calendar', label: 'カレンダー連携', mod: './views/calSync.js', fn: 'renderCalendar', parent: 'settings' }, // マイページから開く（メニューには出さない）
  { id: 'sync', label: '端末の同期', mod: './views/sync.js', fn: 'renderSync', parent: 'settings' },
];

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

const SOON = new Set([]); // 準備中の画面
function buildNav() {
  nav.innerHTML = ROUTES.filter((r) => !r.parent).map((r) => {
    if (r.group && r.id !== 'body') return `<a href="#${r.id}" data-id="${r.id}" data-group="${r.group}" class="nav-sub"><span class="ic">${r.ic}</span>${esc(r.label)}</a>`;
    const main = `<a href="#${r.id}" data-id="${r.id}"${r.group ? ` data-group-head="${r.group}"` : ''}><span class="ic">${r.ic}</span>${esc(r.label)}${SOON.has(r.id) ? '<span class="soon">準備中</span>' : ''}</a>`;
    // 身体管理の最初の小項目（体重・サイズ・写真）
    return r.sub ? main + `<a href="#${r.id}" data-id="${r.id}" data-group="${r.group}" class="nav-sub"><span class="ic">${r.ic}</span>${esc(r.sub)}</a>` : main;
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

function todoView(container, r) {
  container.innerHTML = '';
  container.appendChild(h(`<div><div class="page-head"><div><h1>${esc(r.label)}</h1><p>この機能は未実装です</p></div></div>
    <div class="card todo-box"><div class="ic">${r.ic}</div><h3>${esc(r.label)}は準備中です <span class="badge badge-todo">未実装・${esc(r.todo)}</span></h3><p class="muted">${esc(r.desc)}</p><p class="muted small">完成し動作確認が済んだら、この画面から使えるようになります。</p></div></div>`));
}

let renderToken = 0;
async function render() {
  const { id, params } = parseHash();
  const r = ROUTES.find((x) => x.id === id) || ROUTES[0];
  const tab = params.to === 'trainer' ? 'coach' : r.parent || r.id;
  const navId = r.parent || r.id;
  const inBody = r.group === 'body';
  nav.classList.toggle('show-body', inBody);
  nav.querySelectorAll('a').forEach((a) => {
    if (a.dataset.groupHead) a.classList.toggle('active', a.dataset.groupHead === r.group);
    else a.classList.toggle('active', a.dataset.id === navId && (a.classList.contains('nav-sub') || !r.group));
  });
  tabbar.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.tab === tab));
  document.body.classList.remove('rm-theme');
  document.getElementById('topTitle').textContent = r.label;
  document.title = `${r.label}｜自己投資`;
  document.body.classList.remove('menu-open');
  const token = ++renderToken;
  const container = document.createElement('div');
  try {
    if (r.todo) todoView(container, r);
    else {
      let mod;
      try { mod = await import(r.mod); } catch (e) {
        if (r.phase) { todoView(container, { ...r, todo: r.phase, desc: '簡単入力・詳細入力、PFC・カロリー集計、お気に入り・よく食べるメニュー。' }); }
        else throw e;
      }
      if (mod) await mod[r.fn](container, params, r.id);
    }
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="card"><h3>表示エラー</h3><p class="muted small">${esc(e.message)}</p></div>`;
  }
  if (token !== renderToken) return;
  main.replaceChildren(container);
  window.scrollTo(0, 0);
  // 「コーチ」タブ：ホームのトレーナー評価へ移動
  if (params.to) { const el = document.getElementById(params.to); if (el) setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60); }
  scheduleAchievementCheck();
}

// 実績の新規達成チェック（記録の追加・変更のあと）。達成していれば1度だけ演出を表示
let achTimer = null;
function scheduleAchievementCheck() {
  clearTimeout(achTimer);
  achTimer = setTimeout(() => import('./views/achievements.js').then((m) => m.checkNew()).catch(() => {}), 900);
}
window.addEventListener('db-change', (e) => { if (['weights', 'sessions', 'meals', 'recovery'].includes(e.detail?.store)) scheduleAchievementCheck(); });

// 新しいバージョンの検知（キャッシュを通さず version.json を確認）
async function checkUpdate() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (version && version !== APP_VERSION && !document.querySelector('.update-bar:not(.remote-bar)')) {
      const bar = h(`<div class="update-bar">新しいバージョン（v${esc(version)}）があります<button class="btn btn-sm btn-primary">今すぐ更新</button></div>`);
      bar.querySelector('button').onclick = forceUpdate;
      document.body.appendChild(bar);
    }
  } catch (_) {}
}
// キャッシュを消して最新版を読み込み直す（記録データは消えない）
export async function forceUpdate() {
  try {
    if ('serviceWorker' in navigator) for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.update().catch(() => {});
    const urls = new Set(['./index.html', './sw.js', './js/app.js', './css/app.css']);
    if (window.caches) for (const k of await caches.keys()) { const c = await caches.open(k); (await c.keys()).forEach((r) => urls.add(r.url)); }
    // ブラウザのHTTPキャッシュも最新に置き換える
    await Promise.all([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  } catch (_) {}
  location.replace(`./index.html?v=${Date.now()}${location.hash}`);
}

// 現在の画面を再描画（データ変更後）
export const refresh = () => render();

// 他の端末の記録が届いた時：操作中・入力中の画面は勝手に描き直さず、ボタンで知らせる
let lastTouch = 0;
['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
function remoteChanged() {
  const busy = document.querySelector('.modal-wrap') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') || Date.now() - lastTouch < 4000 || ['training', 'meals', 'coach', 'mind', 'sync'].includes(parseHash().id);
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
    await getPlan(); // 筋肥大トレーニング計画（初回のみ作成・既存データは変更しない）
    requestPersist();
  } catch (e) {
    main.innerHTML = `<div class="card"><h3>データベースを開けません</h3><p class="muted">${esc(e.message)}<br>プライベートブラウズでは保存できない場合があります。</p></div>`;
    return;
  }
  render();
  seedPhotos().catch(() => {}); // オフライン時は次回起動で再試行
  checkUpdate();
  import('./sync.js').then((m) => m.initSync(remoteChanged)).catch((e) => console.warn(e)); // 端末どうしの同期（設定した場合だけ動く）
  import('./audible.js').then((m) => m.initReturnCheck()).catch(() => {}); // Audible から戻ったら聴いた時間を確認
  // カレンダー受信API（設定した場合だけ）：起動時と、アプリに戻った時に自動で受け取る
  const calPull = () => import('./calendarSync.js').then((m) => m.pullInbox()).then((st) => { if (st?.batches && ['home', 'schedule', 'daily', 'biz', 'mind', 'training'].includes(parseHash().id)) render(); }).catch(() => {});
  calPull();
  import('./views/calSync.js').then((m) => m.watchSync()).catch(() => {}); // 同期ボタンのあとにアプリが読み込み直された時の続き
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { checkUpdate(); calPull(); } });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
