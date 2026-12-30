// アプリの自動更新：開いた時・アプリに戻った時に新しいバージョンがあれば、自動で最新版に切り替える。
// 入力中・再生中・同期中は切り替えず、終わってから更新する（待っている間は手動の「今すぐ更新」を出す）。記録データには触らない。
import { h, esc, toast } from './util.js';

const KEY = 'autoUpdateTried'; // { version, at } 直前に自動更新を試したバージョン（この端末だけ）
const RETRY_MS = 5 * 60 * 1000; // 読み込み直しても古いままだった時に、同じバージョンを再び試すまでの間隔（繰り返し防止）
const TOUCH_MS = 4000;
let current = '', getRoute = null, pending = null, timer = null, updating = false, edited = false, lastTouch = 0;

const visible = () => document.visibilityState === 'visible';
const readTried = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } };
const writeTried = (v) => { try { if (v) localStorage.setItem(KEY, JSON.stringify(v)); else localStorage.removeItem(KEY); return true; } catch (_) { return false; } };

// a が b より新しいか（配信の遅れで古い番号が届いた時に、逆戻りの更新をしない）
export function isNewer(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0; }
  return false;
}

async function isBusy() {
  if (document.querySelector('.modal-wrap, .celebrate, [data-keep]')) return true;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '')) return true;
  if (edited || Date.now() - lastTouch < TOUCH_MS) return true;
  const { id, params } = getRoute();
  if (id === 'training' && (params.new || params.edit)) return true; // 筋トレの記録中
  if (params.book) return true; // 読書中（読み上げの位置・読書時間を途切れさせない）
  try {
    const [sync, player, tts] = await Promise.all([import('./sync.js'), import('./bookPlayer.js'), import('./bookTts.js')]);
    return sync.isRunning() || player.status().playing || tts.state().on;
  } catch (_) { return false; }
}

const bar = () => document.querySelector('.update-bar.version-bar');
function showBar(version) {
  if (bar()?.dataset.v === version) return;
  bar()?.remove();
  const el = h(`<div class="update-bar version-bar" data-v="${esc(version)}">新しいバージョン（v${esc(version)}）があります<button class="btn btn-sm btn-primary">今すぐ更新</button></div>`);
  el.querySelector('button').onclick = forceUpdate;
  document.body.appendChild(el);
}
function showCover() {
  if (!document.querySelector('.update-cover')) document.body.appendChild(h('<div class="update-cover" role="status">最新版に更新しています…</div>'));
}
const reload = () => location.replace(`./index.html?v=${Date.now()}${location.hash}`);

async function tryUpdate() {
  clearTimeout(timer); timer = null;
  if (!pending || updating || !visible()) return; // 裏にある間は待ち、戻った時に続ける
  const tried = readTried();
  if (tried?.version === pending && Date.now() - tried.at < RETRY_MS && !/^#training\?(.*&)?(new|edit)=/.test(location.hash)) { showBar(pending); return; }
  // 筋トレの記録中は更新のボタンも出さない（記録画面を出た時に更新する）
  if (await isBusy()) { const { id, params } = getRoute(); if (id === 'training' && (params.new || params.edit)) bar()?.remove(); else showBar(pending); timer = setTimeout(tryUpdate, 3000); return; }
  if (updating || !visible()) return;
  if (!writeTried({ version: pending, at: Date.now() })) { showBar(pending); return; } // 試した印を残せない時は自動で繰り返さない
  updating = true;
  showCover();
  // Service Worker は毎回サーバーに確認して読み込むので、読み込み直すだけで最新になる。無い時だけ保存済みファイルを入れ替える
  if (navigator.serviceWorker?.controller) reload(); else forceUpdate();
}

// 新しいバージョンの検知（キャッシュを通さず version.json を確認）
export async function checkUpdate() {
  try {
    const r = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { version } = await r.json();
    if (!version || !isNewer(version, current)) return;
    pending = version;
    await tryUpdate();
  } catch (_) { /* オフライン：次に開いた時に確認する */ }
}

// 保存済みのファイルを消して最新版を読み込み直す（記録データは消えない）
export async function forceUpdate() {
  updating = true;
  showCover();
  const work = (async () => {
    if ('serviceWorker' in navigator) for (const reg of await navigator.serviceWorker.getRegistrations()) await reg.update().catch(() => {});
    const urls = new Set(['./index.html', './sw.js', './js/app.js', './css/app.css']);
    if (window.caches) for (const k of await caches.keys()) { const c = await caches.open(k); (await c.keys()).forEach((r) => urls.add(r.url)); }
    // ブラウザのHTTPキャッシュも最新に置き換える
    await Promise.all([...urls].map((u) => fetch(u, { cache: 'reload' }).catch(() => {})));
    if (window.caches) for (const k of await caches.keys()) await caches.delete(k);
  })().catch(() => {});
  await Promise.race([work, new Promise((r) => setTimeout(r, 15000))]); // 通信が遅くても画面を止めたままにしない
  reload();
}

export function initAutoUpdate({ version, route }) {
  current = version; getRoute = route;
  ['pointerdown', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { lastTouch = Date.now(); }, { passive: true }));
  // 画面に直接ある入力欄を変えたら、その画面を離れるか描き直すまで更新しない（モーダルは開いている間だけ待つ）
  const main = document.getElementById('main');
  main.addEventListener('input', () => { edited = true; });
  new MutationObserver(() => { edited = false; }).observe(main, { childList: true });
  document.addEventListener('visibilitychange', () => { if (visible()) checkUpdate(); });
  // 自動更新のあとの起動なら、更新できたことを知らせる
  const tried = readTried();
  if (tried && !isNewer(tried.version, current)) { writeTried(null); toast(`最新版（v${current}）に更新しました`); }
  checkUpdate();
}
