// 共通ユーティリティ
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => fmtDate(new Date());
// 筋トレの「今日」：仕事終わりの深夜に行くことが多いので、朝5時までは前日として扱う（体重・食事・睡眠・予定は暦の today のまま）
export const TRAIN_DAY_START = 5;
export const trainToday = () => { const d = new Date(); if (d.getHours() < TRAIN_DAY_START) d.setDate(d.getDate() - 1); return fmtDate(d); };
export const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseDate(s); d.setDate(d.getDate() + n); return fmtDate(d); };
export const daysBetween = (a, b) => Math.round((parseDate(b) - parseDate(a)) / 86400000);
export const monthKey = (s) => s.slice(0, 7);
export const jpDate = (s) => { if (!s) return '—'; const d = parseDate(s); return `${d.getMonth() + 1}/${d.getDate()}（${'日月火水木金土'[d.getDay()]}）`; };
export const jpDateFull = (s) => { if (!s) return '—'; const d = parseDate(s); return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };
// 週の開始（月曜）
export const weekStart = (s) => { const d = parseDate(s); const dow = (d.getDay() + 6) % 7; d.setDate(d.getDate() - dow); return fmtDate(d); };

export const num = (v) => { if (v === '' || v === null || v === undefined) return null; const n = Number(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
export const r1 = (n) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10) / 10);
export const fmt = (n, unit = '', digits = 1) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n.toFixed(digits)}${unit}`);
export const signed = (n, unit = '', digits = 1) => (n === null || n === undefined || !Number.isFinite(n) ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(digits)}${unit}`);
export const avg = (arr) => { const a = arr.filter((x) => Number.isFinite(x)); return a.length ? a.reduce((s, x) => s + x, 0) / a.length : null; };

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// DOM ヘルパ
export function h(html) { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; }

// トースト
export function toast(msg, type = 'ok') {
  const el = h(`<div class="toast toast-${type}">${esc(msg)}</div>`);
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 2200);
}

// モーダル（ブラウザ標準のconfirm/alertは使わない）
// draftKey を渡すと入力途中の内容を自動保存し、次に開いたときに復元する（保存・キャンセルで消える。背景タップや画面切り替えでは残す）
export function modal({ title, body, actions = [], draftKey = null }) {
  return new Promise((resolve) => {
    const wrap = h(`<div class="modal-wrap"><div class="modal card"><h3>${esc(title)}</h3><div class="modal-body"></div><div class="modal-actions"></div></div></div>`);
    const bodyEl = wrap.querySelector('.modal-body');
    if (typeof body === 'string') bodyEl.innerHTML = body; else if (body) bodyEl.appendChild(body);
    let draft = null;
    const close = (v, keepDraft = false) => { if (draft) (keepDraft ? draft.keep() : draft.clear()); wrap.classList.remove('show'); setTimeout(() => wrap.remove(), 200); resolve(v); };
    actions.forEach((a) => {
      const b = h(`<button class="btn ${a.cls || ''}">${esc(a.label)}</button>`);
      b.onclick = async () => { if (a.onClick) { const ok = await a.onClick(wrap); if (ok === false) return; } close(a.value); };
      wrap.querySelector('.modal-actions').appendChild(b);
    });
    wrap.addEventListener('click', (e) => { if (e.target === wrap) close(null, true); });
    if (draftKey) import('./formDraft.js').then(async ({ attachDraft }) => {
      draft = await attachDraft(bodyEl, draftKey);
      if (draft.restored) {
        const t = new Date(draft.restored);
        const note = h(`<div class="draft-note"><span>入力途中の内容を復元しました（${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}）</span><button type="button" class="btn btn-sm btn-ghost">消す</button></div>`);
        note.querySelector('button').onclick = async () => { const d = draft; await d.clear(); d.discardAndReset(); note.remove(); draft = await attachDraft(bodyEl, draftKey); };
        bodyEl.prepend(note);
      }
    });
    document.body.appendChild(wrap);
    requestAnimationFrame(() => wrap.classList.add('show'));
  });
}
export const confirmDialog = (title, text, okLabel = '削除する') => modal({
  title, body: `<p class="muted">${esc(text)}</p>`,
  actions: [{ label: 'キャンセル', value: false }, { label: okLabel, cls: 'btn-danger', value: true }],
});

export function download(filename, content, mime = 'application/json') {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mime });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// 画面上部のタブ（1行）。groups: [代表ID, 表示名, [[ID, 表示名], …]?]。
// 3つ目がある項目は、開いている間だけ下に小さな切り替えを出す。IDは以前のタブ名のままなので、既存のリンクはそのまま使える
export function groupTabs(groups, tab, base) {
  const cur = groups.find(([id, , subs]) => id === tab || subs?.some(([k]) => k === tab)) || groups[0];
  const btn = (id, label, on) => `<button data-t="${id}" class="${on ? 'active' : ''}">${label}</button>`;
  const el = h(`<div class="tab-nav"><div class="seg tabs one-tabs">${groups.map((g) => btn(g[0], g[1], g === cur)).join('')}</div>
    ${cur[2] ? `<div class="sub-tabs">${cur[2].map(([id, l]) => btn(id, l, id === tab)).join('')}</div>` : ''}</div>`);
  el.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { location.hash = `${base}?tab=${b.dataset.t}`; }; });
  return el;
}

// 普段は閉じておくカード（見出しをタップすると開く）。note：見出しの右に出す今の状態
export function foldCard(title, note, content, { cls = '', open = false } = {}) {
  const el = h(`<details class="card fold ${cls}" ${open ? 'open' : ''}><summary><span>${title}</span><b class="fold-note">${note}</b></summary><div class="fold-body"></div></details>`);
  if (content) el.querySelector('.fold-body').appendChild(content);
  return el;
}
