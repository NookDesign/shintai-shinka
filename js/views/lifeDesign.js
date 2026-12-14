// 人生設計画面（#life）— 人生ビジョン・理念、長期・中期・短期の目標、BIG GOALS、将来の計画
// 記録は REBUILD と同じ形で rebuild ストアに保存（js/lifeDesign.js）。デザインは身体管理の画面と同じ部品を使う。
import { h, esc, today, jpDateFull, daysBetween, toast, modal, confirmDialog } from '../util.js';
import { refresh } from '../app.js';
import { weightStats } from '../data.js';
import {
  DOMAINS, domainOf, LIFE_TEXTS, WISH_CAT_LABEL, loadLife, horizonOf, goalProgress, milestoneProgress, wishProgress,
  normalizeStart, periodLabel, periodEnd, saveLifeText, saveMilestone, saveCondition, saveGoal, saveCheckin, saveWish, ensureWishCats, removeRow, saveRow,
} from '../lifeDesign.js';

const TABS = [['top', '全体'], ['vision', 'ビジョン・理念'], ['goals', '目標'], ['big', 'BIG GOALS'], ['plan', '将来の計画']];
const HZ = [['long', '長期目標', '数年先に到達したい姿（期限つき）'], ['mid', '中期目標', '1年単位の目標'], ['short', '短期目標', '月・週単位の目標']];
const G_STATUS = { active: '進行中', achieved: '達成', missed: '未達', dropped: '中止' };
const M_STATUS = { active: '進行中', achieved: '達成', dropped: '中止' };
const W_STATUS = { planned: '計画中', saving: '準備中', achieved: '達成', on_hold: '保留', dropped: 'やめた' };
const EV_CAT = { wish: 'やりたいことの達成', business: '事業', travel: '旅行', experience: '経験', purchase: '買い物', work_life: '仕事・生活', important: '大切な出来事', other: 'その他' };

const yen = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '—' : `${Math.round(Number(n)).toLocaleString('ja-JP')}円`);
const numFmt = (n) => (n == null || n === '' ? '—' : String(Math.round(Number(n) * 100) / 100));
const bar = (pct) => `<div class="progress"><div style="width:${pct ?? 0}%"></div></div>`;
const dBadge = (code) => { const [, n, c] = domainOf(code); return `<span class="badge" style="border-color:${c}88;color:${c}">${esc(n)}</span>`; };
const sBadge = (label, done) => `<span class="badge ${done ? 'badge-real' : ''}">${esc(label)}</span>`;
const nOrNull = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : NaN; };
function remain(date) {
  if (!date) return '';
  const d = daysBetween(today(), date);
  return d > 0 ? `あと${d}日` : d === 0 ? '今日まで' : `${-d}日超過`;
}

function ensureStyle() {
  if (document.getElementById('ld-style')) return;
  const s = document.createElement('style');
  s.id = 'ld-style';
  s.textContent = `
.ld-text { white-space: pre-wrap; line-height: 1.75; margin: 0; overflow-wrap: anywhere; }
.ld-item { border-top: 1px solid rgba(156,216,212,0.15); padding: 14px 0; }
.ld-item:first-of-type { border-top: 0; padding-top: 4px; }
.ld-item .t { font-weight: 700; font-size: 16px; overflow-wrap: anywhere; }
.ld-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; font-size: 13px; color: var(--muted); }
.ld-prog { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; margin-top: 8px; color: var(--muted); }
.ld-prog b { color: var(--text); font-variant-numeric: tabular-nums; }
.ld-item .progress { margin-top: 6px; }
.ld-acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.ld-cond { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 14px; }
.ld-cond input { width: 20px; height: 20px; flex-shrink: 0; accent-color: var(--green); }
.ld-cond span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ld-cond.done span { color: var(--muted); }
.ld-cond.done span b { text-decoration: line-through; font-weight: 400; }
.ld-near .li { color: inherit; text-decoration: none; }
.ld-hz { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.ld-hz > div { background: #08181c; border: 1px solid var(--border); border-radius: 12px; padding: 12px; min-width: 0; }
.ld-hz .l { font-size: 12px; color: var(--muted); }
.ld-hz .v { font-size: 24px; font-weight: 800; font-variant-numeric: tabular-nums; }
.ld-hz .v small { font-size: 12px; color: var(--muted); font-weight: 600; margin-left: 2px; }
@container main (max-width: 420px) { .ld-hz { grid-template-columns: 1fr; } .ld-hz > div { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; } }
.ld-year { font-size: 18px; font-weight: 800; margin: 0 0 6px; color: var(--blue); }
.ld-tl .li .s { white-space: normal; }
.ld-done summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; padding: 10px 0 4px; }
.ld-cats { display: flex; flex-wrap: wrap; gap: 6px; }
.ld-note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
`;
  document.head.appendChild(s);
}

export async function renderLifeDesign(c, params) {
  ensureStyle();
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : 'top';
  const L = await loadLife();
  c.appendChild(h(`<div class="page-head"><div><h1>人生設計</h1><p>ビジョンから今週の目標まで、ひとつの流れで管理する</p></div></div>`));
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#life?tab=${b.dataset.t}`; }; });
  c.appendChild(seg);
  if (tab === 'top') await renderTop(c, L);
  else if (tab === 'vision') renderVision(c, L);
  else if (tab === 'goals') renderGoals(c, L, HZ.some(([k]) => k === params.h) ? params.h : 'long');
  else if (tab === 'big') renderBig(c, L);
  else renderPlan(c, L);
}

