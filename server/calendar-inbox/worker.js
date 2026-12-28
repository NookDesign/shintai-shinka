// 自己投資 — カレンダー受信API（Cloudflare Workers 無料枠 ＋ Workers KV）
// 流れ：iPhoneのショートカットが Appleカレンダーの予定を POST /push で送る → ここで一時保管 →
//       自己投資を開くと GET /pull で受け取り、端末（IndexedDB）に取り込んだら POST /ack で消す。
// ・保管するのは送られたテキストだけ（最大30日で自動削除）。カレンダーやTaskaには何も書き込まない。
// ・合言葉（環境変数 TOKEN、ダッシュボードで「シークレット」として登録）が一致しない要求はすべて拒否。
// ・読み取り（pull/ack）はアプリのURL（ALLOWED_ORIGIN）からだけ許可（CORS）。
// 必要な設定：KV名前空間を作って変数名 INBOX で紐付け、シークレット TOKEN（自己投資の画面で作った合言葉）を登録。
//
// もう1つの役割：iPhone と iPad の記録の同期（/sync/…、D1 データベースを変数名 SYNC_DB で紐付けた時だけ動く）。
// ・記録は端末の中で暗号化されてから届く。ここには暗号文しか無く、鍵（同期コード）は端末にしか無いので、中身は読めない。
// ・書き込みは「その端末が最後に見た版（b）」が今の版と同じ時だけ通す。違えば書かずに知らせ、端末側で統合してから送り直す（上書きで消えない）。
const MAX_BYTES = 1_000_000;            // 1回に送れる大きさ（約1MB。1年分でも足りる量）
const TTL = 30 * 24 * 3600;             // 受け取られなかったデータは30日で消える
const ALLOWED_ORIGIN = 'https://nookdesign.github.io';

const enc = new TextEncoder();
async function sameToken(a, b) {        // 長さや中身で比較時間が変わらない比較
  const [x, y] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(a || '')), crypto.subtle.digest('SHA-256', enc.encode(b || ''))]);
  const u = new Uint8Array(x), v = new Uint8Array(y); let d = 0;
  for (let i = 0; i < u.length; i++) d |= u[i] ^ v[i];
  return d === 0 && !!a && !!b;
}
const cors = (origin) => (origin === ALLOWED_ORIGIN ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {});
const json = (obj, status, origin) => new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors(origin) } });

