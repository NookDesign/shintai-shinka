// 自己投資 — iPhone と iPad など、端末どうしの全記録の同期
// ・記録はこれまで通り端末内（IndexedDB）が本体。変わった記録だけを暗号化して自分の Cloudflare（server/calendar-inbox/worker.js の /sync）に置き、もう1台が受け取る。
// ・暗号化は端末の中で行う（AES-256-GCM）。鍵は「同期コード」から作り、サーバーには送らない。サーバーには暗号文と、名前を読めなくした目印だけが届く。
// ・変更は「前回同期した時の内容との差」で見つける。どの画面がどの方法で保存しても漏れない。
// ・両方の端末で同じ記録を変えた時：一覧になっている設定（面談・会話など）は両方を合わせる。1件の記録は新しい方を残し、もう一方は控え（syncTrash）に30日残す。
//   片方で削除・もう片方で編集した時は、編集した方を残す。
import * as db from './db.js';

export const TRASH_DAYS = 30;
const MAX_ITEM = 1_900_000, CHUNK = 900_000;

// この端末だけのもの：入力途中の下書き、タブの選択、この端末でバックアップした日
const LOCAL_SETTINGS = new Set(['formDrafts', 'trainingDraft', 'trainingEditDraft', 'trainingDraftTrash', 'mealDraft', 'coachTab', 'coachQuickGroup', 'lastBackupAt']);
// 中身を1件ずつ合わせる設定（一覧・日付ごとの記録）。それ以外の設定は全体を1つの値として扱う
const MERGE_SETTINGS = new Set(['meetings', 'bizLogs', 'coachChat', 'trainingPlanLog', 'trainingPlanHistory', 'roadmapLog', 'roadmapPhotos', 'rebuildImports', 'nutritionTargetsHistory',
  'achievementsSeen', 'dayPlans', 'weekModes', 'mealDayComplete', 'calSync']);
// 一度同期した後は1件ずつ合わせるが、つなぐ時は先に始めた端末の内容を使う（初期値が混ざって増えるのを防ぐ）
const MERGE_AFTER_JOIN = new Set(['goals', 'profile', 'trainerSettings', 'nutritionTargets', 'lifePlan', 'audiblePrefs', 'mercariPrefs', 'mealHabitTargets', 'cashflowPlan']);
// 控えに残さない（自動で作られるもの）
const NO_TRASH_SETTINGS = /^(seeded|migrated|lifeSeed|coachProactiveDate|achievementsSeen|calSyncDiag|todayMenu|bizTimer|nutritionTargetsSeeded)/;
// 送る順番：種目を先に（筋トレの記録が種目を参照するため）
const ORDER = ['exercises', ...db.STORES.filter((s) => s !== 'exercises')];
const keyName = (store) => (store === 'settings' || store === 'rebuild' ? 'key' : 'id');