// ---------------- 全体 ----------------
async function renderTop(c, L) {
  const g = h('<div class="grid g2"></div>');
  const vis = L.texts['life.vision'];
  g.appendChild(h(`<div class="card full"><h2><span>人生ビジョン</span><a class="btn btn-sm" href="#life?tab=vision">${vis ? '見る・編集' : '書く'}</a></h2>
    ${vis ? `<p class="ld-text">${esc(vis.text.length > 220 ? vis.text.slice(0, 220) + '…' : vis.text)}</p>` : '<p class="muted small" style="margin:0">まだ書いていません。目標はビジョンから逆算すると迷いにくくなります。</p>'}</div>`));

  const mids = L.goals.filter((x) => horizonOf(x) === 'mid'), shorts = L.goals.filter((x) => horizonOf(x) === 'short');
  const sum = (list, fn) => {
    const act = list.filter((x) => x.status !== 'dropped');
    const ps = act.map((x) => fn(x).pct).filter((p) => p != null);
    return { n: act.length, done: act.filter((x) => x.status === 'achieved').length, avg: ps.length ? Math.round(ps.reduce((a, b) => a + b, 0) / ps.length) : null, measured: ps.length };
  };
  const rows = [['long', '長期', sum(L.long, milestoneProgress)], ['mid', '中期', sum(mids, goalProgress)], ['short', '短期', sum(shorts, goalProgress)]];
  const wAct = L.wishes.filter((w) => w.status !== 'dropped');
  g.appendChild(h(`<div class="card"><h2><span>目標の進み具合</span><a class="btn btn-sm" href="#life?tab=goals">目標を開く</a></h2>
    <div class="ld-hz">${rows.map(([k, l, s]) => `<div><div class="l">${l}目標</div><div class="v">${s.n}<small>件</small></div><div class="l">${s.n ? `達成 ${s.done}件${s.avg != null ? `・平均 ${s.avg}%` : ''}` : '未登録'}</div></div>`).join('')}</div>
    <p class="ld-note">平均は進捗を記録した目標だけで計算しています（未記録の目標は含めません）。</p>
    <div class="kv" style="margin-top:8px"><span>BIG GOALS</span><span>${wAct.length ? `${wAct.filter((w) => w.status === 'achieved').length} / ${wAct.length}件 達成` : '未登録'}</span></div></div>`));

  // 身体の目標は身体管理で管理（ここでは表示だけ）
  try {
    const ws = await weightStats();
    const fg = ws.finalGoal;
    g.appendChild(h(`<div class="card"><h2><span>身体の目標</span><a class="btn btn-sm" href="#body">身体管理へ</a></h2>
      ${fg ? `<div class="stat"><div class="label">目標 ${esc(fmtKg(fg.weight))}${fg.date ? `（${esc(jpDateFull(fg.date))}）` : ''}</div>
        <div class="value">${ws.latest ? esc(fmtKg(ws.latest.weight)) : '未記録'}</div>
        <div class="sub">${ws.progress != null ? `達成率 ${Math.round(ws.progress)}%・あと ${esc(fmtKg(ws.remaining))}` : '体重の記録がありません'}</div></div>${ws.progress != null ? bar(Math.round(ws.progress)) : ''}`
        : '<p class="muted small">目標体重が未設定です。</p>'}
      <p class="ld-note">体重の目標は身体管理（成長ロードマップ）で管理しています。ここでは表示だけです。</p></div>`));
  } catch (_) { /* 身体の記録が読めなくても人生設計は表示する */ }

  // 期限が近いもの
  const t = today();
  const near = [
    ...L.long.filter((m) => m.status === 'active').map((m) => ({ d: m.target_date, title: m.title, kind: '長期目標', tab: 'goals&h=long' })),
    ...L.goals.filter((x) => x.status === 'active').map((x) => ({ d: periodEnd(x), title: x.title, kind: horizonOf(x) === 'mid' ? '中期目標' : '短期目標', tab: `goals&h=${horizonOf(x)}` })),
    ...L.wishes.filter((w) => !['achieved', 'dropped'].includes(w.status) && w.due_date).map((w) => ({ d: w.due_date, title: w.title, kind: 'BIG GOALS', tab: 'big' })),
  ].filter((x) => x.d && x.d >= t).sort((a, b) => a.d.localeCompare(b.d)).slice(0, 6);
  g.appendChild(h(`<div class="card"><h2><span>期限が近い目標</span></h2>
    ${near.length ? `<div class="list ld-near">${near.map((x) => `<a class="li" href="#life?tab=${x.tab}"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${esc(x.kind)}・${esc(jpDateFull(x.d))}まで</div></div><div class="v small">${esc(remain(x.d))}</div></a>`).join('')}</div>`
      : '<div class="empty">期限つきの進行中の目標はありません</div>'}</div>`));
  c.appendChild(g);
}
const fmtKg = (n) => (n == null ? '—' : `${(Math.round(n * 10) / 10).toFixed(1)}kg`);

