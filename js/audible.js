// 自己投資 — Audible 連携（作品の登録・作品別の起動・聴取時間の計測）
// Audible には公開された公式APIがないため、Amazon のログイン情報は一切扱わない。
//  ・作品登録：作品ページのURL・ASIN・ショートカットで取得した作品情報（JSON）を貼り付けて追加（ASIN で重複防止）
//  ・計測：本棚で作品をタップした時刻を保存 → Audible を開く → 自己投資に戻ったら「記録する」で確定
//    記録されるのは「開いてから戻るまでの経過時間」（実際に聴いた時間ではない）→ time_basis:'elapsed'（推定）
//  ・保存：js/books.js（books 表・learning_logs 表）。時間管理・日報・思考・自己成長は learning_logs から合計する
import * as db from './db.js';
import { listBooks, getBook, saveBook, logLearning } from './books.js';
import { h, esc, modal, toast } from './util.js';

// ── 作品情報の読み取り ──
// ASIN：Audible の作品番号（英数字10桁。オーディオブックは B0… か数字で始まるものが多い）
const ASIN_RE = /(?:^|[\/=?&#\s])([A-Z0-9]{10})(?=$|[\/?&#\s])/;
export function parseAsin(text) {
  const s = String(text || '').trim();
  const m = s.match(/asin=([A-Z0-9]{10})/i) || s.match(ASIN_RE);
  if (!m) return null;
  const a = m[1].toUpperCase();
  return /\d/.test(a) ? a : null; // 英字だけの10文字（普通の単語）は除外
}
// 作品ページURL（/pd/書名-オーディオブック/ASIN）から書名の候補を取り出す（あくまで候補。本人が直せる）
export function titleFromUrl(text) {
  const m = String(text || '').match(/\/pd\/([^\/?#]+)\/[A-Z0-9]{10}/i);
  if (!m) return '';
  let t = m[1];
  try { t = decodeURIComponent(t); } catch (_) {}
  return t.replace(/-?オーディオブック$/, '').replace(/-Audiobook$/i, '').replace(/-/g, ' ').trim();
}
const firstUrl = (text) => (String(text || '').match(/https?:\/\/[^\s"'<>]+/) || [null])[0];
// ショートカットの結果（Audible 作品情報API の JSON そのまま、または {asin,title,author,cover}）を読む
export function parseShared(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  if (raw.startsWith('{')) {
    try {
      const j = JSON.parse(raw);
      const p = j.product || j;
      const asin = p.asin ? String(p.asin).toUpperCase() : null;
      if (asin) {
        const imgs = p.product_images || {};
        const cover = p.cover || imgs['500'] || imgs['252'] || Object.values(imgs)[0] || null;
        const author = p.author || (Array.isArray(p.authors) ? p.authors.map((a) => a.name).filter(Boolean).join('、') : '');
        return { asin, title: p.title ? String(p.title) + (p.subtitle ? `　${p.subtitle}` : '') : '', author, cover, url: p.url || null, from: 'json' };
      }
    } catch (_) { /* JSON でなければ下へ */ }
  }
  const asin = parseAsin(raw);
  if (!asin) return null;
  const url = firstUrl(raw);
  return { asin, title: titleFromUrl(url || raw), author: '', cover: null, url, from: url ? 'url' : 'asin' };
}

// ── 起動方法（実機で確かめて選ぶ。既定は作品ページ） ──
export const LAUNCH = {
  pd: { label: '作品ページを開く（推奨）', note: 'audible.co.jp の作品ページ。Audibleアプリで開くか、Safariで開くかは端末によります' },
  smart: { label: 'Audibleアプリの作品画面を開く（試験中）', note: 'Audible の共有リンク形式。日本のストアで動くか未確認です' },
  app: { label: 'Audibleアプリを開くだけ', note: '作品はアプリ内で選びます（作品指定なし）' },
};
export function launchUrl(book, mode) {
  const asin = book.asin;
  if (mode === 'app') return 'audible://';
  if (!asin) return book.audible_url || 'https://www.audible.co.jp/library/titles';
  if (mode === 'smart') return `https://audible.smart.link/aexglzp2n?asin=${asin}&marketplace_domain=.co.jp&source_code=Deep-link_Banner`;
  return `https://www.audible.co.jp/pd/${asin}`;
}
export const DEFAULT_PREFS = { launch: 'pd', capMin: 180 };
export async function prefs() { return { ...DEFAULT_PREFS, ...(await db.getSetting('audiblePrefs', {})) }; }
export const savePrefs = (p) => db.setSetting('audiblePrefs', p);

// ── 計測（開始時刻は端末内に即保存：画面遷移の直前でも確実に残すため localStorage を使う） ──
const KEY = 'jikotoshi.audibleTimer';
export function getTimer() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (_) { return null; } }
function setTimer(t) { if (t) localStorage.setItem(KEY, JSON.stringify(t)); else localStorage.removeItem(KEY); window.dispatchEvent(new CustomEvent('audible-timer')); }
export const clearTimer = () => setTimer(null);
export const elapsedSec = (t, now = Date.now()) => Math.max(0, Math.round((now - Date.parse(t.start)) / 1000));

// 作品をタップした瞬間に呼ぶ（同期で保存してから、リンクの既定動作で Audible を開く）
// 別の作品を計測中なら false を返す（先に確定してもらう）
export function startTimer(book) {
  const cur = getTimer();
  if (cur && cur.bookId !== book.id) return false;
  if (!cur) setTimer({ bookId: book.id, title: book.title, start: new Date().toISOString() });
  return true;
}

const hm = (min) => { const m = Math.round(min); return m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? `${m % 60}分` : ''}` : `${m}分`; };
export const minutesLabel = hm;
const clock = (iso) => { const d = new Date(iso); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

// 確定の画面。戻ってきたとき・計測中カードから呼ぶ。結果: 'saved' | 'discarded' | 'continue' | null
let open = false;
export async function finishDialog({ auto = false } = {}) {
  const t = getTimer();
  if (!t || open) return null;
  const sec = elapsedSec(t);
  if (auto && sec < 60) return null; // 1分未満で戻った（タップ直後など）は計測を続ける
  const p = await prefs();
  const min = sec / 60;
  const over = min > p.capMin;
  open = true;
  const body = h(`<div>
    <p style="margin:0 0 6px"><b>${esc(t.title)}</b></p>
    <p class="small muted" style="margin:0 0 12px">開始 ${clock(t.start)} → 今 ${clock(new Date().toISOString())}（経過 ${hm(min)}）</p>
    ${over ? `<p class="small" style="color:var(--warn);margin:0 0 10px">開始から${hm(p.capMin)}以上たっています。戻り忘れの可能性があるので、実際に聴いた時間を入れてください。</p>` : ''}
    <div class="field"><label>記録する時間（分）<span class="badge badge-est" style="margin-left:6px">経過時間から推定</span></label>
      <input type="number" name="min" inputmode="numeric" min="1" max="1440" value="${over ? '' : Math.max(1, Math.round(min))}" placeholder="${over ? '例：45' : ''}"></div>
    <p class="small muted" style="margin:0">Audibleを開いてから戻るまでの時間です。一時停止していた時間も含まれるので、違う場合は直してください（直した値は「本人入力」になります）。</p>
    <p class="small err" style="color:var(--danger);margin:6px 0 0"></p></div>`);
  const input = body.querySelector('input');
  const initial = input.value;
  if (!document.getElementById('aud-modal-style')) {
    const st = document.createElement('style'); st.id = 'aud-modal-style';
    st.textContent = '.aud-modal .modal-actions { flex-wrap: wrap; } .aud-modal .modal-actions .btn { flex: 1 1 auto; white-space: nowrap; } .aud-modal .modal-actions .btn-primary { flex-basis: 100%; order: -1; }';
    document.head.appendChild(st);
  }
  setTimeout(() => { const w = [...document.querySelectorAll('.modal-wrap')].pop(); if (w) w.classList.add('aud-modal'); }, 0);
  const res = await modal({
    title: '聴いた時間を記録', body,
    actions: [
      { label: '記録しない', value: 'discard', cls: 'btn-ghost' },
      { label: 'まだ聴いている', value: 'continue' },
      { label: '記録する', value: 'save', cls: 'btn-primary', onClick: async () => {
        const v = Math.round(Number(input.value));
        if (!(v >= 1 && v <= 1440)) { body.querySelector('.err').textContent = '1〜1440分で入力してください'; return false; }
        const book = await getBook(t.bookId);
        if (!book) { body.querySelector('.err').textContent = 'この作品は削除されています'; return false; }
        const edited = input.value !== initial;
        await logLearning({ book, source: 'audible', started_at: t.start, ended_at: new Date().toISOString(), seconds: edited || over ? v * 60 : sec, time_basis: edited || over ? 'manual' : 'elapsed' });
        if (book.status === 'unread') await saveBook({ ...book, status: 'reading' });
        clearTimer();
        toast(`${hm(v)}を記録しました`);
        return true;
      } },
    ],
  });
  open = false;
  if (res === 'discard') { clearTimer(); toast('今回の計測は記録しませんでした'); return 'discarded'; }
  if (res === 'save') return 'saved';
  return res === 'continue' ? 'continue' : null;
}

// 自己投資に戻ったとき（画面表示・起動時）に確認を出す
let suppressed = false;
export function initReturnCheck() {
  const check = () => { if (document.visibilityState !== 'visible' || suppressed) return; finishDialog({ auto: true }).then((r) => { if (r === 'continue' || r === null) suppressed = true; }); };
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') suppressed = false; else setTimeout(check, 400); });
  setTimeout(check, 800);
}

// Audible 作品だけを返す
export async function audibleBooks() { return (await listBooks()).filter((b) => b.source === 'audible'); }
