// 入力フォームの下書き自動保存（画面が変わっても・アプリを閉じても入力途中の内容を残す）
// 保存先: settings の formDrafts { [key]: { v, chips, scales, savedAt } }
// 読み取る項目: name 付きの入力欄、.chips[data-name] の選択、.scale[data-k] の選択
import * as db from './db.js';

const SETTING = 'formDrafts';
let cache = null;
async function all() { if (!cache) cache = (await db.getSetting(SETTING, null)) || {}; return cache; }
async function write() { await db.setSetting(SETTING, { ...cache }); }

export function readForm(root) {
  const v = {};
  root.querySelectorAll('input[name],select[name],textarea[name]').forEach((el) => {
    if (el.type === 'file' || el.type === 'password') return;
    if (el.type === 'checkbox') v[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) v[el.name] = el.value; }
    else v[el.name] = el.value;
  });
  const chips = {};
  root.querySelectorAll('.chips[data-name]').forEach((c) => { chips[c.dataset.name] = [...c.querySelectorAll('.chip.active')].map((b) => b.dataset.v); });
  const scales = {};
  root.querySelectorAll('.scale[data-k]').forEach((s) => { const a = s.querySelector('button.active'); scales[s.dataset.k] = a ? a.dataset.v : null; });
  return { v, chips, scales };
}

function applyForm(root, d) {
  root.querySelectorAll('input[name],select[name],textarea[name]').forEach((el) => {
    if (!(el.name in d.v)) return;
    const val = d.v[el.name];
    if (el.type === 'checkbox') { if (el.checked === !!val) return; el.checked = !!val; }
    else if (el.type === 'radio') { if (el.checked === (el.value === val)) return; el.checked = el.value === val; }
    else { if (el.value === val) return; el.value = val; }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
  root.querySelectorAll('.chips[data-name]').forEach((c) => {
    const sel = d.chips?.[c.dataset.name]; if (!sel) return;
    c.querySelectorAll('.chip').forEach((b) => b.classList.toggle('active', sel.includes(b.dataset.v)));
  });
  // 尺度ボタンは画面側で値を持っているので、クリックして同じ状態にする
  root.querySelectorAll('.scale[data-k]').forEach((s) => {
    if (!d.scales || !(s.dataset.k in d.scales)) return;
    const want = d.scales[s.dataset.k], cur = s.querySelector('button.active')?.dataset.v ?? null;
    if (want === cur) return;
    if (want == null) s.querySelector('button.active')?.click();
    else s.querySelector(`button[data-v="${want}"]`)?.click();
  });
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// フォームに下書き保存を付ける。戻り値: { restored, clear() }
export async function attachDraft(root, key) {
  const drafts = await all();
  const initial = readForm(root);
  let restored = null;
  // 24時間以上前の下書きは使わない（日付のずれを防ぐ）
  if (drafts[key] && Date.now() - new Date(drafts[key].savedAt).getTime() > 24 * 3600e3) { delete cache[key]; await write(); }
  if (drafts[key] && !same({ ...drafts[key], savedAt: undefined }, { ...initial, savedAt: undefined })) {
    applyForm(root, drafts[key]); restored = drafts[key].savedAt;
  }
  let timer = null, closed = false;
  const save = async () => {
    clearTimeout(timer); timer = null;
    if (closed) return;
    const now = readForm(root);
    if (same(now, initial)) { if (cache[key]) { delete cache[key]; await write(); } return; }
    cache[key] = { ...now, savedAt: new Date().toISOString() }; await write();
  };
  const schedule = () => { clearTimeout(timer); timer = setTimeout(save, 150); };
  const flush = () => { if (timer) save(); };
  root.addEventListener('input', schedule); root.addEventListener('change', schedule);
  root.addEventListener('click', () => setTimeout(schedule, 0));
  window.addEventListener('pagehide', flush); document.addEventListener('visibilitychange', flush); window.addEventListener('hashchange', flush);
  const detach = () => { window.removeEventListener('pagehide', flush); document.removeEventListener('visibilitychange', flush); window.removeEventListener('hashchange', flush); };
  return {
    restored,
    // 保存・キャンセルしたときは下書きを消す
    async clear() { closed = true; clearTimeout(timer); detach(); if (cache[key]) { delete cache[key]; await write(); } },
    // 背景タップなどで閉じたときは下書きを残す
    async keep() { await flush(); closed = true; detach(); },
    discardAndReset() { applyForm(root, initial); },
  };
}