// ---------------- ビジョン・理念 ----------------
function renderVision(c, L) {
  const g = h('<div class="grid g2"></div>');
  for (const [key, label, hint] of LIFE_TEXTS) {
    const v = L.texts[key];
    const card = h(`<div class="card ${key === 'life.vision' ? 'full' : ''}"><h2><span>${esc(label)}</span><button class="btn btn-sm">${v ? '編集' : '書く'}</button></h2>
      ${v ? `<p class="ld-text">${esc(v.text)}</p><p class="ld-note">${v.updatedAt ? `最終更新 ${esc(jpDateFull(v.updatedAt.slice(0, 10)))}` : ''}${v.fromReport ? '・REBUILDの日報から記録' : ''}</p>`
        : `<p class="muted small" style="margin:0">${esc(hint)}</p>`}</div>`);
    card.querySelector('button').onclick = () => editText(key, label, hint, v);
    g.appendChild(card);
  }
  c.appendChild(g);
}
async function editText(key, label, hint, v) {
  const body = h(`<div><div class="field"><label>${esc(hint)}</label><textarea name="text" rows="9" maxlength="2000">${esc(v?.text || '')}</textarea></div></div>`);
  await modal({ title: label, body, draftKey: `life-${key}`, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const text = body.querySelector('textarea').value.trim();
    if (!text) { toast('内容を入力してください', 'err'); return false; }
    await saveLifeText(key, text, v?.row); toast('保存しました'); refresh();
  } }] });
}

// ---------------- 目標（長期・中期・短期） ----------------
function renderGoals(c, L, hz) {
  const seg = h(`<div class="seg tabs">${HZ.map(([k, l]) => `<button data-h="${k}" class="${k === hz ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#life?tab=goals&h=${b.dataset.h}`; }; });
  c.appendChild(seg);
  const [, label, desc] = HZ.find(([k]) => k === hz);
  const card = h(`<div class="card"><h2><span>${label}<span class="small muted" style="font-weight:400">　${desc}</span></span><button class="btn btn-sm btn-primary">＋追加</button></h2><div class="ld-list"></div></div>`);
  const list = card.querySelector('.ld-list');
  card.querySelector('h2 button').onclick = () => (hz === 'long' ? editMilestone(null) : editGoal(null, hz, L));
  const items = hz === 'long' ? L.long : L.goals.filter((x) => horizonOf(x) === hz);
  const open = items.filter((x) => x.status === 'active'), closed = items.filter((x) => x.status !== 'active');
  const draw = (x) => (hz === 'long' ? milestoneItem(x, L) : goalItem(x, L));
  if (!items.length) list.appendChild(h(`<div class="empty">${label}はまだありません。「＋追加」から登録できます。</div>`));
  open.forEach((x) => list.appendChild(draw(x)));
  if (closed.length) {
    const d = h(`<details class="ld-done"><summary>達成・終了した${label}（${closed.length}件）</summary></details>`);
    closed.forEach((x) => d.appendChild(draw(x)));
    list.appendChild(d);
  }
  c.appendChild(card);
  if (hz !== 'long') c.appendChild(h('<p class="ld-note">中期目標は年単位、短期目標は月・週単位で登録します。短期目標は「上位の目標」に中期目標を選ぶと、つながりが表示されます。</p>'));
}

function milestoneItem(m, L) {
  const p = milestoneProgress(m);
  const el = h(`<div class="ld-item"><div class="t">${esc(m.title)}</div>
    <div class="ld-meta">${dBadge(m.domain_code)}${sBadge(M_STATUS[m.status] || m.status, m.status === 'achieved')}<span>期限 ${esc(jpDateFull(m.target_date))}${m.status === 'active' ? `（${esc(remain(m.target_date))}）` : ''}</span></div>
    <div class="ld-prog"><span>${p.pct != null ? `達成条件 ${p.met} / ${p.total}${p.auto ? `（自動判定${p.auto}件は未判定）` : ''}` : esc(p.label)}</span><b>${p.pct != null ? `${p.pct}%` : ''}</b></div>${p.pct != null ? bar(p.pct) : ''}
    <div class="ld-conds"></div>
    ${m.note ? `<p class="ld-note" style="white-space:pre-wrap">${esc(m.note)}</p>` : ''}
    <div class="ld-acts"><button class="btn btn-sm" data-a="cond">＋達成条件</button><button class="btn btn-sm" data-a="edit">編集</button><button class="btn btn-sm btn-ghost" data-a="del">削除</button></div></div>`);
  const box = el.querySelector('.ld-conds');
  for (const cd of m.conditions) {
    const auto = cd.kind === 'auto';
    const r = h(`<label class="ld-cond ${cd.met_on ? 'done' : ''}"><input type="checkbox" ${cd.met_on ? 'checked' : ''} ${auto ? 'disabled' : ''}><span><b>${esc(cd.label)}</b>${auto ? ` <span class="badge">自動判定（未対応）${cd.threshold != null ? ` ${esc(cd.comparator || '')}${esc(numFmt(cd.threshold))}${esc(cd.unit || '')}` : ''}</span>` : ''}${cd.met_on ? ` <span class="small muted">${esc(jpDateFull(cd.met_on))}</span>` : ''}</span><button class="icon-btn" aria-label="条件を削除">×</button></label>`);
    r.querySelector('input').onchange = async (e) => { await saveCondition({ ...cd, met_on: e.target.checked ? today() : null }); refresh(); };
    r.querySelector('button').onclick = async (e) => { e.preventDefault(); if (await confirmDialog('達成条件を削除', `「${cd.label}」を削除します。`)) { await removeRow('milestone_conditions', cd); refresh(); } };
    box.appendChild(r);
  }
  el.querySelector('[data-a=cond]').onclick = () => addCondition(m);
  el.querySelector('[data-a=edit]').onclick = () => editMilestone(m);
  el.querySelector('[data-a=del]').onclick = async () => {
    if (await confirmDialog('長期目標を削除', `「${m.title}」を一覧から外します（記録は端末に残ります）。`)) { await saveMilestone({ ...m, archived_at: new Date().toISOString() }); toast('削除しました'); refresh(); }
  };
  return el;
}

const domainSel = (v = 'LIFE') => `<select name="domain">${DOMAINS.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
const statusSel = (map, v) => `<select name="status">${Object.entries(map).map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;

async function editMilestone(m) {
  const body = h(`<div>
    <div class="field"><label>長期目標（100文字まで）</label><input name="title" maxlength="100" value="${esc(m?.title || '')}" placeholder="例：30歳までに経済的に自由になる"></div>
    <div class="row"><div class="field"><label>分野</label>${domainSel(m?.domain_code)}</div><div class="field"><label>期限</label><input type="date" name="date" value="${esc(m?.target_date || '')}"></div></div>
    ${m ? `<div class="field"><label>状態</label>${statusSel(M_STATUS, m.status)}</div>` : ''}
    <div class="field"><label>メモ（理由・考え方など、任意）</label><textarea name="note" rows="3">${esc(m?.note || '')}</textarea></div>
    ${m ? '' : '<p class="ld-note">達成条件は保存したあと「＋達成条件」から追加できます。</p>'}</div>`);
  await modal({ title: m ? '長期目標を編集' : '長期目標を追加', body, draftKey: m ? null : 'life-milestone-new', actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim(), date = f('date');
    if (!title) { toast('長期目標を入力してください', 'err'); return false; }
    if (!date) { toast('期限を入力してください', 'err'); return false; }
    const status = m ? f('status') : 'active';
    const decided = status === 'active' ? null : (m?.status === status && m.decided_on) || today();
    await saveMilestone({ ...(m || {}), title, domain_code: f('domain'), target_date: date, status, decided_on: decided, note: f('note').trim() || null });
    toast('保存しました'); refresh();
  } }] });
}
async function addCondition(m) {
  const body = h(`<div><div class="field"><label>達成条件（例：貯金300万円、事業の月利益30万円）</label><input name="label" maxlength="100"></div></div>`);
  await modal({ title: '達成条件を追加', body, actions: [{ label: 'キャンセル', value: false }, { label: '追加', cls: 'btn-primary', onClick: async () => {
    const label = body.querySelector('input').value.trim();
    if (!label) { toast('条件を入力してください', 'err'); return false; }
    await saveCondition({ milestone_id: m.id, domain_code: m.domain_code, label, sort: m.conditions.length });
    refresh();
  } }] });
}

