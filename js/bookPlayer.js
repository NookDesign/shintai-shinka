// 自己投資 — 本の音声ファイル（章ごと）の再生。画面を切り替えても止まらないよう、<audio> は body 直下に1つだけ置く。
// 画面ロック中も再生が続き（iOS 15.4以降、2026-12-21 実機確認）、ロック画面・イヤホンの操作はメディアセッションで受ける。
// 聴いた時間は「再生していた実時間」を数えて learning_logs に1回1行で保存する（time_basis: 'measured'）。
import * as db from './db.js';
import { getBook, saveBook, logLearning } from './books.js';

let audio = null;
let state = { bookId: null, ch: null, url: null };
let session = null; // { start, sec, last }
const listeners = new Set();
export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = () => listeners.forEach((fn) => { try { fn(status()); } catch (_) {} });

export const audioKey = (bookId, ch) => `${bookId}:${ch}`;
export const getAudio = (bookId, ch) => db.get('bookAudio', audioKey(bookId, ch));
export async function listAudio(bookId) {
  const all = await db.getAll('bookAudio');
  return all.filter((a) => a.bookId === bookId);
}
export async function saveAudio(bookId, ch, file) {
  const rec = { id: audioKey(bookId, ch), bookId, ch, blob: file, name: file.name || `第${ch + 1}章.m4a`, size: file.size, type: file.type || 'audio/mp4' };
  await db.put('bookAudio', rec);
  return rec;
}
export async function removeAudio(bookId, ch) {
  if (state.bookId === bookId && state.ch === ch) stop();
  await db.del('bookAudio', audioKey(bookId, ch));
}

function el() {
  if (audio) return audio;
  audio = document.createElement('audio');
  audio.preload = 'auto'; audio.setAttribute('playsinline', '');
  audio.style.display = 'none';
  document.body.appendChild(audio);
  audio.addEventListener('playing', () => { session = session || { start: new Date().toISOString(), sec: 0, since: null }; if (!session.since) session.since = Date.now(); emit(); });
  // 画面ロック中は timeupdate の間隔が空くことがあるため、時間は「再生していた実時間」で数える
  audio.addEventListener('timeupdate', () => { savePosSoon(); emit(); });
  audio.addEventListener('seeked', () => { savePosSoon(); emit(); });
  audio.addEventListener('waiting', () => { lap(); });
  audio.addEventListener('pause', () => { flush(); savePos(); emit(); });
  audio.addEventListener('ended', async () => { flush(); await savePos(true); emit(); next(true); });
  window.addEventListener('pagehide', () => { flush(); savePos(); });
  return audio;
}

// 聴いた時間を保存（30秒未満は保存しない）
function lap() { if (session && session.since) { session.sec += (Date.now() - session.since) / 1000; session.since = null; } }
async function flush() {
  lap();
  const s = session; session = null;
  if (!s || s.sec < 30 || !state.bookId) return;
  try {
    const book = await getBook(state.bookId);
    if (book) await logLearning({ book, source: 'audio', started_at: s.start, ended_at: new Date().toISOString(), seconds: Math.round(s.sec), time_basis: 'measured' });
  } catch (_) {}
}

let posTimer = null;
function savePosSoon() { clearTimeout(posTimer); posTimer = setTimeout(() => savePos(), 4000); }
async function savePos(ended = false) {
  clearTimeout(posTimer);
  if (!state.bookId || state.ch === null || !audio) return;
  try {
    const book = await getBook(state.bookId); if (!book) return;
    const ap = { ...(book.audio_pos || {}) };
    ap[state.ch] = ended ? 0 : Math.floor(audio.currentTime);
    await saveBook({ ...book, audio_pos: ap, audio_last_ch: state.ch, status: book.status === 'unread' ? 'reading' : book.status });
  } catch (_) {}
}

function setSession(book, chTitle) {
  if (!('mediaSession' in navigator)) return;
  const ms = navigator.mediaSession;
  const art = book.cover ? [{ src: book.cover, sizes: '360x360', type: 'image/jpeg' }] : [{ src: './icons/icon-192-v2.png', sizes: '192x192', type: 'image/png' }];
  try { ms.metadata = new MediaMetadata({ title: chTitle, artist: book.author || '', album: book.title, artwork: art }); } catch (_) {}
  const acts = { play: () => audio.play(), pause: () => audio.pause(), seekbackward: () => skip(-15), seekforward: () => skip(30), previoustrack: () => skip(-15), nexttrack: () => skip(30), stop: () => stop() };
  for (const [a, fn] of Object.entries(acts)) { try { ms.setActionHandler(a, fn); } catch (_) {} }
}

// 章の音声を再生（保存した位置から）
export async function play(bookId, ch, { rate = null } = {}) {
  const a = el();
  if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch (_) {} }
  if (state.bookId === bookId && state.ch === ch && a.src) { await a.play(); return true; }
  const rec = await getAudio(bookId, ch);
  if (!rec) return false;
  if (!a.paused) a.pause();
  if (state.url) URL.revokeObjectURL(state.url);
  const book = await getBook(bookId);
  state = { bookId, ch, url: URL.createObjectURL(rec.blob) };
  a.src = state.url;
  a.preservesPitch = true;
  a.playbackRate = rate || Number(localStorage.getItem('bookAudioRate')) || 1;
  const startAt = (book?.audio_pos || {})[ch] || 0;
  await new Promise((res) => { a.addEventListener('loadedmetadata', res, { once: true }); a.addEventListener('error', res, { once: true }); a.load(); });
  if (startAt && a.duration && startAt < a.duration - 2) a.currentTime = startAt;
  setSession(book || { title: '', author: '' }, (book?.chapters || [])[ch]?.title || `第${ch + 1}章`);
  await a.play();
  emit();
  return true;
}
export function toggle() { if (!audio || !audio.src) return; if (audio.paused) audio.play(); else audio.pause(); }
export function skip(sec) { if (!audio || !audio.src) return; audio.currentTime = Math.max(0, Math.min((audio.duration || 1e9) - 0.5, audio.currentTime + sec)); }
export function setRate(r) { localStorage.setItem('bookAudioRate', String(r)); if (audio) { audio.playbackRate = r; audio.preservesPitch = true; } emit(); }
export function stop() { if (!audio) return; audio.pause(); emit(); }
// 次の章（音声がある章だけ）。auto=true は最後まで聴いたときの自動移動
export async function next(auto = false) {
  if (!state.bookId) return;
  const all = (await listAudio(state.bookId)).map((x) => x.ch).sort((x, y) => x - y);
  const n = all.find((c) => c > state.ch);
  if (n !== undefined) await play(state.bookId, n); else if (auto) emit();
}
export async function prev() {
  if (!state.bookId) return;
  if (audio && audio.currentTime > 5) { audio.currentTime = 0; return; }
  const all = (await listAudio(state.bookId)).map((x) => x.ch).sort((x, y) => x - y);
  const p = [...all].reverse().find((c) => c < state.ch);
  if (p !== undefined) await play(state.bookId, p);
}
export function status() {
  return { bookId: state.bookId, ch: state.ch, playing: !!(audio && !audio.paused), time: audio ? audio.currentTime : 0, duration: audio && Number.isFinite(audio.duration) ? audio.duration : 0, rate: audio ? audio.playbackRate : Number(localStorage.getItem('bookAudioRate')) || 1 };
}