const SYNC_MAX = 1_950_000;             // 1回の送信の上限（D1 の1つの値の上限 2MB に収める）
const PAGE_BYTES = 1_000_000;           // 1回の受け取りの目安
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const bearer = (req) => (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');

// ---------- ニュース（GET /news）：配信元のRSSから見出しとリンクだけを集めて、本人のアプリにだけ返す ----------
// ・本文や画像は取らない。合言葉が一致した時だけ返す（公開の再配信はしない）。30分は保管した分を返し、配信元への負担を減らす。
const gn = (q) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&hl=ja&gl=JP&ceid=JP:ja`;
const FEEDS = [
  ['biz', 'ITmedia ビジネスオンライン', 'https://rss.itmedia.co.jp/rss/2.0/business.xml'],
  ['biz', '東洋経済オンライン', 'https://toyokeizai.net/list/feed/rss'],
  ['money', 'Google ニュース', 'https://news.google.com/rss/headlines/section/topic/BUSINESS?hl=ja&gl=JP&ceid=JP:ja'],
  ['money', 'Google ニュース', gn('(intitle:税金 OR intitle:年金 OR intitle:家計 OR intitle:確定申告 OR intitle:個人事業主) when:4d')],
  ['ai', 'ITmedia AI＋', 'https://rss.itmedia.co.jp/rss/2.0/aiplus.xml'],
  ['ai', 'ITmedia NEWS', 'https://rss.itmedia.co.jp/rss/2.0/news_bursts.xml'],
  ['used', 'Google ニュース', gn('(intitle:古着 OR intitle:リユース OR intitle:メルカリ) -逮捕 -容疑 when:7d')],
  ['used', 'Google ニュース', gn('intitle:ロレックス -逮捕 -容疑 -詐取 -求刑 -起訴 when:10d')],
];
const unent = (s) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => { const c = parseInt(n, x ? 16 : 10); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
function parseFeed(xml, cat, label) {
  const out = []; let at = 0;
  while (out.length < 25) { // 正規表現を全体にかけず、記事を1件ずつ切り出す（無料枠の計算時間に収める）
    const s = xml.indexOf('<item', at); if (s < 0) break;
    const e = xml.indexOf('</item>', s); if (e < 0) break;
    const x = xml.slice(s, e); at = e + 7;
    const tag = (t) => { const a = x.indexOf(`<${t}`); if (a < 0) return ''; const b = x.indexOf('>', a) + 1, c = x.indexOf(`</${t}>`, b); return c < 0 ? '' : unent(x.slice(b, c)); };
    let title = tag('title'); const link = tag('link'), src = tag('source') || label, t = Date.parse(tag('pubDate') || tag('dc:date'));
    if (src !== label && title.endsWith(` - ${src}`)) title = title.slice(0, -src.length - 3);
    let c = cat;
    const tk = title.match(/^(.*?) \| ([^|]+) \| 東洋経済オンライン$/); // 題名の後ろに分野が付いている。ビジネスと経済だけ使う
    if (tk) { title = tk[1]; c = tk[2] === 'ビジネス' ? 'biz' : /経済/.test(tk[2]) ? 'money' : ''; }
    if (c && title && /^https?:\/\//.test(link)) out.push({ cat: c, title: title.slice(0, 140), link: link.replace(/^http:/, 'https:'), src: src.split(' | ')[0].slice(0, 40), at: t ? new Date(t).toISOString() : '' });
  }
  return out;
}
async function news(env, origin) {
  const old = await env.INBOX.get('news:v1', 'json');
  if (old && Date.now() - Date.parse(old.at) < 30 * 60000) return json({ ok: true, ...old }, 200, origin);
  const got = await Promise.all(FEEDS.map(async ([cat, label, u]) => {
    try { const r = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'personal-news-reader/1.0' } }); return r.ok ? parseFeed(await r.text(), cat, label) : []; } catch (_) { return []; }
  }));
  const seen = new Set(), n = {}, items = [];
  for (const x of got.flat().sort((a, b) => b.at.localeCompare(a.at))) {
    const k = x.title.replace(/[\s　「」【】]/g, '').slice(0, 30);
    if (seen.has(k) || (n[x.cat] = (n[x.cat] || 0) + 1) > 15) continue;
    seen.add(k); items.push(x);
  }
  if (!items.length) return old ? json({ ok: true, ...old }, 200, origin) : json({ ok: false, error: 'no_news' }, 502, origin);
  const v = { at: new Date().toISOString(), items };
  await env.INBOX.put('news:v1', JSON.stringify(v), { expirationTtl: 3 * 24 * 3600 });
  return json({ ok: true, ...v }, 200, origin);
}

async function sync(req, env, url, origin) {
  const db = env.SYNC_DB;
  // 同期の開始・状態の確認だけは合言葉 TOKEN で行う。記録の読み書きは同期コードから作った別の鍵で行う
  if (url.pathname === '/sync/status' || url.pathname === '/sync/open') {
    if (!env.TOKEN) return json({ ok: false, error: 'not_configured' }, 500, origin);
    if (!(await sameToken(bearer(req), env.TOKEN))) return json({ ok: false, error: 'unauthorized' }, 401, origin);
    if (!db) return json({ ok: false, error: 'no_db' }, 503, origin);
    await db.batch([
      db.prepare('CREATE TABLE IF NOT EXISTS sync_meta (k TEXT PRIMARY KEY, v)'),
      db.prepare('CREATE TABLE IF NOT EXISTS sync_items (k TEXT PRIMARY KEY, seq INTEGER NOT NULL, prev INTEGER, n INTEGER, data TEXT NOT NULL)'),
      db.prepare('CREATE INDEX IF NOT EXISTS sync_seq ON sync_items (seq, k)'),
      db.prepare("INSERT OR IGNORE INTO sync_meta (k, v) VALUES ('seq', 0)"),
    ]);
    const cur = await db.prepare("SELECT v FROM sync_meta WHERE k = 'auth'").first('v');
    if (url.pathname === '/sync/status') return json({ ok: true, opened: !!cur }, 200, origin);
    if (req.method !== 'POST') return json({ ok: false, error: 'method' }, 405, origin);
    let b = {}; try { b = await req.json(); } catch (_) { /* 下の確認で拒否 */ }
    if (!/^[0-9a-f]{64}$/.test(b.auth || '')) return json({ ok: false, error: 'bad_json' }, 400, origin);
    const mine = await hex(b.auth);
    if (cur && cur !== mine && !b.reset) return json({ ok: false, error: 'already_open' }, 409, origin);
    if (cur !== mine) await db.batch([
      db.prepare('DELETE FROM sync_items'),
      db.prepare("INSERT INTO sync_meta (k, v) VALUES ('auth', ?1) ON CONFLICT(k) DO UPDATE SET v = excluded.v").bind(mine),
    ]);
    return json({ ok: true }, 200, origin);
  }

  if (!db) return json({ ok: false, error: 'no_db' }, 503, origin);
  let auth = null;
  try { auth = await db.prepare("SELECT v FROM sync_meta WHERE k = 'auth'").first('v'); } catch (_) { /* まだ表が無い */ }
  if (!auth || !(await sameToken(await hex(bearer(req)), auth))) return json({ ok: false, error: 'unauthorized' }, 401, origin);

  // 受け取り：前回の続き（s = 版、k = 同じ版の中の位置）から、版の古い順に
  if (req.method === 'GET' && url.pathname === '/sync/pull') {
    const s = Number(url.searchParams.get('s')) || 0, k = url.searchParams.get('k') || '';
    const { results: heads } = await db.prepare('SELECT n FROM sync_items WHERE (seq, k) > (?1, ?2) ORDER BY seq, k LIMIT 400').bind(s, k).all();
    let take = 0, bytes = 0;
    while (take < heads.length && (take === 0 || bytes + heads[take].n <= PAGE_BYTES)) bytes += heads[take++].n;
    if (!take) return json({ ok: true, items: [], more: false }, 200, origin);
    const { results: items } = await db.prepare('SELECT k, seq, data FROM sync_items WHERE (seq, k) > (?1, ?2) ORDER BY seq, k LIMIT ?3').bind(s, k, take).all();
    return json({ ok: true, items, more: take < heads.length || heads.length === 400 }, 200, origin);
  }
  // 送信：[{ k, b: 端末が最後に見た版（無ければ0）, d: 暗号文 }]。通ったものだけ saved に返す
  if (req.method === 'POST' && url.pathname === '/sync/push') {
    const text = await req.text();
    if (text.length > SYNC_MAX) return json({ ok: false, error: 'too_large' }, 413, origin);
    if (text[0] !== '[') return json({ ok: false, error: 'bad_json' }, 400, origin);
    const r = await db.batch([ // batch は1つの取引として実行される
      db.prepare("UPDATE sync_meta SET v = v + 1 WHERE k = 'seq'"),
      db.prepare(`INSERT INTO sync_items (k, seq, prev, n, data)
        SELECT json_extract(j.value, '$.k'), (SELECT v FROM sync_meta WHERE k = 'seq'), json_extract(j.value, '$.b'), length(json_extract(j.value, '$.d')), json_extract(j.value, '$.d')
        FROM json_each(?1) AS j WHERE length(json_extract(j.value, '$.k')) = 64
        ON CONFLICT(k) DO UPDATE SET seq = excluded.seq, prev = excluded.prev, n = excluded.n, data = excluded.data WHERE sync_items.seq = excluded.prev`).bind(text),
      db.prepare("SELECT k FROM sync_items WHERE seq = (SELECT v FROM sync_meta WHERE k = 'seq')"),
      db.prepare("SELECT v FROM sync_meta WHERE k = 'seq'"),
    ]);
    return json({ ok: true, seq: r[3].results[0].v, saved: r[2].results.map((x) => x.k) }, 200, origin);
  }
  return json({ ok: false, error: 'not_found' }, 404, origin);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
    if (url.pathname.startsWith('/sync/')) {
      try { return await sync(req, env, url, origin); } catch (e) { console.error(e); return json({ ok: false, error: 'db_error' }, 500, origin); }
    }
    if (!env.TOKEN || !env.INBOX) return json({ ok: false, error: 'not_configured' }, 500, origin);
    const auth = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!(await sameToken(auth, env.TOKEN))) return json({ ok: false, error: 'unauthorized' }, 401, origin);

    // 受信（ショートカットから）。本文はテキスト・JSONどちらでも、そのまま保管する
    if (req.method === 'POST' && url.pathname === '/push') {
      const len = Number(req.headers.get('Content-Length') || 0);
      if (len > MAX_BYTES) return json({ ok: false, error: 'too_large' }, 413, origin);
      const text = await req.text();
      if (enc.encode(text).length > MAX_BYTES) return json({ ok: false, error: 'too_large' }, 413, origin);
      if (!text.trim()) return json({ ok: false, error: 'empty' }, 400, origin);
      const at = new Date().toISOString();
      const id = `b:${at}:${crypto.randomUUID().slice(0, 8)}`;   // 時刻順に並ぶキー
      await env.INBOX.put(id, text, { expirationTtl: TTL, metadata: { at, bytes: text.length } });
      return json({ ok: true, id, at }, 200, origin);
    }
    // 受け取り（自己投資から）。古い順に最大20件
    if (req.method === 'GET' && url.pathname === '/pull') {
      const list = await env.INBOX.list({ prefix: 'b:', limit: 20 });
      const batches = [];
      for (const k of list.keys) { const text = await env.INBOX.get(k.name); if (text !== null) batches.push({ id: k.name, at: k.metadata?.at || null, text }); }
      return json({ ok: true, batches, more: !list.list_complete }, 200, origin);
    }
    // 取り込み済みの削除（自己投資から）
    if (req.method === 'POST' && url.pathname === '/ack') {
      let ids = [];
      try { ids = (await req.json()).ids || []; } catch (_) { return json({ ok: false, error: 'bad_json' }, 400, origin); }
      ids = ids.filter((x) => typeof x === 'string' && x.startsWith('b:')).slice(0, 50);
      await Promise.all(ids.map((k) => env.INBOX.delete(k)));
      return json({ ok: true, deleted: ids.length }, 200, origin);
    }
    if (req.method === 'GET' && url.pathname === '/news') return news(env, origin);
    if (req.method === 'GET' && url.pathname === '/ping') return json({ ok: true }, 200, origin);
    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
};