function goalItem(g, L) {
  const p = goalProgress(g);
  const parent = g.parent_id ? L.goals.find((x) => x.id === g.parent_id) : null;
  const kids = L.goals.filter((x) => x.parent_id === g.id && x.status !== 'dropped');
  const valTxt = g.measure === 'check' ? '' : `現在 ${p.current != null ? esc(numFmt(p.current)) + esc(g.unit || '') : '未記録'} / 目標 ${esc(numFmt(g.target_value))}${esc(g.unit || '')}`;
  const el = h(`<div class="ld-item"><div class="t">${esc(g.title)}</div>
    <div class="ld-meta">${dBadge(g.domain_code)}${sBadge(G_STATUS[g.status] || g.status, g.status === 'achieved')}<span>${esc(periodLabel(g))}</span>${g.status === 'active' ? `<span>（${esc(remain(periodEnd(g)))}）</span>` : ''}</div>
    ${parent ? `<div class="ld-note">上位の目標：${esc(parent.title)}</div>` : ''}${kids.length ? `<div class="ld-note">この目標につながる短期目標：${kids.length}件（達成 ${kids.filter((k) => k.status === 'achieved').length}件）</div>` : ''}
    <div class="ld-prog"><span>${p.pct != null || p.current != null ? valTxt : esc(p.label || '')}${p.lastDate ? `（${esc(jpDateFull(p.lastDate))}）` : ''}</span><b>${p.pct != null ? `${p.pct}%` : ''}</b></div>${p.pct != null ? bar(p.pct) : ''}
    <div class="ld-acts">${g.measure !== 'check' && g.status === 'active' ? '<button class="btn btn-sm btn-primary" data-a="ci">進捗を記録</button>' : ''}
      ${g.status === 'active' ? '<button class="btn btn-sm" data-a="done">達成にする</button>' : ''}<button class="btn btn-sm" data-a="edit">編集</button><button class="btn btn-sm btn-ghost" data-a="del">削除</button></div></div>`);
  el.querySelector('[data-a=ci]')?.addEventListener('click', () => checkinModal(g));
  el.querySelector('[data-a=done]')?.addEventListener('click', async () => { await saveGoal({ ...g, status: 'achieved' }); toast('達成にしました'); refresh(); });
  el.querySelector('[data-a=edit]').onclick = () => editGoal(g, horizonOf(g), L);
  el.querySelector('[data-a=del]').onclick = async () => {
    if (await confirmDialog('目標を削除', `「${g.title}」を一覧から外します（記録は端末に残ります）。`)) { await saveGoal({ ...g, deleted_at: new Date().toISOString() }); toast('削除しました'); refresh(); }
  };
  return el;
}

