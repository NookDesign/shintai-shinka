// 自己投資 — 画面を開いている間の読み上げ（ブラウザ標準の音声合成、費用0円）。
// iPhone では画面ロック・他アプリへの切り替えで止まる（2026-12-21 実機確認）。ロック中に聴くときは音声ファイル（bookPlayer.js）を使う。
// 段落を文に分けて1文ずつ読み、読み終えた位置を知らせる（続きから再生・前後の段落への移動に使う）。

export const supported = () => 'speechSynthesis' in window;

// 段落の文分割（「。」「！」「？」と閉じかっこまでを1文に。長すぎる文は読点で区切る）
export function sentences(p) {
  const out = (p.match(/[^。！？!?]+[。！？!?]*[」』）)]*|[。！？!?]+/g) || [p]).map((s) => s.trim()).filter(Boolean);
  return out.flatMap((s) => (s.length <= 180 ? [s] : s.match(/[^、，,]{1,160}[、，,]?/g) || [s]));
}

let voices = [];
export function loadVoices() {
  if (!supported()) return [];
  voices = speechSynthesis.getVoices().filter((v) => /^ja/i.test(v.lang));
  return voices;
}
if (supported()) { loadVoices(); speechSynthesis.addEventListener?.('voiceschanged', loadVoices); }
export const voiceList = () => voices.length ? voices : loadVoices();

// 読み上げ状態
let st = { on: false, paused: false, gen: 0, paras: [], p: 0, s: 0, opts: {}, onPos: null, onEnd: null, onState: null, cur: null };
const fire = () => st.onState && st.onState({ on: st.on, paused: st.paused, p: st.p, s: st.s });

// paras: 段落テキストの配列。p: 開始段落、s: 段落内の開始文。onPos(p, s) は文を読み始めるたび、onEnd は最後まで読んだとき
export function start(paras, p, s, { rate = 1, voiceURI = null, onPos, onEnd, onState } = {}) {
  stop(true);
  if (navigator.audioSession) { try { navigator.audioSession.type = 'playback'; } catch (_) {} }
  st = { on: true, paused: false, gen: st.gen + 1, paras, p, s, opts: { rate, voiceURI }, onPos, onEnd, onState, cur: null };
  if (speechSynthesis.paused) speechSynthesis.resume(); // 前回の一時停止が残っていると読まないため
  speak(st.gen);
  fire();
}
function speak(gen) {
  if (gen !== st.gen || !st.on) return;
  while (st.p < st.paras.length && !sentences(st.paras[st.p])[st.s]) { st.p++; st.s = 0; }
  if (st.p >= st.paras.length) { st.on = false; fire(); st.onEnd && st.onEnd(); return; }
  const text = sentences(st.paras[st.p])[st.s];
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'ja-JP'; u.rate = st.opts.rate || 1;
  const v = voiceList().find((x) => x.voiceURI === st.opts.voiceURI) || voiceList()[0];
  if (v) u.voice = v;
  u.onstart = () => { if (gen === st.gen) st.onPos && st.onPos(st.p, st.s); };
  u.onend = () => {
    if (gen !== st.gen || !st.on) return;
    st.s++;
    if (!sentences(st.paras[st.p])[st.s]) { st.p++; st.s = 0; }
    speak(gen);
  };
  u.onerror = (e) => { if (gen === st.gen && e.error !== 'canceled' && e.error !== 'interrupted') { st.on = false; fire(); } };
  st.cur = u; // iOS で読み上げ途中に回収されて止まるのを防ぐ
  speechSynthesis.speak(u);
}
export function pause() { if (!st.on) return; if (st.paused) { speechSynthesis.resume(); st.paused = false; } else { speechSynthesis.pause(); st.paused = true; } fire(); }
export function stop(silent = false) { st.gen++; const was = st.on; st.on = false; st.paused = false; if (supported()) speechSynthesis.cancel(); if (was && !silent) fire(); }
// 速度・声の変更や段落移動は、その位置から読み直す
export function restartAt(p, s = 0, opts = {}) { if (!st.on) return false; start(st.paras, p, s, { ...st.opts, ...opts, onPos: st.onPos, onEnd: st.onEnd, onState: st.onState }); return true; }
export const state = () => ({ on: st.on, paused: st.paused, p: st.p, s: st.s });
