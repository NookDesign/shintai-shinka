// 共通ユーティリティ
const pad = (n) => String(n).padStart(2, '0');
export const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
// ---- 1日は 5:00〜29:00（翌朝5:00）。本人指示（2026-12-27）で、全ての記録の日付・時刻の表示・時刻の入力をこれに統一 ----
// 0:00〜4:59 は前の日の 24:00〜28:59。日付の判定は必ず today() / dayOf() を使う（new Date() から暦の日付を作らない）
export const DAY_START = 5;
// 実際の日時 → その時刻が属する日付。日付だけの文字列はそのまま返す
export const dayOf = (v) => { if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v; const d = new Date(v); if (d.getHours() < DAY_START) d.setDate(d.getDate() - 1); return fmtDate(d); };
export const today = () => dayOf(new Date());
export const calendarToday = () => fmtDate(new Date()); // 暦の今日（0時区切り）。案内の表示にだけ使う
export const dayHour = (d = new Date()) => { const x = d.getHours(); return x < DAY_START ? x + 24 : x; }; // 5〜28
// 時刻の文字列 → その日の何分目か（300〜1740）。end：終わりの時刻は 5:00 を 29:00 として読む
export const dayMin = (t, end = false) => { const m = /(\d{1,2}):(\d{2})/.exec(t || ''); if (!m) return null; const v = Number(m[1]) * 60 + Number(m[2]); return v < DAY_START * 60 || (end && v === DAY_START * 60) ? v + 1440 : v; };
// 表示用：1:30 → 25:30
export const dayClock = (t, end = false) => { if (!/^\d{1,2}:\d{2}$/.test(t || '')) return t || ''; const v = dayMin(t, end); return `${Math.floor(v / 60)}:${pad(v % 60)}`; };
export const dayTime = (v) => { const d = new Date(v); return `${dayHour(d)}:${pad(d.getMinutes())}`; }; // 実際の日時 → 25:30
export const dayStamp = (v) => { const [, m, d] = dayOf(v).split('-').map(Number); return `${m}/${d} ${dayTime(v)}`; }; // 12/27 25:30
// 24時間表記で保存している項目（睡眠・筋トレの開始と終了・毎日の流れ）へ戻す：25:30 → 01:30
export const to24 = (t) => { const m = /^(\d{1,2}):(\d{2})$/.exec(t || ''); return m ? `${pad(Number(m[1]) % 24)}:${m[2]}` : ''; };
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

// 時刻の入力（5:00〜29:00・5分刻み。記録済みの半端な分もそのまま選べる）。値は name の隠し入力に 25:30 の形で入る
// 「時」の一覧の上に「今の時間」を出す（list: false で出さない）。now: true は欄の下に「今の時間にする」ボタンも出す
export function timeSel(name, value = '', { empty = false, end = false, now = false, list = true } = {}) {
  const v = dayMin(value, end), hh = v == null ? null : Math.floor(v / 60), mm = v == null ? null : v % 60;
  const mins = Array.from({ length: 12 }, (_, i) => i * 5);
  if (mm != null && !mins.includes(mm)) { mins.push(mm); mins.sort((a, b) => a - b); }
  return `<div class="tsel" data-end="${end ? 1 : ''}"><select data-h aria-label="時">${empty || hh == null ? `<option value="" ${hh == null ? 'selected' : ''}>--</option>` : ''}${list ? '<option value="now">今の時間</option>' : ''}${Array.from({ length: 25 }, (_, i) => i + DAY_START).map((x) => `<option value="${x}" ${x === hh ? 'selected' : ''}>${x}</option>`).join('')}</select><span>:</span><select data-m aria-label="分">${mins.map((x) => `<option value="${x}" ${x === mm ? 'selected' : ''}>${pad(x)}</option>`).join('')}</select><input type="hidden" name="${name}" value="${v == null ? '' : `${pad(hh)}:${pad(mm)}`}">${now ? '<button type="button" class="time-now">今の時間にする</button>' : ''}</div>`;
}
export function bindTimeSel(root) {
  root.querySelectorAll('.tsel').forEach((t) => {
    const hs = t.querySelector('[data-h]'), ms = t.querySelector('[data-m]'), inp = t.querySelector('input');
    const setNow = () => { inp.value = dayTime(new Date()); inp.dispatchEvent(new Event('change', { bubbles: true })); inp.dispatchEvent(new Event('input', { bubbles: true })); };
    const upd = (e) => {
      e?.stopPropagation(); // 選択欄そのものの変更は伝えず、隠し入力の input だけを知らせる
      if (hs.value === 'now') return setNow();
      if (hs.value === '29') ms.value = '0'; // 1日の終わりは 29:00 まで
      inp.value = hs.value === '' ? '' : `${pad(hs.value)}:${pad(ms.value)}`; inp.dispatchEvent(new Event('input', { bubbles: true }));
    };
    hs.onchange = upd; ms.onchange = upd;
    const nb = t.querySelector('.time-now'); if (nb) nb.onclick = setNow;
    // 下書きの復元や「今の時間」で値が入った時（change）は、選択欄を値に合わせる
    inp.addEventListener('change', () => {
      const v = dayMin(inp.value, !!t.dataset.end);
      hs.value = v == null ? '' : String(Math.floor(v / 60));
      if (v != null && ![...ms.options].some((o) => Number(o.value) === v % 60)) ms.add(new Option(pad(v % 60), String(v % 60)), [...ms.options].findIndex((o) => Number(o.value) > v % 60));
      ms.value = v == null ? '0' : String(v % 60);
      inp.value = v == null ? '' : `${pad(Math.floor(v / 60))}:${pad(v % 60)}`;
    });
  });
}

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
        const note = h(`<div class="draft-note"><span>入力途中の内容を復元しました（${dayTime(t)}）</span><button type="button" class="btn btn-sm btn-ghost">消す</button></div>`);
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