async function editGoal(g, hz, L) {
  const t = today();
  const type = g?.period_type || (hz === 'mid' ? 'year' : 'month');
  const start = g?.period_start || t;
  const y0 = Number(t.slice(0, 4));
  const years = Array.from({ length: 11 }, (_, i) => y0 - 1 + i);
  const parents = L.goals.filter((x) => x.period_type === 'year' && x.id !== g?.id && (x.status === 'active' || x.id === g?.parent_id));
  const body = h(`<div>
    <div class="field"><label>目標（100文字まで）</label><input name="title" maxlength="100" value="${esc(g?.title || '')}" placeholder="${hz === 'mid' ? '例：事業の売上を月50万円にする' : '例：今月は本を4冊読む'}"></div>
    <div class="row"><div class="field"><label>分野</label>${domainSel(g?.domain_code)}</div>
      ${hz === 'short' ? `<div class="field"><label>期間</label><select name="ptype"><option value="month" ${type === 'month' ? 'selected' : ''}>月</option><option value="week" ${type === 'week' ? 'selected' : ''}>週</option></select></div>` : ''}</div>
    <div class="field" data-p="year" ${type === 'year' ? '' : 'hidden'}><label>年</label><select name="year">${years.map((y) => `<option value="${y}" ${String(y) === start.slice(0, 4) ? 'selected' : ''}>${y}年</option>`).join('')}</select></div>
    <div class="field" data-p="month" ${type === 'month' ? '' : 'hidden'}><label>月</label><input type="month" name="month" value="${esc(start.slice(0, 7))}"></div>
    <div class="field" data-p="week" ${type === 'week' ? '' : 'hidden'}><label>週（その週のどの日でも可。月曜始まりにそろえます）</label><input type="date" name="week" value="${esc(start)}"></div>
    <div class="field"><label>測り方</label><select name="measure"><option value="manual" ${g?.measure !== 'check' ? 'selected' : ''}>数値で測る</option><option value="check" ${g?.measure === 'check' ? 'selected' : ''}>達成したかどうか</option></select></div>
    <div class="row" data-num><div class="field"><label>開始時の値（任意）</label><input name="base" inputmode="decimal" value="${g?.baseline_value ?? ''}"></div>
      <div class="field"><label>目標値</label><input name="target" inputmode="decimal" value="${g?.target_value ?? ''}"></div>
      <div class="field"><label>単位</label><input name="unit" maxlength="10" value="${esc(g?.unit || '')}" placeholder="冊・万円など"></div></div>
    <p class="ld-note" data-num>開始時の値より目標値が小さいときは「減らす目標」として計算します。開始時の値が空欄のときは0から数えます。</p>
    ${hz === 'short' ? `<div class="field"><label>上位の目標（中期目標、任意）</label><select name="parent"><option value="">なし</option>${parents.map((x) => `<option value="${esc(x.id)}" ${x.id === g?.parent_id ? 'selected' : ''}>${esc(x.title)}（${esc(periodLabel(x))}）</option>`).join('')}</select></div>` : ''}
    ${g ? `<div class="field"><label>状態</label>${statusSel(G_STATUS, g.status)}</div>` : ''}</div>`);
  const sync = () => {
    const pt = hz === 'mid' ? 'year' : body.querySelector('[name=ptype]').value;
    body.querySelectorAll('[data-p]').forEach((el) => { el.hidden = el.dataset.p !== pt; });
    const num = body.querySelector('[name=measure]').value !== 'check';
    body.querySelectorAll('[data-num]').forEach((el) => { el.hidden = !num; });
  };
  body.querySelector('[name=ptype]')?.addEventListener('change', sync);
  body.querySelector('[name=measure]').addEventListener('change', sync);
  sync();
  await modal({ title: `${hz === 'mid' ? '中期' : '短期'}目標を${g ? '編集' : '追加'}`, body, draftKey: g ? null : `life-goal-new-${hz}`, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim();
    if (!title) { toast('目標を入力してください', 'err'); return false; }
    const ptype = hz === 'mid' ? 'year' : f('ptype');
    const raw = ptype === 'year' ? `${f('year')}-01-01` : ptype === 'month' ? f('month') : f('week');
    if (!raw) { toast('期間を選んでください', 'err'); return false; }
    const measure = f('measure');
    let base = null, target = null, direction = 'up';
    if (measure !== 'check') {
      base = nOrNull(f('base')); target = nOrNull(f('target'));
      if (Number.isNaN(base) || Number.isNaN(target)) { toast('数値を正しく入力してください', 'err'); return false; }
      if (target == null) { toast('目標値を入力してください', 'err'); return false; }
      if (base != null && target < base) direction = 'down';
    }
    await saveGoal({ ...(g || {}), title, domain_code: f('domain'), period_type: ptype, period_start: normalizeStart(ptype, raw), measure: measure === 'check' ? 'check' : (g?.measure === 'auto' ? 'auto' : 'manual'),
      baseline_value: base, target_value: target, unit: measure === 'check' ? null : (f('unit').trim() || null), direction,
      parent_id: hz === 'short' ? (f('parent') || null) : (g?.parent_id ?? null), status: g ? f('status') : 'active' });
    toast('保存しました'); refresh();
  } }] });
}

