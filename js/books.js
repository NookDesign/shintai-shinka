// 自己投資 — 本棚と学習時間の共通関数（本棚・読み上げ・Audible 連携で共有）
// 保存先は rebuild ストアの表（js/rebuild.js saveRow/removeRow）。DB の版は上げない。
//   books         … 本1冊1行。source: 'file'|'audible'|'manual'。削除は deleted_at（元に戻せる）
//   learning_logs … 既存の「学び・読書」の表に、聴いた・読んだ1回を1行で追加（思考・自己成長がそのまま集計）
// 学習時間は learning_logs だけに保存し、時間管理・日報・ホームはここから合計する（time_logs へは複製しない＝二重計上しない）。
import { rows, saveRow, removeRow } from './rebuild.js';
import { today } from './util.js';

export const GENRES = ['ビジネス', '経営', 'お金', '投資', '起業', 'マーケティング', '自己啓発', '習慣', 'マインド', '成功哲学', '心理学', '人間関係', 'リーダーシップ', '時間管理', 'その他'];
export const STATUS = { unread: '未読', reading: '読書中', done: '読了' };
export const SOURCE_LABEL = { audible: 'Audible', read: '読書', tts: '読み上げ', audio: '音声ファイル', manual: '手入力' };
// 時間の根拠（画面でバッジ表示に使う）
export const BASIS_LABEL = { elapsed: '推定', measured: '実測', manual: '本人入力', stats: '実測（Audible統計）' };

// ── 本 ──
// 列: id, source, format('epub'|'pdf'|'txt'|'docx'|'audible'), title, author, genre, status, cover, progress(0〜1),
//     asin, audible_url, file_hash, chapters, pos, bookmarks, notes, finished_on, created_at, updated_at, deleted_at
export async function listBooks({ includeDeleted = false } = {}) {
  const list = await rows('books', { includeDeleted });
  return list.sort((a, b) => String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
}
export async function getBook(id) { return (await rows('books', { includeDeleted: true })).find((b) => b.id === id) || null; }

const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/[\s　・:：\-‐ー―〜~「」『』()（）【】\[\]!！?？.,、。]/g, '');
// 同じ本が既にあるか（Audible は ASIN、ファイルはハッシュ、その他は書名＋著者で判定）
export async function findDuplicate(b, list = null) {
  const all = list || await listBooks();
  return all.find((x) => x.id !== b.id && (
    (b.asin && x.asin && x.asin === b.asin)
    || (b.file_hash && x.file_hash && x.file_hash === b.file_hash)
    || (!b.asin && !b.file_hash && b.title && norm(x.title) === norm(b.title) && norm(x.author) === norm(b.author))
  )) || null;
}
// 本を保存（列はそのまま保存）。新規で重複があれば保存せず、既存の本を返す
export async function addBook(b) {
  const dup = await findDuplicate(b);
  if (dup) return { book: dup, created: false };
  const book = await saveRow('books', { status: 'unread', progress: 0, genre: 'その他', deleted_at: null, ...b });
  return { book, created: true };
}
export const saveBook = (b) => saveRow('books', b);
export const removeBook = (b) => removeRow('books', b); // deleted_at を付けるだけ（学習記録は残す）

// ── 学習時間（learning_logs に1回1行）──
// 列: id, date(開始日・端末の日付), kind:'book', title, minutes, seconds, domain_code:'MIND', source, book_id,
//     started_at, ended_at(ISO), time_basis, takeaway, created_at, updated_at, deleted_at
// id は「source:book_id:開始時刻」で決まるので、同じ1回を2度保存しても1行のまま（二重計上しない）
export async function logLearning({ book, source, started_at, ended_at = null, seconds, time_basis = 'elapsed', date = null, takeaway = null }) {
  if (!book || !book.id) throw new Error('本が指定されていません');
  const sec = Math.max(0, Math.round(Number(seconds) || 0));
  if (!(sec > 0)) throw new Error('時間が0です');
  const start = started_at || new Date().toISOString();
  const d = date || localDate(start);
  return saveRow('learning_logs', {
    id: `${source}:${book.id}:${start}`, date: d, kind: 'book', title: book.title, minutes: Math.max(1, Math.round(sec / 60)), seconds: sec,
    domain_code: 'MIND', source, book_id: book.id, started_at: start, ended_at, time_basis, takeaway, deleted_at: null,
  });
}
// 1回分の修正（秒数を変えたら本人入力扱い）・削除
export async function updateLearning(row, patch) {
  const r = { ...row, ...patch };
  if (patch.seconds !== undefined) { r.seconds = Math.max(1, Math.round(Number(patch.seconds))); r.minutes = Math.max(1, Math.round(r.seconds / 60)); if (!patch.time_basis) r.time_basis = 'manual'; }
  return saveRow('learning_logs', r);
}
export const removeLearning = (row) => removeRow('learning_logs', row);

const pad = (n) => String(n).padStart(2, '0');
export const localDate = (iso) => { const t = new Date(iso); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; };
// 期間内（from〜to、どちらも YYYY-MM-DD を含む）の学習記録。source を指定すると絞り込み
export async function learningRows({ from = '0000-00-00', to = '9999-12-31', source = null, bookId = null } = {}) {
  return (await rows('learning_logs')).filter((x) => x.date >= from && x.date <= to && Number(x.minutes) > 0
    && (!source || x.source === source) && (!bookId || x.book_id === bookId));
}
export const sumMinutes = (list) => list.reduce((a, x) => a + (x.seconds ? x.seconds / 60 : Number(x.minutes) || 0), 0);
export async function learningMinutes(opts = {}) { return Math.round(sumMinutes(await learningRows(opts))); }
export const todayStr = today;
