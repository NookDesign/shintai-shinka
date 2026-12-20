// 自己投資 — カレンダー受信API（Cloudflare Workers 無料枠 ＋ Workers KV）
// 流れ：iPhoneのショートカットが Appleカレンダーの予定を POST /push で送る → ここで一時保管 →
//       自己投資を開くと GET /pull で受け取り、端末（IndexedDB）に取り込んだら POST /ack で消す。
// ・保管するのは送られたテキストだけ（最大30日で自動削除）。カレンダーやTaskaには何も書き込まない。
// ・合言葉（環境変数 TOKEN、ダッシュボードで「シークレット」として登録）が一致しない要求はすべて拒否。
// ・読み取り（pull/ack）はアプリのURL（ALLOWED_ORIGIN）からだけ許可（CORS）。
// 必要な設定：KV名前空間を作って変数名 INBOX で紐付け、シークレット TOKEN（自己投資の画面で作った合言葉）を登録。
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

export default {
  async fetch(req, env) {
    const url = new URL(req.url), origin = req.headers.get('Origin') || '';
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(origin) });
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
    if (req.method === 'GET' && url.pathname === '/ping') return json({ ok: true }, 200, origin);
    return json({ ok: false, error: 'not_found' }, 404, origin);
  },
};