async function checkinModal(g) {
  const hist = g.checkins.slice().reverse();
  const body = h(`<div><p class="muted small" style="margin-top:0">${esc(g.title)}（目標 ${esc(numFmt(g.target_value))}${esc(g.unit || '')}）</p>
    <div class="row"><div class="field"><label>日付</label><input type="date" name="date" value="${today()}" max="${today()}"></div><div class="field"><label>現在の値${g.unit ? `（${esc(g.unit)}）` : ''}</label><input name="value" inputmode="decimal"></div></div>
    <div class="field"><label>メモ（任意）</label><input name="note" maxlength="200"></div>
    <p class="ld-note">同じ日の記録は上書きされます。</p>
    ${hist.length ? `<h3 style="font-size:14px;margin:12px 0 4px">これまでの記録</h3><div class="list">${hist.map((x) => `<div class="li"><div class="grow"><div class="t">${esc(numFmt(x.value))}${esc(g.unit || '')}</div><div class="s">${esc(jpDateFull(x.date))}${x.note ? `・${esc(x.note)}` : ''}</div></div><button class="icon-btn" data-del="${esc(x.id)}" aria-label="記録を削除">×</button></div>`).join('')}</div>` : ''}</div>`);
  body.querySelectorAll('[data-del]').forEach((b) => { b.onclick = async () => {
    const x = g.checkins.find((k) => k.id === b.dataset.del);
    if (x && await confirmDialog('進捗の記録を削除', `${jpDateFull(x.date)} の記録（${numFmt(x.value)}${g.unit || ''}）を削除します。`)) { await removeRow('goal_checkins', x); b.closest('.li').remove(); g.checkins = g.checkins.filter((k) => k.id !== x.id); refresh(); }
  }; });
  await modal({ title: '進捗を記録', body, actions: [{ label: '閉じる', value: false }, { label: '記録', cls: 'btn-primary', onClick: async () => {
    const date = body.querySelector('[name=date]').value, v = nOrNull(body.querySelector('[name=value]').value);
    if (!date) { toast('日付を入力してください', 'err'); return false; }
    if (v == null || Number.isNaN(v)) { toast('値を数値で入力してください', 'err'); return false; }
    await saveCheckin(g, { date, value: v, note: body.querySelector('[name=note]').value.trim() });
    toast('記録しました'); refresh();
  } }] });
}

