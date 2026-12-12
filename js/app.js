// 身体進化 — アプリ本体（ルーター・シェル）
import { openDB, requestPersist } from './db.js';
import { initDefaults } from './data.js';
import { h, esc } from './util.js';

export const APP_VERSION = '0.1.8';

// status: ready=利用可 / partial=一部 / todo=未実装
const ROUTES = [
  { id: 'home', label: 'ホーム', ic: '⌂', mod: './views/home.js', fn: 'renderHome' },
  { id: 'body', label: '身体管理', ic: '⚖', mod: './views/body.js', fn: 'renderBody' },
  { id: 'training', label: '筋トレ', ic: '🏋', mod: './views/training.js', fn: 'renderTraining' },
  { id: 'meals', label: '食事・栄養', ic: '🍚', mod: './views/meals.js', fn: 'renderMeals', phase: 'PHASE 4' },
  { id: 'recovery', label: '回復・体調', ic: '☾', todo: 'PHASE 6', desc: '睡眠時間・疲労感・筋肉痛・体調・トレーニング意欲の記録と、無理のない調整の提案。' },
  { id: 'analysis', label: '成長分析', ic: '📈', mod: './views/analysis.js', fn: 'renderAnalysis' },
  { id: 'roadmap', label: '成長ロードマップ', ic: '🗺', todo: 'PHASE 8', desc: '基礎づくり → 筋肥大 → 筋力向上 → 仕上げ → 最終目標達成 の段階別カード。' },
  { id: 'achievements', label: '達成記録', ic: '🏆', todo: 'PHASE 8', desc: '55kg・60kg・65kg・70kg のマイルストーン、筋力・習慣の達成記録と演出。' },
  { id: 'settings', label: '設定', ic: '⚙', mod: './views/settings.js', fn: 'renderSettings' },
];

const main = document.getElementById('main');
const nav = document.getElementById('nav');

function buildNav() {
  nav.innerHTML = ROUTES.map((r) => `<a href="#${r.id}" data-id="${r.id}"><span class="ic">${r.ic}</span>${esc(r.label)}${r.todo ? '<span class="soon">準備中</span>' : ''}</a>`).join('');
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
  nav.querySelectorAll('a').forEach((a) => a.classList.toggle('active', a.dataset.id === r.id));
  document.getElementById('topTitle').textContent = r.label;
  document.title = `${r.label}｜身体進化`;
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
      if (mod) await mod[r.fn](container, params);
    }
  } catch (e) {
    console.error(e);
    container.innerHTML = `<div class="card"><h3>表示エラー</h3><p class="muted small">${esc(e.message)}</p></div>`;
  }
  if (token !== renderToken) return;
  main.replaceChildren(container);
  window.scrollTo(0, 0);
}

// 新しいバージョンの検知（キャッシュを通さず version.json を確認）
async function checkUpdate() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (version && version !== APP_VERSION && !document.querySelector('.update-bar')) {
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

document.getElementById('menuBtn').onclick = () => document.body.classList.toggle('menu-open');
document.getElementById('overlay').onclick = () => document.body.classList.remove('menu-open');
window.addEventListener('hashchange', render);

(async () => {
  buildNav();
  try {
    await openDB();
    await initDefaults();
    requestPersist();
  } catch (e) {
    main.innerHTML = `<div class="card"><h3>データベースを開けません</h3><p class="muted">${esc(e.message)}<br>プライベートブラウズでは保存できない場合があります。</p></div>`;
    return;
  }
  render();
  checkUpdate();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('./sw.js').catch(() => {});
})();
