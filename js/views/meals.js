// 食事・栄養（簡単入力 / 詳細入力）
// 依存: ../db.js (getAll, getByDate, put, del, uid, getSetting, setSetting), ../util.js (today)
// データ方針:
//  - 未入力の数値は null（＝未記録）。0 とは区別する。
//  - 各値に source: 'label'(食品表示の実値) | 'estimate'(推定) を持たせる。
//  - 記録は「保存」を押したときだけ作成する。コピーやお気に入りはフォームに入れるだけ。
import { getAll, getByDate, put, del, uid, getSetting, setSetting } from '../db.js';
import { today } from '../util.js';
import { quickFromForm } from '../quickSupp.js';

const MEAL_TYPES = ['朝食', '昼食', '夕食', '間食', 'その他'];
const NUTRI = [
  { k: 'kcal', label: 'カロリー', unit: 'kcal' },
  { k: 'p', label: 'タンパク質', unit: 'g' },
  { k: 'f', label: '脂質', unit: 'g' },
  { k: 'c', label: '炭水化物', unit: 'g' },
];
const SCHEMA = 1;
// ご飯1合あたりの推定値。日本食品標準成分表（八訂）「こめ［水稲めし］精白米 うるち米」100gあたり
// 156kcal / P2.5g / F0.3g / C37.1g、1合（生米150g）の炊き上がりを約330gとして計算。あくまで推定値。
const RICE_G_PER_GO = 330;
const RICE_PER_100 = { kcal: 156, p: 2.5, f: 0.3, c: 37.1 };
const riceFor = (go) => Object.fromEntries(Object.entries(RICE_PER_100).map(([k, v]) => [k, r1(v * RICE_G_PER_GO * go / 100)]));
const riceGoOf = (m) => (m.mode === 'detail' ? (m.items || []).reduce((s, i) => s + (i.riceGo || 0), 0) : m.riceGo || 0);
// 本人が口頭で示した1日の目安（ご飯4〜5合、プロテイン3回）。設定で変更可。
// 栄養目標の初期値（推定）。トレーナー判定ルール仕様書の「目標日ペース」：約3,550kcal、P約107g（2.0g/kg）、脂質27g以上。
// 設定が一度も保存されていない場合だけ書き込む。本人が消した・変えた場合は再設定しない。
const SEED_TARGETS = { kcal: 3550, p: 107, f: 27, c: null, fIsMin: true, estimated: true, basis: 'トレーナー判定ルール（目標日ペース・推定の初期値）' };
const DEFAULT_HABITS = { riceMin: 4, riceMax: 5, proteinTimes: 3 };

let root = null;
let state = null;

function initState() {
  return { date: today(), form: null, editingId: null, panel: null };
}