// ---------------- BIG GOALS ----------------
function renderBig(c, L) {
  const act = L.wishes.filter((w) => w.status !== 'dropped');
  const card = h(`<div class="card"><h2><span>BIG GOALS<span class="small muted" style="font-weight:400">　人生でやりたいこと・手に入れたいもの</span></span><button class="btn btn-sm btn-primary">＋追加</button></h2>
    <div class="kv"><span>登録</span><span>${act.length}件（必達 ${act.filter((w) => w.commitment === 'must').length}件）</span></div>
    <div class="kv"><span>達成</span><span>${act.filter((w) => w.status === 'achieved').length}件</span></div>
    <div class="ld-list" style="margin-top:8px"></div>
    <p class="ld-note">REBUILDの「やりたいこと」をBIG GOALSとして表示しています。準備できた金額は、REBUILDで貯金から割り当てた実際の金額です。</p></div>`);
  card.querySelector('h2 button').onclick = () => editWish(null, L);
  const list = card.querySelector('.ld-list');
  const open = L.wishes.filter((w) => !['achieved', 'dropped'].includes(w.status)), closed = L.wishes.filter((w) => ['achieved', 'dropped'].includes(w.status));
  if (!L.wishes.length) list.appendChild(h('<div class="empty">BIG GOALSはまだありません。「＋追加」から登録できます。</div>'));
  open.forEach((w) => list.appendChild(wishItem(w, L)));
  if (closed.length) { const d = h(`<details class="ld-done"><summary>達成・やめたもの（${closed.length}件）</summary></details>`); closed.forEach((w) => d.appendChild(wishItem(w, L))); list.appendChild(d); }
  c.appendChild(card);
}
function wishItem(w, L) {
  const p = wishProgress(w);
  const el = h(`<div class="ld-item"><div class="t">${esc(w.title)}</div>
    <div class="ld-meta">${w.categoryName ? `<span class="badge">${esc(w.categoryName)}</span>` : ''}${w.commitment === 'must' ? '<span class="badge badge-pred">必達</span>' : ''}${sBadge(W_STATUS[w.status] || w.status, w.status === 'achieved')}
      <span>優先度 ${'★'.repeat(6 - (w.priority || 3))}</span>${w.due_date ? `<span>期限 ${esc(jpDateFull(w.due_date))}${w.status !== 'achieved' ? `（${esc(remain(w.due_date))}）` : ''}</span>` : ''}${w.target_age ? `<span>${w.target_age}歳までに</span>` : ''}</div>
    ${w.status === 'achieved' ? `<div class="ld-prog"><span>${w.achieved_on ? `${esc(jpDateFull(w.achieved_on))}に達成` : '達成'}${w.actual_amount != null ? `・実際の金額 ${esc(yen(w.actual_amount))}` : ''}</span><b>100%</b></div>${bar(100)}`
      : p.pct != null ? `<div class="ld-prog"><span>準備できた金額 ${esc(yen(w.funded))} / ${esc(yen(w.target_amount))}</span><b>${p.pct}%</b></div>${bar(p.pct)}` : `<div class="ld-prog"><span>${esc(p.label)}</span></div>`}
    ${w.memo ? `<p class="ld-note" style="white-space:pre-wrap">${esc(w.memo)}</p>` : ''}
    <div class="ld-acts">${w.status !== 'achieved' ? '<button class="btn btn-sm" data-a="done">達成にする</button>' : ''}<button class="btn btn-sm" data-a="edit">編集</button><button class="btn btn-sm btn-ghost" data-a="del">削除</button></div></div>`);
  el.querySelector('[data-a=done]')?.addEventListener('click', () => editWish(w, L, true));
  el.querySelector('[data-a=edit]').onclick = () => editWish(w, L);
  el.querySelector('[data-a=del]').onclick = async () => {
    if (await confirmDialog('BIG GOALを削除', `「${w.title}」を一覧から外します（記録は端末に残ります）。`)) { await saveWish({ ...w, archived_at: new Date().toISOString() }); toast('削除しました'); refresh(); }
  };
  return el;
}
async function editWish(w, L, markDone = false) {
  const cats = L.wishCats.length ? L.wishCats : [['LIFE GOALS'], ['TRAVEL'], ['EXPERIENCE'], ['LIFESTYLE']].map(([n]) => ({ id: `wishcat-${n.toLowerCase().replace(/\s+/g, '-')}`, name: n }));
  const cat0 = w?.category_id || cats[0].id;
  const status = markDone ? 'achieved' : (w?.status || 'planned');
  const body = h(`<div>
    <div class="field"><label>やりたいこと・手に入れたいもの（100文字まで）</label><input name="title" maxlength="100" value="${esc(w?.title || '')}"></div>
    <div class="field"><label>カテゴリー</label><select name="cat">${cats.map((x) => `<option value="${esc(x.id)}" ${x.id === cat0 ? 'selected' : ''}>${esc(WISH_CAT_LABEL[x.name] || x.name)}</option>`).join('')}</select></div>
    <div class="row"><div class="field"><label>必要な金額（円・任意）</label><input name="amount" inputmode="numeric" value="${w?.target_amount ?? ''}"></div><div class="field"><label>優先度（1が最優先）</label><select name="prio">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === (w?.priority || 3) ? 'selected' : ''}>${n}</option>`).join('')}</select></div></div>
    <div class="row"><div class="field"><label>期限（任意）</label><input type="date" name="due" value="${esc(w?.due_date || '')}"></div><div class="field"><label>何歳までに（任意）</label><input name="age" inputmode="numeric" value="${w?.target_age ?? ''}"></div></div>
    <label class="ld-cond"><input type="checkbox" name="must" ${w?.commitment === 'must' ? 'checked' : ''}><span>必達（必ず期限までに達成する。期限が必要）</span></label>
    <div class="field"><label>状態</label>${statusSel(W_STATUS, status)}</div>
    <div class="row" data-done><div class="field"><label>達成した日</label><input type="date" name="adate" value="${esc(w?.achieved_on || today())}" max="${today()}"></div><div class="field"><label>実際の金額（円・任意）</label><input name="actual" inputmode="numeric" value="${w?.actual_amount ?? ''}"></div></div>
    <div class="field"><label>メモ（理由・詳細など、任意）</label><textarea name="memo" rows="3">${esc(w?.memo || '')}</textarea></div></div>`);
  const sync = () => { body.querySelector('[data-done]').hidden = body.querySelector('[name=status]').value !== 'achieved'; };
  body.querySelector('[name=status]').addEventListener('change', sync); sync();
  await modal({ title: markDone ? '達成を記録' : w ? 'BIG GOALを編集' : 'BIG GOALを追加', body, draftKey: w ? null : 'life-wish-new', actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim();
    if (!title) { toast('内容を入力してください', 'err'); return false; }
    const amount = nOrNull(f('amount')), age = nOrNull(f('age')), actual = nOrNull(f('actual'));
    if ([amount, age, actual].some(Number.isNaN) || (amount != null && amount <= 0) || (age != null && (age < 0 || age > 120)) || (actual != null && actual < 0)) { toast('金額・年齢を正しく入力してください', 'err'); return false; }
    const must = body.querySelector('[name=must]').checked, due = f('due') || null;
    if (must && !due) { toast('必達にするときは期限を入れてください', 'err'); return false; }
    const st = f('status');
    if (st === 'achieved' && !f('adate')) { toast('達成した日を入力してください', 'err'); return false; }
    if (!L.wishCats.length) await ensureWishCats([]);
    await saveWish({ ...(w || {}), title, category_id: f('cat'), target_amount: amount == null ? null : Math.round(amount), priority: Number(f('prio')), due_date: due, target_age: age == null ? null : Math.round(age),
      commitment: must ? 'must' : 'lifetime', status: st, achieved_on: st === 'achieved' ? f('adate') : null, actual_amount: st === 'achieved' && actual != null ? Math.round(actual) : null, memo: f('memo').trim() || null });
    toast('保存しました'); refresh();
  } }] });
}

// ---------------- 将来の計画（目標を年ごとに並べる） ----------------
function renderPlan(c, L) {
  const items = [
    ...L.long.filter((m) => m.status !== 'dropped').map((m) => ({ d: m.target_date, t: m.title, k: '長期目標', done: m.status === 'achieved', code: m.domain_code })),
    ...L.goals.filter((g) => g.period_type === 'year' && g.status !== 'dropped').map((g) => ({ d: periodEnd(g), t: g.title, k: '中期目標', done: g.status === 'achieved', code: g.domain_code })),
    ...L.wishes.filter((w) => w.status !== 'dropped' && (w.due_date || w.achieved_on)).map((w) => ({ d: w.status === 'achieved' && w.achieved_on ? w.achieved_on : w.due_date, t: w.title, k: 'BIG GOALS', done: w.status === 'achieved', code: w.domain_code })),
  ].filter((x) => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const noDate = L.wishes.filter((w) => !['dropped', 'achieved'].includes(w.status) && !w.due_date);
  const g = h('<div class="grid g2"></div>');
  const byYear = items.reduce((m, x) => ((m[x.d.slice(0, 4)] = m[x.d.slice(0, 4)] || []).push(x), m), {});
  const years = Object.keys(byYear).sort();
  const tl = h(`<div class="card full ld-tl"><h2><span>年ごとの計画</span></h2>${years.length ? '' : '<div class="empty">期限つきの長期目標・中期目標・BIG GOALSを登録すると、ここに年ごとに並びます。</div>'}</div>`);
  for (const y of years) {
    tl.appendChild(h(`<div style="margin-top:10px"><div class="ld-year">${y}年</div><div class="list">${byYear[y].map((x) => `<div class="li"><div class="grow"><div class="t">${x.done ? '✓ ' : ''}${esc(x.t)}</div><div class="s">${esc(x.k)}・${esc(jpDateFull(x.d))}${x.done ? '・達成' : ''}</div></div>${dBadge(x.code)}</div>`).join('')}</div></div>`));
  }
  if (noDate.length) tl.appendChild(h(`<div style="margin-top:10px"><div class="ld-year" style="color:var(--muted)">期限なし</div><div class="list">${noDate.map((w) => `<div class="li"><div class="grow"><div class="t">${esc(w.title)}</div><div class="s">BIG GOALS${w.target_age ? `・${w.target_age}歳までに` : ''}</div></div></div>`).join('')}</div></div>`));
  g.appendChild(tl);
  g.appendChild(eventsCard(L));
  c.appendChild(g);
}

// ---------------- 年表（これまでの出来事）— REBUILD の life_events と同じ形で保存 ----------------
function eventsCard(L) {
  const all = L.events; // 新しい順
  let shown = 30;
  const card = h(`<div class="card full"><h2><span>年表（これまでの出来事）</span><button class="btn btn-sm" data-a="add">＋ 出来事</button></h2><div class="ev-body"></div>
    <p class="ld-note">人生の大切な出来事を日付つきで残せます。BIG GOALSの達成から作られた出来事は、カテゴリーを変えられません。</p></div>`);
  card.querySelector('[data-a=add]').onclick = () => editEvent(null, L);
  const body = card.querySelector('.ev-body');
  const draw = () => {
    body.innerHTML = '';
    if (!all.length) { body.appendChild(h('<div class="empty">まだ出来事がありません。「＋ 出来事」から追加できます（REBUILDの年表を取り込んだ場合もここに表示されます）。</div>')); return; }
    const list = all.slice(0, shown);
    const byYear = list.reduce((m, e) => ((m[e.date.slice(0, 4)] = m[e.date.slice(0, 4)] || []).push(e), m), {});
    for (const y of Object.keys(byYear).sort().reverse()) {
      const wrap = h(`<div style="margin-top:10px"><div class="ld-year">${y}年</div><div class="list"></div></div>`);
      for (const e of byYear[y]) {
        const li = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${esc(e.title)}</div>
          <div class="s">${esc(jpDateFull(e.date))}・${esc(EV_CAT[e.category] || 'その他')}</div>
          ${e.detail ? `<div class="s" style="white-space:pre-wrap">${esc(e.detail)}</div>` : ''}${e.memory ? `<div class="s" style="white-space:pre-wrap">思い出：${esc(e.memory)}</div>` : ''}</div>
          <span class="small muted">編集</span></div>`);
        li.onclick = () => editEvent(e, L);
        wrap.querySelector('.list').appendChild(li);
      }
      body.appendChild(wrap);
    }
    if (all.length > shown) {
      const more = h(`<button class="btn btn-sm" style="margin-top:10px">さらに表示（残り${all.length - shown}件）</button>`);
      more.onclick = () => { shown += 30; draw(); };
      body.appendChild(more);
    }
  };
  draw();
  return card;
}

