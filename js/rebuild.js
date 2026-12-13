// 人生再構築 — REBUILD アプリの書き出しファイル（JSON）を端末に取り込む
// 方針：REBUILD の記録は1件も変えずに、そのままの形で「rebuild」ストアに保存する（表名＋主キーで1件）。
// 何度取り込んでも同じ記録は上書きされるだけで増えない。端末側の記録を消すことはない。
import * as db from './db.js';

// 機能ごとの区分（画面の表示に使う。表名はREBUILDのデータベースのまま）
export const SECTIONS = {
  body: { label: '身体管理', tables: { body_logs: '体重・睡眠などの記録', workout_sets: '筋トレのセット', body_photos: '身体写真' } },
  biz: { label: '事業管理', tables: { businesses: '事業', business_goals: '事業の目標', biz_items: '商品', biz_tx: '事業の取引', fund_transfers: '事業資金の移動' } },
  life: { label: '人生設計', tables: { goals: '目標（年・月・週）', goal_checkins: '目標の進捗記録', milestones: 'マイルストーン', milestone_conditions: 'マイルストーンの条件', scenarios: '将来の計画（シナリオ）', wishes: 'やりたいこと', wish_allocations: 'やりたいことへの資金の割り当て', life_events: '年表の出来事', life_event_media: '年表の写真のつながり', countdowns: 'カウントダウン', domains: '分野' } },
  mind: { label: '思考・自己成長', tables: { reviews: '日報・振り返り', review_domains: '振り返りの分野別評価', review_links: '日報と記録のつながり', report_facts: '日報から読み取った内容', learning_logs: '学び・読書の記録' } },
  money: { label: 'お金・資産管理', tables: { accounts: '口座', money_tx: '収支', categories: '収支のカテゴリ', budgets: '予算', recurring_items: '固定費・定期の収支', monthly_plans: '月の計画', loans: '借入', loan_payments: '返済履歴', loan_balances: '借入残高', loan_draws: '借入の追加', asset_snapshots: '資産の記録', parse_keywords: '自動分類のキーワード', quick_presets: 'よく使う入力' } },
  time: { label: '時間管理', tables: { tasks: 'タスク', events: '予定', event_categories: '予定のカテゴリ', habits: '習慣', habit_logs: '習慣の記録', focus_sessions: '集中した時間', time_logs: '時間の記録' } },
  other: { label: 'その他', tables: { settings: 'REBUILDの設定', media: '画像', audit_log: '変更の履歴' } },
};
const TABLE_LABEL = Object.fromEntries(Object.values(SECTIONS).flatMap((s) => Object.entries(s.tables)));
export const tableLabel = (t) => TABLE_LABEL[t] || t;

// 主キーが id 以外の表（REBUILD のデータベース定義より）
const PK = { domains: ['code'], habit_logs: ['habit_id', 'date'], life_event_media: ['event_id', 'media_id'], review_domains: ['review_id', 'domain_code'], review_links: ['target_table', 'target_id'], settings: ['key'], idempotency_keys: ['key'], weather_cache: ['location_key'] };
// ログイン関係など、端末に持ち込まない表（REBUILD の書き出しにも通常は含まれない）
const SKIP = new Set(['passkeys', 'auth_challenges', 'recovery_codes', 'auth_sessions', 'auth_events', 'api_tokens', 'idempotency_keys', 'weather_cache', 'sqlite_sequence']);

function rowKey(table, row) {
  const cols = PK[table] || ['id'];
  if (cols.every((k) => row[k] !== undefined && row[k] !== null)) return `${table}:${cols.map((k) => String(row[k])).join('|')}`;
  return `${table}:#${JSON.stringify(row)}`; // 主キーが無い行は中身そのものをキーに（同じ行は重複しない）
}

const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const isEncrypted = (json) => json && json.format === 'rebuild.export.enc.v1';

// REBUILD の「暗号化して書き出し」ファイルを端末内で復号（AES-256-GCM / PBKDF2-SHA-256）。パスフレーズはどこにも送らない
export async function decrypt(file, passphrase) {
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(file.kdf.salt), iterations: file.kdf.iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) }, key, unb64(file.data));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch (_) { throw new Error('パスフレーズが違うか、ファイルが壊れています'); }
}