// ---------- 数値ユーティリティ ----------
const num = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(String(v).trim().replace(/[，,]/g, '').replace(/[０-９．]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfee0)));
  return Number.isFinite(n) && n >= 0 ? n : NaN;
};
const r1 = (n) => Math.round(n * 10) / 10;
const fmt = (n, unit = '') => (n === null || n === undefined ? '未記録' : `${r1(n).toLocaleString('ja-JP')}${unit}`);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function addDays(dateStr, d) {
  const [y, m, dd] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, dd + d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// 合計: 1つでも値があれば合計、全部 null なら null。推定が混ざっていれば estimated=true
function sumItems(items) {
  const t = { kcal: null, p: null, f: null, c: null, estimated: false, missing: false };
  for (const it of items) {
    for (const { k } of NUTRI) {
      if (it[k] === null || it[k] === undefined) { t.missing = true; continue; }
      t[k] = (t[k] ?? 0) + it[k];
    }
    if (it.source === 'estimate') t.estimated = true;
  }
  return t;
}

// 1件の食事 → 栄養値（簡単入力も詳細入力も同じ形で返す）
function mealTotals(m) {
  if (m.mode === 'detail') return sumItems(m.items || []);
  const t = { estimated: m.source === 'estimate', missing: false };
  for (const { k } of NUTRI) { t[k] = m[k] ?? null; if (t[k] === null) t.missing = true; }
  return t;
}
function dayTotals(meals) {
  const parts = meals.map((m) => ({ ...mealTotals(m), source: mealTotals(m).estimated ? 'estimate' : 'label' }));
  const t = sumItems(parts);
  t.riceGo = meals.reduce((s, m) => s + riceGoOf(m), 0);
  t.proteinTimes = meals.filter((m) => m.proteinShake).length;
  t.protein = meals.reduce((s, m) => (m.proteinShake && m.proteinGrams != null ? (s ?? 0) + m.proteinGrams : s), null);
  return t;
}

// ---------- フォーム ----------
function emptyItem() { return { name: '', amount: '', kcal: null, p: null, f: null, c: null, source: 'estimate' }; }
function emptyForm() {
  return {
    mode: 'simple', mealType: guessMealType(), name: '', amount: '',
    kcal: null, p: null, f: null, c: null, source: 'estimate',
    items: [emptyItem()], riceGo: 0, proteinShake: false, proteinGrams: null, note: '',
  };
}
function guessMealType() {
  const h = new Date().getHours();
  if (h < 10) return '朝食';
  if (h < 15) return '昼食';
  if (h < 17) return '間食';
  return '夕食';
}
function formFromMeal(m) {
  const f = emptyForm();
  Object.assign(f, {
    mode: m.mode, mealType: m.mealType, name: m.name || '', amount: m.amount || '',
    kcal: m.kcal ?? null, p: m.p ?? null, f: m.f ?? null, c: m.c ?? null, source: m.source || 'estimate',
    items: m.mode === 'detail' && m.items?.length ? m.items.map((i) => ({ ...i })) : [emptyItem()],
    riceGo: m.mode === 'simple' ? m.riceGo || 0 : 0, proteinShake: !!m.proteinShake, proteinGrams: m.proteinGrams ?? null, note: m.note || '',
  });
  if (m.quick) f.quick = { ...m.quick };
  return f;
}

// 簡単⇔詳細の切り替えで入力済みの値を失わない
function switchMode(f, mode) {
  if (f.mode === mode) return;
  if (mode === 'detail') {
    const hasSimple = f.name || NUTRI.some(({ k }) => f[k] !== null);
    const itemsEmpty = f.items.every((i) => !i.name && NUTRI.every(({ k }) => i[k] === null));
    if (hasSimple && itemsEmpty) {
      f.items = [{ name: f.name, amount: f.amount, kcal: f.kcal, p: f.p, f: f.f, c: f.c, source: f.source, riceGo: f.riceGo || 0 }];
    }
  } else {
    const t = sumItems(f.items.filter((i) => i.name || NUTRI.some(({ k }) => i[k] !== null)));
    if (!f.name) f.name = f.items.map((i) => i.name).filter(Boolean).join('・');
    for (const { k } of NUTRI) if (t[k] !== null) f[k] = r1(t[k]);
    f.riceGo = r1(f.items.reduce((s, i) => s + (i.riceGo || 0), 0));
    if (f.items.length) f.source = t.estimated ? 'estimate' : 'label';
  }
  f.mode = mode;
}

// ---------- 描画 ----------
export async function renderMeals(container) {
  injectStyle();
  root = container;
  if (!state) { state = initState(); await restoreDraft(); }
  if (!state.form) state.form = emptyForm();
  await draw();
}

// ---------- 入力途中の自動保存（画面が変わっても・アプリを閉じても消えない） ----------
const DRAFT_KEY = 'mealDraft';
let draftTimer = null;
const blankJson = (f) => JSON.stringify({ ...f, mealType: null });
function isBlank(f) { return !f || blankJson(f) === blankJson(emptyForm()); }
async function writeDraft() {
  clearTimeout(draftTimer); draftTimer = null;
  if (!state) return;
  const cur = await getSetting(DRAFT_KEY);
  if (isBlank(state.form) && !state.editingId) { if (cur) await setSetting(DRAFT_KEY, null); return; }
  await setSetting(DRAFT_KEY, { form: state.form, editingId: state.editingId, date: state.date, savedAt: new Date().toISOString() });
}
function persistDraft() { clearTimeout(draftTimer); draftTimer = setTimeout(writeDraft, 150); }
const flushDraft = () => { if (draftTimer) writeDraft(); };
window.addEventListener('pagehide', flushDraft); document.addEventListener('visibilitychange', flushDraft); window.addEventListener('hashchange', flushDraft);
async function restoreDraft() {
  const d = await getSetting(DRAFT_KEY);
  if (!d || !d.form || Date.now() - new Date(d.savedAt).getTime() > 24 * 3600e3) return;
  state.form = d.form; state.editingId = d.editingId || null; state.date = d.date || state.date; state.restoredAt = d.savedAt;
}

async function seedTargets() {
  if (await getSetting('nutritionTargetsSeeded')) return;
  if ((await getSetting('nutritionTargets')) === null) await setSetting('nutritionTargets', { ...SEED_TARGETS });
  await setSetting('nutritionTargetsSeeded', true);
}

async function draw() {
  await seedTargets();
  const [meals, targets, habits, completeMap] = await Promise.all([getByDate('meals', state.date), getSetting('nutritionTargets'), getSetting('mealHabitTargets'), getSetting('mealDayComplete')]);
  state.dayComplete = !!completeMap?.[state.date];
  state.habits = { ...DEFAULT_HABITS, ...(habits || {}) };
  meals.sort((a, b) => MEAL_TYPES.indexOf(a.mealType) - MEAL_TYPES.indexOf(b.mealType) || (a.createdAt < b.createdAt ? -1 : 1));
  const t = dayTotals(meals);

  root.innerHTML = `
  <div class="ml">
    <header class="ml-head">
      <h1>食事・栄養</h1>
      <div class="ml-date">
        <button class="btn" data-act="prev" aria-label="前日">‹</button>
        <input type="date" value="${state.date}" data-act="date">
        <button class="btn" data-act="next" aria-label="翌日">›</button>
      </div>
    </header>

    ${summaryCard(t, meals.length, targets)}
    ${formCard()}
    ${listCard(meals)}
    <div id="ml-analysis" class="card ml-card"><h2>栄養分析（週間・月間平均）</h2><p class="ml-muted">集計中…</p></div>
    ${state.panel ? '<div class="ml-sheet-bg" data-act="closePanel"></div><div class="ml-sheet" id="ml-sheet"></div>' : ''}
  </div>`;
  bind();
  persistDraft();
  drawAnalysis();
  if (state.panel) drawPanel();
}

function summaryCard(t, count, targets) {
  const tg = targets || null;
  const cell = ({ k, label, unit }) => {
    const v = t[k];
    const goal = tg?.[k] ?? null;
    let diff = '';
    const gl = `目標${fmt(goal, unit)}${k === 'f' && tg?.fIsMin ? '以上' : ''}`;
    if (goal !== null && v !== null) {
      const d = v - goal;
      diff = `<div class="ml-diff ${d >= 0 ? 'ok' : 'ng'}">${gl}／${d >= 0 ? '+' : ''}${r1(d)}${unit}</div>`;
    } else if (goal !== null) diff = `<div class="ml-diff">${gl}</div>`;
    return `<div class="ml-stat"><div class="ml-stat-l">${label}</div><div class="ml-stat-v">${v === null ? '<span class="ml-muted">未記録</span>' : `${r1(v).toLocaleString('ja-JP')}<small>${unit}</small>`}</div>${diff}</div>`;
  };
  const badge = count === 0 ? '' : t.estimated ? '<span class="badge-est">推定を含む</span>' : '<span class="badge-real">食品表示値のみ</span>';
  return `
  <section class="card ml-card">
    <div class="ml-row"><h2>${state.date === today() ? '今日' : state.date} の摂取量</h2>${badge}</div>
    ${count === 0 ? '<p class="ml-muted">この日の食事はまだ記録されていません。</p>' : ''}
    <div class="ml-stats">${NUTRI.map(cell).join('')}</div>
    <div class="ml-row ml-sub">
      <span>プロテイン摂取量：${t.protein === null ? '未記録' : fmt(t.protein, 'g')}</span>
    </div>
    <div class="ml-habits">
      ${habitBar('ご飯', t.riceGo, state.habits.riceMin, state.habits.riceMax, '合')}
      ${habitBar('プロテイン', t.proteinTimes, state.habits.proteinTimes, null, '回')}
    </div>
    <div class="ml-row ml-sub">
      <span>${count}件${t.missing && count ? '・一部未入力あり' : ''}</span>
      <label class="ml-check ml-complete"><input type="checkbox" data-act="dayComplete" ${state.dayComplete ? 'checked' : ''}> この日の食事はすべて記録した</label>
    </div>
    <div class="ml-row ml-sub">
      <span>${!tg ? '栄養目標：未設定（差分は表示しません）' : tg.estimated ? '<span class="badge-est">目標は推定の初期値</span>' : '栄養目標：本人設定'}</span>
      <button class="btn ml-link" data-act="targets">${tg ? '目標を変更' : '目標を設定'}</button>
    </div>
  </section>`;
}

function habitBar(label, v, min, max, unit) {
  if (!min) return '';
  const pct = Math.min(100, (v / min) * 100);
  const done = v >= min;
  const goal = max ? `${min}〜${max}${unit}` : `${min}${unit}`;
  return `<div class="ml-habit"><span class="ml-muted">${label}</span><span><b class="${done ? 'ml-ok' : ''}">${r1(v)}${unit}</b><span class="ml-muted ml-small"> ／ 目安${goal}</span></span>
    <div class="ml-bar"><i style="width:${pct}%" class="${done ? 'ok' : ''}"></i></div></div>`;
}

function riceRow() {
  return `<div class="ml-rice"><span class="ml-muted ml-small">ご飯（推定）</span>
    ${[0.5, 1, 1.5, 2].map((g) => `<button type="button" class="btn" data-act="addRice" data-v="${g}">${g}合</button>`).join('')}
    ${state.form.mode === 'simple' && state.form.riceGo ? `<span class="ml-small">この食事：ご飯${state.form.riceGo}合 <button type="button" class="btn ml-x" data-act="resetRice">取消</button></span>` : ''}</div>`;
}

function numInput(path, val, unit, label) {
  return `<label class="field ml-num"><span>${label}</span><div class="ml-inwrap"><input inputmode="decimal" data-f="${path}" value="${val ?? ''}" placeholder="—"><em>${unit}</em></div></label>`;
}
function sourceToggle(path, val) {
  return `<div class="ml-src" role="radiogroup" aria-label="値の種類">
    <button type="button" class="${val === 'label' ? 'on' : ''}" data-src="${path}" data-v="label">食品表示</button>
    <button type="button" class="${val === 'estimate' ? 'on' : ''}" data-src="${path}" data-v="estimate">推定</button>
  </div>`;
}

function formCard() {
  const f = state.form;
  const simple = `
    <label class="field"><span>食事名</span><input data-f="name" value="${esc(f.name)}" placeholder="例：牛丼 大盛り" list="ml-names"></label>
    <label class="field"><span>量</span><input data-f="amount" value="${esc(f.amount)}" placeholder="例：1杯、300g"></label>
    <div class="ml-grid4">${NUTRI.map(({ k, label, unit }) => numInput(k, f[k], unit, label)).join('')}</div>
    <div class="ml-row"><span class="ml-muted">値の種類</span>${sourceToggle('source', f.source)}</div>`;

  const t = sumItems(f.items);
  const detail = `
    <label class="field"><span>食事名（任意）</span><input data-f="name" value="${esc(f.name)}" placeholder="例：自炊 夕食"></label>
    ${f.items.map((it, i) => `
      <div class="ml-item">
        <div class="ml-row"><b>食品 ${i + 1}</b>${f.items.length > 1 ? `<button type="button" class="btn ml-x" data-act="rmItem" data-i="${i}" aria-label="削除">×</button>` : ''}</div>
        <div class="ml-grid2">
          <label class="field"><span>食品名</span><input data-f="items.${i}.name" value="${esc(it.name)}" placeholder="例：白米"></label>
          <label class="field"><span>量</span><input data-f="items.${i}.amount" value="${esc(it.amount)}" placeholder="例：200g"></label>
        </div>
        <div class="ml-grid4">${NUTRI.map(({ k, label, unit }) => numInput(`items.${i}.${k}`, it[k], unit, label)).join('')}</div>
        <div class="ml-row"><span class="ml-muted">値の種類</span>${sourceToggle(`items.${i}.source`, it.source)}</div>
      </div>`).join('')}
    <button type="button" class="btn ml-wide" data-act="addItem">＋ 食品を追加</button>
    <div class="ml-total">合計：${NUTRI.map(({ k, label, unit }) => `${label} ${fmt(t[k], unit)}`).join('　')}${t.estimated ? ' <span class="badge-est">推定を含む</span>' : ''}</div>`;

  return `
  <section class="card ml-card" id="ml-form">
    <div class="ml-row"><h2>${state.editingId ? '記録を編集' : '食事を記録'}</h2>
      <div class="ml-tabs">
        <button class="${f.mode === 'simple' ? 'on' : ''}" data-act="mode" data-v="simple">簡単入力</button>
        <button class="${f.mode === 'detail' ? 'on' : ''}" data-act="mode" data-v="detail">詳細入力</button>
      </div>
    </div>
    ${state.restoredAt ? `<p class="ml-muted draft-line">入力途中の内容を復元しました（${new Date(state.restoredAt).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}）。不要なら下の「クリア」（編集中は「キャンセル」）で消せます。</p>` : ''}
    <div class="ml-chips">${MEAL_TYPES.map((m) => `<button type="button" class="${f.mealType === m ? 'on' : ''}" data-act="mealType" data-v="${m}">${m}</button>`).join('')}</div>
    ${riceRow()}
    ${state.editingId ? '' : `<div class="ml-quick">
      <button type="button" class="btn" data-act="panel" data-v="copy">過去の食事をコピー</button>
      <button type="button" class="btn" data-act="panel" data-v="fav">お気に入り・よく食べる</button>
    </div>`}
    ${f.mode === 'simple' ? simple : detail}
    <details class="ml-more" ${f.proteinShake || f.note ? 'open' : ''}>
      <summary>プロテイン・メモ</summary>
      <label class="ml-check"><input type="checkbox" data-f="proteinShake" ${f.proteinShake ? 'checked' : ''}> プロテインを飲んだ（1回として数える）</label>
      ${f.proteinShake ? numInput('proteinGrams', f.proteinGrams, 'g', 'プロテイン由来のタンパク質') : ''}
      <label class="field"><span>メモ</span><input data-f="note" value="${esc(f.note)}"></label>
    </details>
    <p class="ml-err" id="ml-err"></p>
    <div class="ml-actions">
      ${state.editingId ? '<button type="button" class="btn" data-act="cancelEdit">キャンセル</button>' : '<button type="button" class="btn" data-act="clear">クリア</button>'}
      <button type="button" class="btn" data-act="saveFav">☆ お気に入りに登録</button>
      <button type="button" class="btn btn-primary" data-act="save">${state.editingId ? '更新する' : '保存する'}</button>
    </div>
  </section>`;
}

function listCard(meals) {
  if (!meals.length) return '';
  return `
  <section class="card ml-card">
    <h2>この日の記録</h2>
    <ul class="ml-list">
      ${meals.map((m) => {
        const t = mealTotals(m);
        const title = m.name || (m.items || []).map((i) => i.name).filter(Boolean).join('・') || '（名称なし）';
        return `<li>
          <div class="ml-row"><span><span class="ml-tag">${m.mealType}</span><b>${esc(title)}</b>${m.amount ? `<span class="ml-muted"> ${esc(m.amount)}</span>` : ''}</span>
            ${t.estimated ? '<span class="badge-est">推定</span>' : '<span class="badge-real">表示値</span>'}</div>
          <div class="ml-muted ml-small">${NUTRI.map(({ k, unit }) => fmt(t[k], unit)).join(' / ')}　${m.mode === 'detail' ? `詳細 ${m.items.length}品` : '簡単入力'}${riceGoOf(m) ? `・ご飯${riceGoOf(m)}合` : ''}${m.proteinShake ? `・プロテイン${m.proteinGrams != null ? ' ' + fmt(m.proteinGrams, 'g') : ''}` : ''}</div>
          <div class="ml-li-act">
            <button class="btn" data-act="edit" data-id="${m.id}">編集</button>
            <button class="btn" data-act="dup" data-id="${m.id}">フォームにコピー</button>
            <button class="btn ml-danger" data-act="delete" data-id="${m.id}">削除</button>
          </div>
        </li>`;
      }).join('')}
    </ul>
  </section>`;
}

// ---------- 分析（週間・月間平均） ----------
async function drawAnalysis() {
  const el = root.querySelector('#ml-analysis');
  if (!el) return;
  const all = await getAll('meals');
  const byDay = new Map();
  for (const m of all) { if (!byDay.has(m.date)) byDay.set(m.date, []); byDay.get(m.date).push(m); }
  const range = (days) => {
    const res = { days: 0, kcal: [], p: [], f: [], c: [], protein: [] };
    for (let i = 0; i < days; i++) {
      const d = addDays(state.date, -i);
      const ms = byDay.get(d);
      if (!ms) continue;
      res.days++;
      const t = dayTotals(ms);
      for (const { k } of NUTRI) if (t[k] !== null) res[k].push(t[k]);
      if (t.protein !== null) res.protein.push(t.protein);
    }
    return res;
  };
  const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
  const w = range(7), mo = range(30);
  const row = (label, key, unit) => `<tr><th>${label}</th><td>${w.days ? fmt(avg(w[key]), unit) : '—'}</td><td>${mo.days ? fmt(avg(mo[key]), unit) : '—'}</td></tr>`;
  el.innerHTML = `
    <h2>栄養分析（1日あたり平均）</h2>
    <p class="ml-muted ml-small">${state.date} までの期間。食事を記録した日だけで平均（未記録の日は0扱いにしません）。</p>
    <table class="ml-table">
      <thead><tr><th></th><th>直近7日<br><small>記録${w.days}日</small></th><th>直近30日<br><small>記録${mo.days}日</small></th></tr></thead>
      <tbody>${row('カロリー', 'kcal', 'kcal')}${row('タンパク質', 'p', 'g')}${row('脂質', 'f', 'g')}${row('炭水化物', 'c', 'g')}${row('プロテイン', 'protein', 'g')}</tbody>
    </table>
    ${w.days < 3 ? '<p class="ml-muted ml-small">記録が3日未満のため、週間の傾向はまだ分析できません。</p>' : ''}
    ${w.days && w.days < 7 ? '<p class="ml-muted ml-small">※1日の中で記録漏れの食事があると平均は実際より低く出ます。</p>' : ''}`;
}

// ---------- パネル（コピー / お気に入り / 目標） ----------
async function drawPanel() {
  const el = root.querySelector('#ml-sheet');
  if (state.panel === 'copy') {
    const all = await getAll('meals');
    all.sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
    const recent = all.slice(0, 40);
    el.innerHTML = `<div class="ml-row"><h2>過去の食事をコピー</h2><button class="btn" data-act="closePanel">閉じる</button></div>
      <p class="ml-muted ml-small">選ぶとフォームに入ります。「保存する」を押すまで記録はされません。</p>
      ${recent.length ? `<ul class="ml-pick">${recent.map((m) => pickRow(m, `${m.date} ${m.mealType}`, 'copyMeal')).join('')}</ul>` : '<p class="ml-muted">まだ過去の記録がありません。</p>'}`;
  } else if (state.panel === 'fav') {
    const [tpls, all] = await Promise.all([getAll('mealTemplates'), getAll('meals')]);
    tpls.sort((a, b) => (b.useCount || 0) - (a.useCount || 0));
    // よく食べる：同じ名前で2回以上記録したもの（最新の記録内容を使う）
    const byName = new Map();
    for (const m of all) {
      const key = (m.name || '').trim();
      if (!key) continue;
      const e = byName.get(key) || { count: 0, latest: null };
      e.count++;
      if (!e.latest || e.latest.createdAt < m.createdAt) e.latest = m;
      byName.set(key, e);
    }
    const freq = [...byName.values()].filter((e) => e.count >= 2).sort((a, b) => b.count - a.count).slice(0, 15);
    el.innerHTML = `<div class="ml-row"><h2>お気に入り・よく食べる</h2><button class="btn" data-act="closePanel">閉じる</button></div>
      <h3>お気に入り</h3>
      ${tpls.length ? `<ul class="ml-pick">${tpls.map((t) => pickRow(t.data, `★ ${t.useCount || 0}回使用`, 'useTpl', t.id, true)).join('')}</ul>` : '<p class="ml-muted ml-small">フォーム下の「☆ お気に入りに登録」で追加できます。</p>'}
      <h3>よく食べるメニュー（2回以上記録）</h3>
      ${freq.length ? `<ul class="ml-pick">${freq.map((e) => pickRow(e.latest, `${e.count}回記録`, 'copyMeal')).join('')}</ul>` : '<p class="ml-muted ml-small">同じ食事名で2回以上記録すると自動で表示されます。</p>'}`;
  } else if (state.panel === 'targets') {
    const tg = (await getSetting('nutritionTargets')) || {};
    el.innerHTML = `<div class="ml-row"><h2>1日の栄養目標・目安</h2><button class="btn" data-act="closePanel">閉じる</button></div>
      <p class="ml-muted ml-small">空欄の項目は「未設定」として扱い、目標との差を表示しません。${tg.estimated ? `<br>現在の値は${esc(tg.basis)}です。脂質は「以上」の目安です。` : ''}</p>
      <div class="ml-grid4">${NUTRI.map(({ k, label, unit }) => `<label class="field ml-num"><span>${label}</span><div class="ml-inwrap"><input inputmode="decimal" data-tg="${k}" value="${tg[k] ?? ''}" placeholder="未設定"><em>${unit}</em></div></label>`).join('')}</div>
      <h3>食事の習慣の目安</h3>
      <div class="ml-grid4">
        <label class="field ml-num"><span>ご飯（下限）</span><div class="ml-inwrap"><input inputmode="decimal" data-hb="riceMin" value="${state.habits.riceMin ?? ''}" placeholder="なし"><em>合</em></div></label>
        <label class="field ml-num"><span>ご飯（上限）</span><div class="ml-inwrap"><input inputmode="decimal" data-hb="riceMax" value="${state.habits.riceMax ?? ''}" placeholder="なし"><em>合</em></div></label>
        <label class="field ml-num"><span>プロテイン</span><div class="ml-inwrap"><input inputmode="decimal" data-hb="proteinTimes" value="${state.habits.proteinTimes ?? ''}" placeholder="なし"><em>回</em></div></label>
      </div>
      <p class="ml-err" id="ml-tg-err"></p>
      <div class="ml-actions"><button class="btn btn-primary" data-act="saveTargets">保存</button></div>`;
  }
  bind(el);
}
function pickRow(m, meta, act, id, isTpl) {
  const t = mealTotals(m);
  const title = m.name || (m.items || []).map((i) => i.name).filter(Boolean).join('・') || '（名称なし）';
  return `<li><button class="ml-pick-btn" data-act="${act}" data-id="${id || m.id}">
    <b>${esc(title)}</b>${m.amount ? ` <span class="ml-muted">${esc(m.amount)}</span>` : ''}
    <span class="ml-muted ml-small">${esc(meta)}・${NUTRI.map(({ k, unit }) => fmt(t[k], unit)).join(' / ')}</span></button>
    ${isTpl ? `<button class="btn ml-x" data-act="rmTpl" data-id="${id}" aria-label="お気に入りから外す">×</button>` : ''}</li>`;
}

// ---------- イベント ----------
function setPath(obj, path, val) {
  const ks = path.split('.');
  let o = obj;
  for (let i = 0; i < ks.length - 1; i++) o = o[ks[i]];
  o[ks.at(-1)] = val;
}
const NUM_KEYS = new Set(['kcal', 'p', 'f', 'c', 'proteinGrams']);

function bind(scope = root) {
  scope.querySelectorAll('[data-f]').forEach((inp) => {
    const path = inp.dataset.f;
    const key = path.split('.').at(-1);
    inp.addEventListener(inp.type === 'checkbox' ? 'change' : 'input', () => {
      if (inp.type === 'checkbox') { setPath(state.form, path, inp.checked); draw(); return; }
      if (NUM_KEYS.has(key)) {
        const v = num(inp.value);
        setPath(state.form, path, Number.isNaN(v) ? inp.value : v);
        inp.classList.toggle('ml-bad', Number.isNaN(v));
        if (state.form.mode === 'detail') updateDetailTotal();
      } else setPath(state.form, path, inp.value);
      persistDraft();
    });
  });
  
  scope.querySelectorAll('[data-src]').forEach((b) => b.addEventListener('click', () => {
    setPath(state.form, b.dataset.src, b.dataset.v);
    persistDraft();
    b.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    if (state.form.mode === 'detail') updateDetailTotal();
  }));
  scope.querySelectorAll('[data-act]').forEach((b) => {
    const ev = b.tagName === 'INPUT' ? 'change' : 'click';
    b.addEventListener(ev, (e) => onAct(b.dataset.act, b, e));
  });
}

function updateDetailTotal() {
  const el = root.querySelector('.ml-total');
  if (!el) return;
  const t = sumItems(state.form.items.map((i) => ({ ...i, ...Object.fromEntries(NUTRI.map(({ k }) => [k, typeof i[k] === 'number' ? i[k] : null])) })));
  el.innerHTML = `合計：${NUTRI.map(({ k, label, unit }) => `${label} ${fmt(t[k], unit)}`).join('　')}${t.estimated ? ' <span class="badge-est">推定を含む</span>' : ''}`;
}

async function onAct(act, el) {
  const f = state.form;
  switch (act) {
    case 'prev': state.date = addDays(state.date, -1); return draw();
    case 'next': state.date = addDays(state.date, 1); return draw();
    case 'date': if (el.value) state.date = el.value; return draw();
    case 'mode': switchMode(f, el.dataset.v); return draw();
    case 'mealType':
      f.mealType = el.dataset.v;
      el.parentElement.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === el));
      return;
    case 'addItem': f.items.push(emptyItem()); return draw();
    case 'addRice': {
      const go = Number(el.dataset.v), v = riceFor(go);
      if (f.mode === 'simple') {
        // 何も入力していない場合はご飯の値をそのまま入れる。入力済みの場合、空欄の項目は「未記録」のまま残す（ご飯分だけで埋めない）
        const allBlank = NUTRI.every(({ k }) => typeof f[k] !== 'number');
        for (const k of Object.keys(v)) if (allBlank || typeof f[k] === 'number') f[k] = r1((typeof f[k] === 'number' ? f[k] : 0) + v[k]);
        f.riceGo = r1((f.riceGo || 0) + go);
        f.source = 'estimate';
        if (!f.name) f.name = 'ご飯';
        else if (!f.name.includes('ご飯')) f.name += '＋ご飯';
      } else {
        const blank = f.items.length === 1 && !f.items[0].name && NUTRI.every(({ k }) => f.items[0][k] === null);
        const item = { name: 'ご飯（精白米）', amount: `${go}合（約${Math.round(RICE_G_PER_GO * go)}g）`, ...v, source: 'estimate', riceGo: go };
        if (blank) f.items[0] = item; else f.items.push(item);
      }
      return draw();
    }
    case 'resetRice': {
      const v = riceFor(f.riceGo || 0);
      for (const k of Object.keys(v)) if (typeof f[k] === 'number') { const n = r1(f[k] - v[k]); f[k] = n > 0 ? n : null; }
      f.riceGo = 0;
      if (f.name === 'ご飯') f.name = ''; else f.name = f.name.replace('＋ご飯', '');
      return draw();
    }
    case 'rmItem': f.items.splice(Number(el.dataset.i), 1); return draw();
    case 'clear': state.form = emptyForm(); state.editingId = null; state.restoredAt = null; return draw();
    case 'cancelEdit': state.editingId = null; state.form = emptyForm(); state.restoredAt = null; return draw();
    case 'panel': state.panel = el.dataset.v; return draw();
    case 'targets': state.panel = 'targets'; return draw();
    case 'closePanel': state.panel = null; return draw();
    case 'save': return save();
    case 'saveFav': return saveFav();
    case 'edit': {
      const m = (await getByDate('meals', state.date)).find((x) => x.id === el.dataset.id);
      if (!m) return;
      state.editingId = m.id; state.form = formFromMeal(m);
      await draw(); root.querySelector('#ml-form')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    case 'dup': {
      const m = (await getByDate('meals', state.date)).find((x) => x.id === el.dataset.id);
      if (!m) return;
      state.editingId = null; state.form = formFromMeal(m); state.form.mealType = guessMealType();
      await draw(); root.querySelector('#ml-form')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    case 'delete': {
      const m = (await getByDate('meals', state.date)).find((x) => x.id === el.dataset.id);
      if (!m || !confirm(`「${m.name || m.mealType}」の記録を削除しますか？`)) return;
      await del('meals', m.id);
      if (state.editingId === m.id) { state.editingId = null; state.form = emptyForm(); }
      return draw();
    }
    case 'copyMeal': {
      const m = (await getAll('meals')).find((x) => x.id === el.dataset.id);
      if (!m) return;
      const keepType = f.mealType;
      state.form = formFromMeal(m); state.form.mealType = keepType; state.panel = null;
      return draw();
    }
    case 'useTpl': {
      const t = (await getAll('mealTemplates')).find((x) => x.id === el.dataset.id);
      if (!t) return;
      const keepType = f.mealType;
      state.form = formFromMeal(t.data); state.form.mealType = keepType; state.panel = null;
      t.useCount = (t.useCount || 0) + 1; t.lastUsed = new Date().toISOString(); t.updatedAt = t.lastUsed;
      await put('mealTemplates', t);
      return draw();
    }
    case 'rmTpl': {
      if (!confirm('お気に入りから外しますか？（過去の記録は消えません）')) return;
      await del('mealTemplates', el.dataset.id); return draw();
    }
    case 'dayComplete': {
      const map = (await getSetting('mealDayComplete')) || {};
      if (el.checked) map[state.date] = true; else delete map[state.date];
      await setSetting('mealDayComplete', map);
      state.dayComplete = el.checked;
      return;
    }
    case 'saveTargets': {
      const tg = {};
      for (const inp of root.querySelectorAll('[data-tg]')) {
        const v = num(inp.value);
        if (Number.isNaN(v)) { root.querySelector('#ml-tg-err').textContent = '数値で入力してください。'; return; }
        tg[inp.dataset.tg] = v;
      }
      const hb = {};
      for (const inp of root.querySelectorAll('[data-hb]')) {
        const v = num(inp.value);
        if (Number.isNaN(v)) { root.querySelector('#ml-tg-err').textContent = '数値で入力してください。'; return; }
        hb[inp.dataset.hb] = v;
      }
      await setSetting('mealHabitTargets', hb);
      const prev = (await getSetting('nutritionTargets')) || {};
      const same = NUTRI.every(({ k }) => (prev[k] ?? null) === tg[k]);
      // 値を変えたら「本人設定」。変えずに保存した場合は推定の初期値のまま
      if (same && prev.estimated) Object.assign(tg, { fIsMin: prev.fIsMin, estimated: true, basis: prev.basis });
      else tg.fIsMin = !!prev.fIsMin && tg.f === prev.f;
      await setSetting('nutritionTargets', NUTRI.every(({ k }) => tg[k] === null) ? null : tg);
      state.panel = null; return draw();
    }
  }
}

// フォーム → 保存用レコード（検証込み）
function buildRecord() {
  const f = state.form;
  const err = (m) => { throw new Error(m); };
  const chk = (v, label) => { if (typeof v === 'string' || Number.isNaN(v)) err(`${label}は数値で入力してください。`); return v ?? null; };
  const rec = {
    schema: SCHEMA, date: state.date, mealType: f.mealType, mode: f.mode,
    name: f.name.trim(), amount: f.amount.trim(), note: f.note.trim(),
    proteinShake: f.proteinShake, proteinGrams: f.proteinShake ? chk(f.proteinGrams, 'プロテイン量') : null,
  };
  if (f.mode === 'simple') {
    if (!rec.name) err('食事名を入力してください。');
    for (const { k, label } of NUTRI) rec[k] = chk(f[k], label);
    rec.source = f.source; rec.items = []; rec.riceGo = f.riceGo || 0;
  } else {
    const items = f.items
      .map((i) => ({ name: i.name.trim(), amount: i.amount.trim(), source: i.source, riceGo: i.riceGo || 0, ...Object.fromEntries(NUTRI.map(({ k, label }) => [k, chk(i[k], `${i.name || '食品'}の${label}`)])) }))
      .filter((i) => i.name || NUTRI.some(({ k }) => i[k] !== null));
    if (!items.length) err('食品を1つ以上入力してください。');
    if (items.some((i) => !i.name)) err('食品名が空の行があります。');
    rec.items = items;
    rec.riceGo = r1(items.reduce((s, i) => s + (i.riceGo || 0), 0));
    // 詳細入力の合計は保存時に計算して持つ（分析・他画面から参照しやすくするため）。元の値は items に保持。
    const t = sumItems(items);
    for (const { k } of NUTRI) rec[k] = t[k] === null ? null : r1(t[k]);
    rec.source = t.estimated ? 'estimate' : 'label';
  }
  const quick = quickFromForm(f.quick, rec);
  if (quick) rec.quick = quick;
  if (NUTRI.every(({ k }) => rec[k] === null)) err('カロリー・PFCのどれか1つは入力してください（不明なら推定値で可）。');
  return rec;
}

async function save() {
  const errEl = root.querySelector('#ml-err');
  let rec;
  try { rec = buildRecord(); } catch (e) { errEl.textContent = e.message; return; }
  const now = new Date().toISOString();
  if (state.editingId) {
    const old = (await getByDate('meals', state.date)).find((x) => x.id === state.editingId) || (await getAll('meals')).find((x) => x.id === state.editingId);
    rec.id = state.editingId; rec.createdAt = old?.createdAt || now; rec.date = old?.date || rec.date;
  } else {
    // 重複防止：同じ日・同じ区分・同じ名前・同じカロリーの記録が既にある場合は確認
    const sameDay = await getByDate('meals', state.date);
    const dup = sameDay.find((m) => m.mealType === rec.mealType && (m.name || '') === rec.name && m.kcal === rec.kcal);
    if (dup && !confirm(`同じ内容（${rec.mealType}「${rec.name || '名称なし'}」）が既に記録されています。もう1件追加しますか？`)) return;
    rec.id = uid(); rec.createdAt = now;
  }
  rec.updatedAt = now;
  await put('meals', rec);
  state.editingId = null; state.form = emptyForm(); state.restoredAt = null;
  await draw();
  flash('保存しました');
}

async function saveFav() {
  const errEl = root.querySelector('#ml-err');
  let rec;
  try { rec = buildRecord(); } catch (e) { errEl.textContent = e.message; return; }
  const label = rec.name || rec.items.map((i) => i.name).join('・');
  const tpls = await getAll('mealTemplates');
  if (tpls.some((t) => (t.data.name || t.data.items?.map((i) => i.name).join('・')) === label)) {
    if (!confirm(`「${label}」は既にお気に入りにあります。もう1件登録しますか？`)) return;
  }
  const { date, id, createdAt, updatedAt, ...data } = rec;
  const now = new Date().toISOString();
  await put('mealTemplates', { id: uid(), data, useCount: 0, favorite: true, createdAt: now, updatedAt: now });
  flash('お気に入りに登録しました（食事の記録はまだ保存されていません）');
}

function flash(msg) {
  const d = document.createElement('div');
  d.className = 'ml-toast'; d.textContent = msg;
  document.body.appendChild(d);
  setTimeout(() => d.remove(), 2200);
}

// ---------- スタイル（ml- 接頭辞で土台と衝突しないようにする） ----------
function injectStyle() {
  if (document.getElementById('ml-style')) return;
  const s = document.createElement('style');
  s.id = 'ml-style';
  s.textContent = `
  .ml{display:flex;flex-direction:column;gap:16px;max-width:760px}
  .ml h1{margin:0;font-size:22px}.ml h2{margin:0;font-size:16px}.ml h3{font-size:14px;margin:14px 0 6px;color:var(--muted)}
  .ml-head{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
  .ml-date{display:flex;gap:6px;align-items:center}.ml-date input{background:var(--card);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:8px;font-size:16px}
  .ml-card{display:flex;flex-direction:column;gap:12px}
  .ml-row{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
  .ml-muted{color:var(--muted)}.ml-small{font-size:12px}.ml-sub{font-size:13px;color:var(--muted)}
  .ml-stats{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
  @media(min-width:640px){.ml-stats{grid-template-columns:repeat(4,1fr)}}
  .ml-stat{background:rgba(120,189,232,.06);border:1px solid var(--border);border-radius:12px;padding:10px}
  .ml-stat-l{font-size:12px;color:var(--muted)}.ml-stat-v{font-size:26px;font-weight:700;color:var(--text)}.ml-stat-v small{font-size:12px;margin-left:2px;color:var(--muted)}
  .ml-diff{font-size:11px;color:var(--muted)}.ml-diff.ok{color:var(--green)}.ml-diff.ng{color:#F3B95F}
  .ml-tabs{display:flex;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:3px}
  .ml-tabs button,.ml-chips button,.ml-src button{background:none;border:0;color:var(--muted);padding:8px 12px;border-radius:8px;font-size:14px;cursor:pointer}
  .ml-tabs button.on{background:var(--blue);color:#0B1220;font-weight:700}
  .ml-chips{display:flex;gap:6px;flex-wrap:wrap}.ml-chips button{border:1px solid var(--border)}.ml-chips button.on{border-color:var(--blue);color:var(--blue)}
  .ml-src{display:flex;border:1px solid var(--border);border-radius:8px}.ml-src button{padding:6px 10px;font-size:13px}.ml-src button.on{background:var(--border);color:var(--text)}
  .ml-quick{display:flex;gap:8px;flex-wrap:wrap}
  .ml-rice{display:flex;gap:6px;flex-wrap:wrap;align-items:center}.ml-rice .btn{padding:6px 10px;font-size:13px}
  .ml-habits{display:grid;grid-template-columns:1fr 1fr;gap:10px}.ml-habit{font-size:13px;display:flex;flex-direction:column;gap:4px;background:rgba(120,189,232,.06);border:1px solid var(--border);border-radius:12px;padding:10px}.ml-habit b{font-size:20px}
  .ml-bar{height:6px;background:var(--bg);border-radius:99px;overflow:hidden}.ml-bar i{display:block;height:100%;background:var(--blue);transition:width .4s}.ml-bar i.ok{background:var(--green)}
  .ml-ok{color:var(--green)}
  .ml .field{display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)}
  .ml .field input{background:var(--bg);color:var(--text);border:1px solid var(--border);border-radius:10px;padding:10px;font-size:16px;width:100%;box-sizing:border-box}
  .ml-inwrap{position:relative}.ml-inwrap em{position:absolute;right:10px;top:50%;transform:translateY(-50%);font-style:normal;font-size:12px;color:var(--muted)}
  .ml-inwrap input{padding-right:38px!important}.ml-bad{border-color:var(--danger)!important}
  .ml-grid4{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}@media(min-width:640px){.ml-grid4{grid-template-columns:repeat(4,1fr)}}
  .ml-grid2{display:grid;grid-template-columns:2fr 1fr;gap:8px}
  .ml-item{border:1px solid var(--border);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:8px}
  .ml-x{padding:4px 10px!important}.ml-wide{width:100%}
  .ml-total{font-size:13px;color:var(--text);background:rgba(98,168,220,.08);border:1px solid rgba(98,168,220,.3);border-radius:10px;padding:10px;line-height:1.7}
  .ml-more summary{cursor:pointer;color:var(--muted);font-size:13px}.ml-more[open]{display:flex;flex-direction:column;gap:8px}
  .ml-check{display:flex;gap:8px;align-items:center;font-size:14px;margin-top:8px}.ml-complete{margin-top:0;font-size:13px;color:var(--text)}
  .ml-err{color:var(--danger);margin:0;font-size:13px;min-height:1em}
  .ml-actions{display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap}
  .ml-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:10px}
  .ml-list li{border-bottom:1px solid var(--border);padding-bottom:10px}
  .ml-tag{font-size:11px;border:1px solid var(--blue);color:var(--blue);border-radius:6px;padding:1px 6px;margin-right:6px}
  .ml-li-act{display:flex;gap:6px;margin-top:6px}.ml-li-act .btn{font-size:12px;padding:5px 10px}
  .ml-danger{color:var(--danger)!important}.ml-link{font-size:12px;padding:5px 10px}
  .ml-table{width:100%;border-collapse:collapse;font-size:14px}.ml-table th,.ml-table td{padding:8px;border-bottom:1px solid var(--border);text-align:right}
  .ml-table th:first-child{text-align:left;color:var(--muted);font-weight:400}.ml-table thead th{font-size:12px;color:var(--muted);font-weight:400}
  .ml-sheet-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:50}
  .ml-sheet{position:fixed;left:0;right:0;bottom:0;max-height:80vh;overflow:auto;background:var(--card-solid);border-top:1px solid var(--border);border-radius:16px 16px 0 0;padding:16px 16px calc(16px + env(safe-area-inset-bottom));z-index:51;animation:mlUp .2s ease-out}
  @media(min-width:900px){.ml-sheet{left:50%;transform:translateX(-50%);width:600px;bottom:auto;top:10vh;border-radius:16px;border:1px solid var(--border)}}
  @keyframes mlUp{from{opacity:0;translate:0 30px}to{opacity:1;translate:0 0}}
  .ml-pick{list-style:none;padding:0;margin:0;display:flex;flex-direction:column;gap:6px}.ml-pick li{display:flex;gap:6px}
  .ml-pick-btn{flex:1;text-align:left;background:var(--bg);border:1px solid var(--border);border-radius:10px;padding:10px;color:var(--text);display:flex;flex-direction:column;gap:2px;cursor:pointer}
  .ml-toast{position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));transform:translateX(-50%);background:var(--green);color:#0B1220;padding:10px 16px;border-radius:999px;font-weight:700;z-index:60;font-size:14px}
  `;
  document.head.appendChild(s);
}