async function editEvent(e, L) {
  const isWish = e?.category === 'wish';
  const cats = Object.entries(EV_CAT).filter(([k]) => k !== 'wish');
  const ms = L.long.filter((m) => m.status !== 'dropped' || m.id === e?.milestone_id);
  const body = h(`<div>
    <div class="field"><label>日付</label><input type="date" name="date" value="${esc(e?.date || today())}"></div>
    <div class="field"><label>出来事（100文字まで）</label><input name="title" maxlength="100" value="${esc(e?.title || '')}"></div>
    <div class="field"><label>カテゴリー</label>${isWish ? `<input value="${esc(EV_CAT.wish)}" disabled>` : `<select name="cat">${cats.map(([k, l]) => `<option value="${k}" ${k === (e?.category || 'important') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`}</div>
    <div class="field"><label>内容（任意）</label><textarea name="detail" rows="3">${esc(e?.detail || '')}</textarea></div>
    <div class="field"><label>思い出・感じたこと（任意）</label><textarea name="memory" rows="3">${esc(e?.memory || '')}</textarea></div>
    ${ms.length ? `<div class="field"><label>関係する長期目標（任意）</label><select name="ms"><option value="">なし</option>${ms.map((m) => `<option value="${esc(m.id)}" ${m.id === e?.milestone_id ? 'selected' : ''}>${esc(m.title)}</option>`).join('')}</select></div>` : ''}
  </div>`);
  const f = (n) => body.querySelector(`[name=${n}]`)?.value ?? '';
  const actions = [{ label: 'キャンセル', value: false }];
  if (e) actions.push({ label: '削除', cls: 'btn-ghost', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', onClick: async () => {
    const title = f('title').trim(), date = f('date');
    if (!title) { toast('出来事を入力してください', 'err'); return false; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('日付を入力してください', 'err'); return false; }
    await saveRow('life_events', { wish_id: null, milestone_id: null, archived_at: null, ...(e || {}), date, title: title.slice(0, 100),
      category: isWish ? 'wish' : f('cat'), detail: f('detail').trim() || null, memory: f('memory').trim() || null,
      milestone_id: ms.length ? (f('ms') || null) : (e?.milestone_id ?? null) });
    toast('保存しました'); refresh();
    return true;
  } });
  const r = await modal({ title: e ? '出来事を編集' : '出来事を追加', body, draftKey: e ? null : 'life-event-new', actions });
  if (r === 'del') {
    if (!(await confirmDialog('出来事を削除', `「${e.title}」を年表から外します（記録は端末に残ります）。`))) return;
    await saveRow('life_events', { ...e, archived_at: new Date().toISOString() }); toast('削除しました'); refresh();
  }
}