// 復号済みの中身を確認して、表ごとの件数を返す（まだ保存しない）
export function inspect(json) {
  if (!json || json.format !== 'rebuild.export.v1' || typeof json.tables !== 'object') throw new Error('REBUILDの書き出しファイルではありません');
  const counts = {};
  for (const [t, rows] of Object.entries(json.tables)) if (!SKIP.has(t) && Array.isArray(rows)) counts[t] = rows.length;
  return { exportedAt: json.exported_at || null, counts };
}

// 保存。戻り値は保存後に端末から読み直した表ごとの件数
export async function importExport(json) {
  const { exportedAt, counts } = inspect(json);
  const recs = [];
  for (const t of Object.keys(counts)) for (const row of json.tables[t]) recs.push({ key: rowKey(t, row), table: t, row });
  const idb = await db.openDB();
  await new Promise((resolve, reject) => {
    const tr = idb.transaction('rebuild', 'readwrite');
    const st = tr.objectStore('rebuild');
    for (const r of recs) st.put(r);
    tr.oncomplete = resolve; tr.onerror = () => reject(tr.error); tr.onabort = () => reject(tr.error);
  });
  const log = await db.getSetting('rebuildImports', []);
  log.push({ at: new Date().toISOString(), exportedAt, counts });
  await db.setSetting('rebuildImports', log);
  window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild' } }));
  return { exportedAt, counts, stored: await storedCounts() };
}

// 端末に保存されている REBUILD の記録の件数（表ごと）
export async function storedCounts() {
  const idb = await db.openDB();
  const keys = await new Promise((resolve, reject) => {
    const r = idb.transaction('rebuild', 'readonly').objectStore('rebuild').getAllKeys();
    r.onsuccess = () => resolve(r.result || []); r.onerror = () => reject(r.error);
  });
  const out = {};
  for (const k of keys) { const t = String(k).split(':')[0]; out[t] = (out[t] || 0) + 1; }
  return out;
}

// 表ごとの行を取り出す（画面で使う）。削除済み（deleted_at あり）は含めない
export async function rows(table, { includeDeleted = false } = {}) {
  const idb = await db.openDB();
  const list = await new Promise((resolve, reject) => {
    const r = idb.transaction('rebuild', 'readonly').objectStore('rebuild').index('table').getAll(table);
    r.onsuccess = () => resolve(r.result || []); r.onerror = () => reject(r.error);
  });
  return list.map((x) => x.row).filter((r) => includeDeleted || !r.deleted_at);
}

// 1件を保存（REBUILD と同じ表・同じ列の形で。新規は id を作る）。画面からの追加・編集用
export async function putRow(table, row) {
  const now = new Date().toISOString();
  if (!(PK[table]) && !row.id) row.id = (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
  if (!row.created_at) row.created_at = now;
  row.updated_at = now;
  const idb = await db.openDB();
  await new Promise((resolve, reject) => {
    const tr = idb.transaction('rebuild', 'readwrite');
    tr.objectStore('rebuild').put({ key: rowKey(table, row), table, row });
    tr.oncomplete = resolve; tr.onerror = () => reject(tr.error); tr.onabort = () => reject(tr.error);
  });
  window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild', table } }));
  return row;
}
// 削除は REBUILD と同じく deleted_at を付けるだけ（記録そのものは残す）。deleted_at 列が無い表は本当に削除
export async function deleteRow(table, row, { hard = false } = {}) {
  if (!hard) return putRow(table, { ...row, deleted_at: new Date().toISOString() });
  const idb = await db.openDB();
  await new Promise((resolve, reject) => {
    const tr = idb.transaction('rebuild', 'readwrite');
    tr.objectStore('rebuild').delete(rowKey(table, row));
    tr.oncomplete = resolve; tr.onerror = () => reject(tr.error);
  });
  window.dispatchEvent(new CustomEvent('db-change', { detail: { store: 'rebuild', table } }));
}
// REBUILD の設定値（settings 表、value は文字列）
export async function rbSetting(key, fallback = null) {
  const r = (await rows('settings')).find((x) => x.key === key);
  if (!r) return fallback;
  try { return JSON.parse(r.value); } catch (_) { return r.value; }
}