// ---------- 小さな道具 ----------
const te = new TextEncoder(), td = new TextDecoder();
const hexOf = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
function b64(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
function hash(str) { // 53bit。変わったかどうかの判定だけに使う（取引の途中でも同期的に計算できる）
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${str.length}.${(4294967296 * (2097151 & b) + (a >>> 0)).toString(36)}`;
}
const stable = (v) => (Array.isArray(v) ? `[${v.map(stable).join()}]` : v && typeof v === 'object' ? `{${Object.keys(v).filter((k) => v[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join()}}` : JSON.stringify(v ?? null));
const same = (a, b) => stable(a) === stable(b);
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const ms = (s) => { const t = Date.parse(s || ''); return Number.isFinite(t) ? t : null; };
const wait = (r) => new Promise((ok, ng) => { r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); });
async function run(stores, mode, fn) {
  const idb = await db.openDB();
  const t = idb.transaction(stores, mode);
  const done = new Promise((ok, ng) => { t.oncomplete = ok; t.onerror = () => ng(t.error); t.onabort = () => ng(t.error || new Error('保存できませんでした')); });
  let r;
  try { r = await fn((s) => t.objectStore(s)); } catch (e) { try { t.abort(); } catch (_) { /* 既に終わっている */ } done.catch(() => {}); throw e; }
  await done;
  return r;
}

// ---------- 記録の見方 ----------
const isLocal = (store, key) => store === 'settings' && (LOCAL_SETTINGS.has(key) || LOCAL_SETTINGS.has(String(key).split(':')[0]));
// 比べる・送る時に外すもの。保存し直しただけの更新時刻や、受信を確認した時刻では同期を起こさない
const CAL_LOCAL = ['inboxStatus', 'inboxSeen', 'lastCheckAt'];
function outgoing(store, rec) {
  if (store === 'settings' && rec.key === 'calSync' && isObj(rec.value)) { const value = { ...rec.value }; CAL_LOCAL.forEach((k) => delete value[k]); return { ...rec, value }; }
  return rec;
}
function incoming(store, rec, cur) {
  if (store === 'settings' && rec.key === 'calSync' && cur?.value) { const value = { ...rec.value }; CAL_LOCAL.forEach((k) => { if (cur.value[k] !== undefined) value[k] = cur.value[k]; }); return { ...rec, value }; }
  return rec;
}
function hashOf(store, rec) {
  if (rec == null) return null;
  let v = outgoing(store, rec);
  if (store === 'rebuild') { const { updated_at, last_seen_at, ...row } = v.row || {}; v = { ...v, row }; } else if (store !== 'settings') { const { updatedAt, ...r } = v; v = r; }
  return hash(JSON.stringify(v));
}
const created = (store, r) => (store === 'rebuild' ? r.row?.created_at : r.createdAt);
const updated = (store, r) => (store === 'rebuild' ? r.row?.updated_at : r.updatedAt);
const untouched = (store, r) => { const a = ms(created(store, r)), b = ms(updated(store, r)); return a != null && b != null && b - a < 5000; }; // 作られたまま、本人が直していない
// 番号（id）と時刻を除いた中身。つなぐ前に両方の端末で別々に作られた同じ記録を見つける
function content(store, r) {
  if (store === 'rebuild') { const { id, created_at, updated_at, first_seen_at, last_seen_at, ...row } = r.row || {}; return `${r.table}|${stable(row)}`; }
  const { id, createdAt, updatedAt, ...v } = r; return stable(v);
}
function twinKey(store, r, joining) {
  if (store === 'exercises') return `n:${String(r.name || '').normalize('NFKC').replace(/\s/g, '')}`;
  if (store === 'recovery') return `d:${r.date}`; // 睡眠・体調は1日1件
  if (!joining || store === 'settings' || store === 'trainerLogs') return null;
  if (store === 'rebuild' && !r.row?.id) return null;
  if (store === 'weights') return `w:${r.date}|${r.weight}`; // 同じ日・同じ値の体重は同じ測定
  return `c:${hash(content(store, r))}`;
}

// 3者の統合：base（前回同期した内容）、mine（この端末）、theirs（届いた内容）。newer が 'mine' なら同じ項目の食い違いはこの端末を使う
export function merge3(base, mine, theirs, newer) {
  if (same(mine, theirs) || same(mine, base)) return theirs;
  if (same(theirs, base)) return mine;
  if (isObj(mine) && isObj(theirs)) {
    const b = isObj(base) ? base : {}, out = {};
    for (const k of new Set([...Object.keys(theirs), ...Object.keys(mine)])) {
      const inM = k in mine, inT = k in theirs;
      if (inM && inT) out[k] = merge3(b[k], mine[k], theirs[k], newer);
      else { const v = inM ? mine[k] : theirs[k]; if (!(k in b) || !same(v, b[k])) out[k] = v; } // 片方で消した項目：もう片方が変えていなければ消す
    }
    return out;
  }
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const id = (x) => (isObj(x) && x.id != null ? `i:${x.id}` : `v:${stable(x)}`);
    const map = (a) => new Map((Array.isArray(a) ? a : []).map((x) => [id(x), x]));
    const B = map(base), M = map(mine), T = map(theirs), out = [];
    for (const [k, x] of T) { if (M.has(k)) out.push(merge3(B.get(k), M.get(k), x, newer)); else if (!B.has(k) || !same(B.get(k), x)) out.push(x); }
    for (const [k, x] of M) if (!T.has(k) && (!B.has(k) || !same(B.get(k), x))) out.push(x);
    const at = (x) => (isObj(x) ? x.at || x.archivedAt || x.createdAt : null);
    if (out.length > 1 && out.every(at)) { const l = theirs.length > 1 ? theirs : mine; const desc = l.length > 1 && at(l[0]) > at(l[l.length - 1]); out.sort((p, q) => String(at(p)).localeCompare(String(at(q))) * (desc ? -1 : 1)); }
    return out;
  }
  return newer === 'mine' ? mine : theirs;
}
// 1日1件の記録：新しい方を使い、空いている項目だけもう一方で埋める
function fill(win, lose) { const o = { ...win }; for (const k of Object.keys(lose)) if (o[k] == null || o[k] === '' || (Array.isArray(o[k]) && !o[k].length)) o[k] = lose[k]; return o; }

// ---------- 接続情報・鍵 ----------
export const getConf = () => run('syncState', 'readonly', (s) => wait(s('syncState').get('conf')));
async function patchConf(p) { return run('syncState', 'readwrite', async (s) => { const c = await wait(s('syncState').get('conf')); if (!c) return null; const n = { ...c, ...p }; s('syncState').put(n); return n; }); }
const b64u = (s) => b64(te.encode(s)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
export const codeOf = (c) => `JT1.${b64u(JSON.stringify({ u: c.url, s: c.secret }))}`;
export function readCode(text) {
  const m = String(text || '').replace(/\s/g, '').match(/JT1\.([A-Za-z0-9_-]+)/);
  try { const j = JSON.parse(td.decode(unb64(m[1].replace(/-/g, '+').replace(/_/g, '/')))); if (/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(j.u) && /^[0-9a-f]{64}$/.test(j.s)) return { url: j.u, secret: j.s }; } catch (_) { /* 下で知らせる */ }
  throw new Error('同期コードが正しくありません。1台目で「同期コードをコピー」したものを、そのまま貼り付けてください');
}
let keyCache = {};
async function keysFor(secret) {
  if (keyCache.secret === secret) return keyCache;
  const base = await crypto.subtle.importKey('raw', Uint8Array.from(secret.match(/../g), (x) => parseInt(x, 16)), 'HKDF', false, ['deriveBits']);
  const bits = (info) => crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: te.encode('jiko-toushi-sync-v1'), info: te.encode(info) }, base, 256);
  keyCache = { secret, auth: hexOf(await bits('auth')),
    enc: await crypto.subtle.importKey('raw', await bits('data'), 'AES-GCM', false, ['encrypt', 'decrypt']),
    mac: await crypto.subtle.importKey('raw', await bits('name'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']) };
  return keyCache;
}
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());
const tagOf = async (K, store, key) => hexOf(await crypto.subtle.sign('HMAC', K.mac, te.encode(`${store}|${key}`)));
async function seal(K, tag, obj) {
  let body = te.encode(JSON.stringify(obj)), z = 0;
  if (typeof CompressionStream !== 'undefined') { body = await pipe(body, new CompressionStream('gzip')); z = 1; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(tag) }, K.enc, body));
  const out = new Uint8Array(13 + ct.length); out[0] = z; out.set(iv, 1); out.set(ct, 13);
  return b64(out);
}
async function unseal(K, tag, data) {
  const u = unb64(data);
  let body;
  try { body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u.subarray(1, 13), additionalData: te.encode(tag) }, K.enc, u.subarray(13))); } catch (_) { throw new Error('届いた記録を開けません（同期コードが違うか、壊れています）'); }
  if (u[0] === 1) body = await pipe(body, new DecompressionStream('gzip'));
  return JSON.parse(td.decode(body));
}

// ---------- 通信 ----------
const MSG = {
  unauthorized: '同期コードか合言葉が一致しません', no_db: 'Cloudflare側にデータベース（SYNC_DB）がまだ付いていません', not_found: 'Cloudflare側のコードが古いままです。新しいコードに入れ替えてください',
  not_configured: 'Cloudflare側に合言葉（TOKEN）がありません', already_open: 'この受信先では、別の同期コードで同期が始まっています', too_large: '1回に送れる大きさを超えました', db_error: 'Cloudflare側のデータベースでエラーが起きました。少し待ってからもう一度試してください',
};
async function call(url, token, method, path, body) {
  let r;
  try { r = await fetch(url + path, { method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body }); } catch (_) { throw Object.assign(new Error('Cloudflareに接続できません（電波を確認してください）'), { code: 'offline' }); }
  let j = null; try { j = await r.json(); } catch (_) { /* JSON でない応答 */ }
  if (!r.ok || !j?.ok) throw Object.assign(new Error(MSG[j?.error] || `Cloudflareからエラーが返りました（${r.status}）`), { code: j?.error || `http_${r.status}` });
  return j;
}
const cleanUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
export const checkServer = ({ url, token }) => call(cleanUrl(url), token, 'GET', '/sync/status');

// ---------- 開始・参加・解除 ----------
// 参加の前に、この端末の全記録をそのまま控えに取る（書き出せる）
async function snapshot() {
  const json = JSON.stringify(await db.exportAll());
  await run('syncState', 'readwrite', (s) => { s('syncState').put({ id: 'before', at: new Date().toISOString(), json }); });
}
export const getSnapshot = () => run('syncState', 'readonly', (s) => wait(s('syncState').get('before')));
async function connect(url, secret) {
  await snapshot();
  await run(['syncState', 'syncMeta'], 'readwrite', (s) => {
    s('syncMeta').clear();
    s('syncState').put({ id: 'conf', url, secret, cur: { s: 0, k: '' }, joining: true, since: new Date().toISOString(), lastOkAt: null, lastError: null });
  });
  return syncNow({ full: true });
}
export async function startNew({ url, token, reset = false }) {
  const u = cleanUrl(url), secret = hexOf(crypto.getRandomValues(new Uint8Array(32)));
  const K = await keysFor(secret);
  await call(u, token, 'POST', '/sync/open', JSON.stringify({ auth: K.auth, reset }));
  return connect(u, secret);
}
export async function join(text) {
  const c = readCode(text);
  const K = await keysFor(c.secret);
  await call(c.url, K.auth, 'GET', '/sync/pull?s=999999999999&k='); // コードが合っているかだけ先に確かめる
  return connect(c.url, c.secret);
}
export async function leave() { await run(['syncState', 'syncMeta'], 'readwrite', (s) => { s('syncState').delete('conf'); s('syncMeta').clear(); }); emit(); }

// ---------- この端末の変更を見つける ----------
const mk = (store, key) => `${store}|${key}`;
const fresh = (store, key) => ({ k: mk(store, key), store, key, hash: null, lhash: null, seq: 0, mod: 0 });
async function scan(stores) {
  for (const store of stores) {
    await run([store, 'syncMeta'], 'readwrite', async (s) => {
      const [recs, metas] = await Promise.all([wait(s(store).getAll()), wait(s('syncMeta').getAll(IDBKeyRange.bound(`${store}|`, `${store}|\uffff`)))]);
      const M = new Map(metas.map((m) => [m.key, m])), now = Date.now();
      for (const r of recs) {
        const key = r[keyName(store)];
        if (isLocal(store, key)) continue;
        const m = M.get(key) || fresh(store, key), h = hashOf(store, r);
        M.delete(key);
        if (m.lhash === h) continue;
        m.lhash = h; m.mod = ms(updated(store, r)) || now;
        s('syncMeta').put(m);
      }
      for (const m of M.values()) if (m.lhash !== null) { if (!m.seq && !m.hash) s('syncMeta').delete(m.k); else { m.lhash = null; m.mod = now; s('syncMeta').put(m); } }
    });
  }
}
const allMeta = () => run('syncMeta', 'readonly', (s) => wait(s('syncMeta').getAll()));
const isDirty = (m) => m.lhash !== m.hash;

// ---------- 届いた記録を反映する ----------
// 両方の端末で別々に作られた同じ記録（初期登録の種目・体重など）を、届いた側の番号にそろえる。参照している記録の番号も一緒に直す
async function unify(items, joining) {
  const pairs = new Map(); // 古い番号 → 新しい番号
  const moved = [];
  const byStore = {};
  for (const it of items) if (!it.o.d && twinKey(it.o.s, it.o.v, joining)) (byStore[it.o.s] ||= []).push(it.o);
  for (const [store, list] of Object.entries(byStore)) {
    await run([store, 'syncMeta'], 'readonly', async (s) => {
      const local = await wait(s(store).getAll());
      const have = new Set(local.map((r) => r[keyName(store)]));
      const incomingKeys = new Set(list.map((o) => o.k));
      if (!list.some((o) => !have.has(o.k))) return;
      const synced = new Set((await wait(s('syncMeta').getAll(IDBKeyRange.bound(`${store}|`, `${store}|\uffff`)))).filter((m) => m.seq).map((m) => m.key));
      const pool = new Map();
      for (const r of local) { const key = r[keyName(store)]; if (synced.has(key) || incomingKeys.has(key)) continue; const t = twinKey(store, r, joining); if (t) (pool.get(t) || pool.set(t, []).get(t)).push(r); }
      for (const o of list) {
        if (have.has(o.k)) continue;
        const r = pool.get(twinKey(store, o.v, joining))?.shift();
        if (!r) continue;
        const from = store === 'rebuild' ? r.row.id : r.id, to = store === 'rebuild' ? o.v.row.id : o.v.id;
        if (typeof from !== 'string' || typeof to !== 'string' || from.length < 10) continue;
        pairs.set(from, to); moved.push(store);
      }
    });
  }
  if (!pairs.size) return;
  const re = new RegExp([...pairs.keys()].map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  await run([...db.STORES, 'syncMeta'], 'readwrite', async (s) => {
    for (const store of db.STORES) {
      if (store === 'photos' && !moved.includes('photos')) continue;
      for (const r of await wait(s(store).getAll())) {
        const before = JSON.stringify(r), after = before.replace(re, (x) => pairs.get(x));
        if (after === before) continue;
        const n = JSON.parse(after), k0 = r[keyName(store)], k1 = n[keyName(store)];
        if (k0 !== k1) { s(store).delete(k0); s('syncMeta').delete(mk(store, k0)); }
        s(store).put(n);
      }
    }
  });
}

function putTrash(s, store, rec, why) {
  if (!rec || store === 'trainerLogs' || (store === 'settings' && NO_TRASH_SETTINGS.test(rec.key))) return;
  s('syncTrash').put({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, at: new Date().toISOString(), store, why, rec });
}
async function applyItem(o, seq, joining) {
  const { s: store, k: key } = o;
  if (!db.STORES.includes(store) || isLocal(store, key)) return false;
  return run([store, 'syncMeta', 'syncTrash'], 'readwrite', async (s) => {
    const [cur, m0] = await Promise.all([wait(s(store).get(key)), wait(s('syncMeta').get(mk(store, key)))]);
    const m = m0 || fresh(store, key);
    if (seq <= m.seq) return false;
    const mine = hashOf(store, cur), theirs = o.d ? null : hashOf(store, o.v);
    const oldHash = m.hash, wasSynced = m.seq > 0, base = m.base;
    m.seq = seq; m.hash = theirs;
    if (store === 'settings') m.base = o.d ? undefined : o.v.value;
    const keep = (v, mod) => { m.lhash = hashOf(store, v); m.mod = mod; s('syncMeta').put(m); };
    if (mine === theirs) { keep(cur, o.m); return false; }
    if (wasSynced && theirs === oldHash) { keep(cur, m0.mod); return false; } // 中身は前回のまま届いた：この端末の変更を残す
    const take = () => { if (o.d) s(store).delete(key); else s(store).put(incoming(store, o.v, cur)); keep(o.d ? null : o.v, o.m); return true; };
    const changedHere = wasSynced ? mine !== oldHash : cur != null;
    if (!changedHere) { if (o.d) putTrash(s, store, cur, '削除'); return take(); }
    // ここから、この端末でも変わっていた場合
    if (cur == null) return take();                                   // ここで削除・向こうで編集 → 編集を残す
    if (o.d) { keep(cur, m0?.mod || Date.now()); return false; }      // ここで編集・向こうで削除 → 編集を残す（次の送信で戻る）
    const myMod = ms(updated(store, cur)) || (m0?.lhash === mine && m0.mod) || Date.now();
    if (store === 'settings') {
      if (MERGE_SETTINGS.has(key) || (wasSynced && MERGE_AFTER_JOIN.has(key))) {
        const v = { ...cur, value: merge3(base, outgoing(store, cur).value, o.v.value, wasSynced && myMod > o.m ? 'mine' : 'theirs') };
        s(store).put(incoming(store, v, cur)); keep(v, Math.max(myMod, o.m)); return true;
      }
      if (wasSynced && myMod > o.m) { putTrash(s, store, o.v, '同時に変更'); keep(cur, myMod); return false; }
      putTrash(s, store, cur, joining ? '最初の統合' : '同時に変更'); return take();
    }
    if (content(store, cur) === content(store, o.v)) return take();
    let mineWins = myMod > o.m;
    if (!wasSynced && untouched(store, cur) !== untouched(store, o.v)) mineWins = untouched(store, o.v); // 作られたままの初期値より、本人が直した方
    else if (!wasSynced && untouched(store, cur) && untouched(store, o.v) && store !== 'recovery') mineWins = false;
    const [win, lose] = mineWins ? [cur, o.v] : [o.v, cur];
    const out = store === 'recovery' ? { ...fill(win, lose), id: key } : win;
    if (wasSynced || !untouched(store, lose) || store === 'recovery') putTrash(s, store, lose, joining ? '最初の統合' : '同時に変更');
    s(store).put(out); keep(out, mineWins ? myMod : o.m);
    return !mineWins || out !== cur;
  });
}

async function pull(conf, K, touched) {
  let cur = conf.cur;
  for (;;) {
    const j = await call(conf.url, K.auth, 'GET', `/sync/pull?s=${cur.s}&k=${cur.k}`);
    if (!j.items.length) break;
    const items = [];
    for (const x of j.items) items.push({ seq: x.seq, o: await unseal(K, x.k, x.data) });
    for (const part of [items.filter((x) => x.o.s === 'exercises'), items.filter((x) => x.o.s !== 'exercises')]) {
      if (!part.length) continue;
      await unify(part, conf.joining);
      for (const { o, seq } of part) if (await applyItem(o, seq, conf.joining)) touched.add(o.s);
    }
    const last = j.items[j.items.length - 1];
    cur = { s: last.seq, k: last.k };
    await patchConf({ cur });
    if (!j.more) break;
  }
  return cur;
}

async function push(conf, K, cur) {
  const dirty = (await allMeta()).filter(isDirty).sort((a, b) => ORDER.indexOf(a.store) - ORDER.indexOf(b.store));
  let conflict = false; const tooBig = [];
  let batch = [], size = 0;
  const flush = async () => {
    if (!batch.length) return;
    const r = await call(conf.url, K.auth, 'POST', '/sync/push', `[${batch.map((x) => x.json).join()}]`);
    const saved = new Set(r.saved);
    await run('syncMeta', 'readwrite', async (s) => {
      for (const x of batch) {
        if (!saved.has(x.tag)) { conflict = true; continue; }
        const m = (await wait(s('syncMeta').get(x.m.k))) || x.m;
        m.seq = r.seq; m.hash = x.h; if (x.m.store === 'settings') m.base = x.base;
        s('syncMeta').put(m); // 送っている間に変わっていれば lhash が違うので、次の回で送る
      }
    });
    if (r.seq === cur.s + 1) { cur = { s: r.seq, k: '~' }; await patchConf({ cur }); } // 間に他の端末の変更が無い時は、自分が送った分を受け取り直さない
    batch = []; size = 0;
  };
  for (const m of dirty) {
    const rec = await run(m.store, 'readonly', (s) => wait(s(m.store).get(m.key)));
    const v = rec == null ? null : outgoing(m.store, rec);
    const tag = await tagOf(K, m.store, m.key);
    const d = await seal(K, tag, v ? { s: m.store, k: m.key, m: m.mod, v } : { s: m.store, k: m.key, m: m.mod, d: 1 });
    if (d.length > MAX_ITEM) { tooBig.push(m); continue; }
    if (size + d.length > CHUNK || batch.length >= 300) await flush();
    batch.push({ m, tag, h: v ? hashOf(m.store, v) : null, base: v?.value, json: JSON.stringify({ k: tag, b: m.seq, d }) }); size += d.length + 100;
  }
  await flush();
  return { conflict, tooBig: tooBig.length };
}

// ---------- 同期の実行 ----------
let running = null, again = false;
const dirtyStores = new Set(db.STORES);
export const isRunning = () => !!running;
const emit = () => window.dispatchEvent(new CustomEvent('sync-status'));
// 戻り値 { ok, changed:[反映したストア], message } 。未設定なら null
export function syncNow({ full = false } = {}) {
  if (full) db.STORES.forEach((s) => dirtyStores.add(s));
  if (running) { again = true; return running; }
  const work = async () => {
    let conf = await getConf();
    if (!conf) return null;
    const touched = new Set(), st = { ok: true, changed: [], message: '' };
    try {
      const K = await keysFor(conf.secret);
      let tooBig = 0;
      for (let i = 0; i < 6; i++) {
        again = false;
        const list = [...dirtyStores]; dirtyStores.clear();
        try { await scan(list); } catch (e) { list.forEach((s) => dirtyStores.add(s)); throw e; }
        const n = touched.size;
        const cur = await pull(conf, K, touched);
        if (conf.joining || touched.size > n) await scan(db.STORES); // 番号をそろえた記録・統合した記録を数え直す
        const r = await push(conf, K, cur);
        tooBig = r.tooBig;
        conf = await patchConf(conf.joining && !r.conflict ? { joining: false } : {});
        if (!conf) return null;
        if (!r.conflict && !again) break;
      }
      await patchConf({ lastOkAt: new Date().toISOString(), lastError: null, tooBig });
      await prune();
    } catch (e) {
      st.ok = false; st.message = e.message || '同期できませんでした'; st.code = e.code;
      await patchConf({ lastError: { at: new Date().toISOString(), message: st.message, code: e.code || null } }).catch(() => {});
    }
    st.changed = [...touched];
    for (const store of touched) window.dispatchEvent(new CustomEvent('db-change', { detail: { store, remote: true } }));
    return st;
  };
  running = (navigator.locks ? navigator.locks.request('jiko-sync', work) : work()).finally(() => { running = null; emit(); });
  emit();
  return running;
}

// ---------- 控え（上書き・削除された記録） ----------
async function prune() {
  const limit = new Date(Date.now() - TRASH_DAYS * 86400000).toISOString();
  await run('syncTrash', 'readwrite', async (s) => { for (const x of await wait(s('syncTrash').getAll())) if (x.at < limit) s('syncTrash').delete(x.id); });
}
export const listTrash = async () => (await run('syncTrash', 'readonly', (s) => wait(s('syncTrash').getAll()))).sort((a, b) => b.at.localeCompare(a.at));
// 控えを戻す。今ある記録は入れ替えで控えに移す
export async function restoreTrash(id) {
  const store = await run([...db.STORES, 'syncTrash'], 'readwrite', async (s) => {
    const x = await wait(s('syncTrash').get(id)); if (!x) return null;
    const now = new Date().toISOString(), rec = x.store === 'rebuild' ? { ...x.rec, row: { ...x.rec.row, updated_at: now } } : x.store === 'settings' ? x.rec : { ...x.rec, updatedAt: now };
    const cur = await wait(s(x.store).get(rec[keyName(x.store)]));
    s(x.store).put(incoming(x.store, rec, cur)); s('syncTrash').delete(id);
    putTrash(s, x.store, cur, '入れ替え');
    return x.store;
  });
  if (store) window.dispatchEvent(new CustomEvent('db-change', { detail: { store } }));
}

export async function status() {
  const conf = await getConf();
  if (!conf) return { on: false };
  const metas = await allMeta();
  const count = (f) => metas.filter((m) => m.lhash !== null && f(m)).length;
  return { on: true, conf, running: isRunning(), pending: metas.filter(isDirty).length,
    counts: { 体重: count((m) => m.store === 'weights'), 筋トレ: count((m) => m.store === 'sessions'), 食事: count((m) => m.store === 'meals'), 写真: count((m) => m.store === 'photos'), 全部: count((m) => m.store !== 'settings' && m.store !== 'trainerLogs') } };
}

// ---------- 自動同期 ----------
// 起動時・アプリに戻った時・記録を変えた2秒後・表示している間は1分ごと
export function initSync(onRemote) {
  let timer = null;
  const go = async (opt) => { const st = await syncNow(opt).catch(() => null); if (st?.changed.length) onRemote(st.changed); };
  const later = (t = 2000) => { clearTimeout(timer); timer = setTimeout(go, t); };
  window.addEventListener('db-change', (e) => {
    const s = e.detail?.store;
    if (!db.STORES.includes(s) || e.detail.remote) return;
    dirtyStores.add(s);
    if (running) again = true; else later();
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') go({ full: true }); else if (timer) { clearTimeout(timer); timer = null; go(); } });
  window.addEventListener('online', () => go());
  setInterval(() => { if (document.visibilityState === 'visible' && navigator.onLine !== false) go(); }, 60 * 1000);
  return go({ full: true });
}
