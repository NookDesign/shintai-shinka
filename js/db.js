// 自己投資（旧 人生再構築・身体進化）— IndexedDB ラッパー。DB名は既存データを引き継ぐため変更しない
// スキーマ変更は MIGRATIONS に追記するだけ（既存データは壊さない）。
export const DB_NAME = 'shintai-shinka';

const MIGRATIONS = [
  // v1
  (db) => {
    db.createObjectStore('settings', { keyPath: 'key' });
    const w = db.createObjectStore('weights', { keyPath: 'id' });
    w.createIndex('date', 'date', { unique: false });
    const m = db.createObjectStore('measurements', { keyPath: 'id' });
    m.createIndex('date', 'date', { unique: false });
    db.createObjectStore('exercises', { keyPath: 'id' });
    const s = db.createObjectStore('sessions', { keyPath: 'id' });
    s.createIndex('date', 'date', { unique: false });
    const meals = db.createObjectStore('meals', { keyPath: 'id' });
    meals.createIndex('date', 'date', { unique: false });
    db.createObjectStore('mealTemplates', { keyPath: 'id' });
  },
  // v2（PHASE 6・7）：睡眠・体調、トレーナーの判定履歴。既存ストアには触れない。
  (db) => {
    const r = db.createObjectStore('recovery', { keyPath: 'id' });
    r.createIndex('date', 'date', { unique: false });
    const t = db.createObjectStore('trainerLogs', { keyPath: 'id' });
    t.createIndex('date', 'date', { unique: false });
  },
  // v3（PHASE 5）：身体写真（端末内のみ保存）。既存ストアには触れない。
  (db) => {
    const p = db.createObjectStore('photos', { keyPath: 'id' });
    p.createIndex('date', 'date', { unique: false });
  },
  // v4（人生再構築 v0.9.0）：REBUILD から取り込んだ記録（表名＋主キーで1件、中身は変更せずに保存）。既存ストアには触れない。
  (db) => {
    const r = db.createObjectStore('rebuild', { keyPath: 'key' });
    r.createIndex('table', 'table', { unique: false });
  },
  // v5（自己投資 v0.14.0）：本棚の本文ファイル（bookFiles：id=本のid）と章ごとの音声（bookAudio：id=本のid:章番号）。
  // 本の情報そのものは rebuild ストアの books 表（js/books.js）。この2つは容量が大きいため JSON バックアップには含めない。既存ストアには触れない。
  (db) => {
    db.createObjectStore('bookFiles', { keyPath: 'id' });
    const a = db.createObjectStore('bookAudio', { keyPath: 'id' });
    a.createIndex('bookId', 'bookId', { unique: false });
  },
  // v6（v0.24.0）：端末間の同期（js/sync.js）。同期コード・どこまで同期したか・上書きや削除の控え。端末ごとの情報なのでバックアップにも同期にも含めない。既存ストアには触れない。
  (db) => {
    db.createObjectStore('syncState', { keyPath: 'id' });
    db.createObjectStore('syncMeta', { keyPath: 'k' });
    db.createObjectStore('syncTrash', { keyPath: 'id' });
  },
  // v7（v0.33.0）：思い出アルバム（js/albumStore.js）。albums＝アルバムとページ、albumPhotos＝写真の情報と一覧用の小さい画像、albumFiles＝元の写真（:orig）と表示用（:view）。
  // 写真の容量が大きいため、下の STORES には入れない（端末の同期・JSONバックアップの対象外）。既存ストアには触れない。
  (db) => {
    db.createObjectStore('albums', { keyPath: 'id' });
    db.createObjectStore('albumPhotos', { keyPath: 'id' }).createIndex('albumId', 'albumId', { unique: false });
    db.createObjectStore('albumFiles', { keyPath: 'id' }).createIndex('albumId', 'albumId', { unique: false });
  },
];
export const DB_VERSION = MIGRATIONS.length;
export const STORES = ['settings', 'weights', 'measurements', 'exercises', 'sessions', 'meals', 'mealTemplates', 'recovery', 'trainerLogs', 'photos', 'rebuild'];

let dbPromise;
export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = req.result;
      for (let v = e.oldVersion; v < DB_VERSION; v++) MIGRATIONS[v](db, req.transaction);
    };
    // 別のタブが古い版で開いている場合：その旨を表示（待ち続けて固まらないように）
    req.onblocked = () => { reject(new Error('別のタブで古いバージョンが開いています。他のタブを閉じてから再読み込みしてください。')); };
    req.onsuccess = () => {
      const db = req.result;
      // 新しい版のアプリが更新しようとしたら、このページの接続を閉じて再読み込みする（データは消えない）
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx(store, mode, fn) {
  return openDB().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const st = t.objectStore(store);
    let result;
    const r = fn(st);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

export async function getAll(store) {
  const list = await tx(store, 'readonly', (st) => st.getAll());
  return (list || []).sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.createdAt || '').localeCompare(b.createdAt || ''));
}
export function get(store, id) { return tx(store, 'readonly', (st) => st.get(id)); }
export async function getByDate(store, date) {
  return (await tx(store, 'readonly', (st) => st.index('date').getAll(date))) || [];
}
export async function put(store, obj) {
  const now = new Date().toISOString();
  if (store !== 'settings') {
    if (!obj.id) obj.id = uid();
    if (!obj.createdAt) obj.createdAt = now;
    obj.updatedAt = now;
  }
  await tx(store, 'readwrite', (st) => st.put(obj));
  notify(store);
  return obj;
}
export async function del(store, id) {
  await tx(store, 'readwrite', (st) => st.delete(id));
  notify(store);
}
export async function clear(store) { await tx(store, 'readwrite', (st) => st.clear()); notify(store); }

export async function getSetting(key, fallback = null) {
  const r = await get('settings', key);
  return r ? r.value : fallback;
}
export function setSetting(key, value) { return put('settings', { key, value }); }

// 変更通知（他モジュールが再描画に使える）
function notify(store) { window.dispatchEvent(new CustomEvent('db-change', { detail: { store } })); }

// バックアップ
export async function exportAll() {
  const data = {};
  for (const s of STORES) data[s] = await tx(s, 'readonly', (st) => st.getAll());
  return { app: 'shintai-shinka', dbVersion: DB_VERSION, exportedAt: new Date().toISOString(), data };
}
// マージ方式（同じidは上書き、無いものは残す）
export async function importAll(json) {
  if (!json || json.app !== 'shintai-shinka' || !json.data) throw new Error('このアプリ（自己投資・旧 人生再構築／身体進化）のバックアップファイルではありません');
  const db = await openDB();
  let count = 0;
  await new Promise((resolve, reject) => {
    const stores = STORES.filter((s) => Array.isArray(json.data[s]));
    const t = db.transaction(stores, 'readwrite');
    for (const s of stores) for (const rec of json.data[s]) { t.objectStore(s).put(rec); count++; }
    t.oncomplete = resolve; t.onerror = () => reject(t.error);
  });
  STORES.forEach(notify);
  return count;
}

// 永続ストレージの要求（ブラウザによる自動削除を防ぐ）
export async function requestPersist() {
  try { if (navigator.storage && navigator.storage.persist) return await navigator.storage.persist(); } catch (_) {}
  return false;
}
