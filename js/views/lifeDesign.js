// 人生設計画面（#life）— 人生ビジョン・理念、長期・中期・短期の目標、BIG GOALS、将来の計画
// 記録は REBUILD と同じ形で rebuild ストアに保存（js/lifeDesign.js）。デザインはアプリ共通の部品（ネオングラス）を使う。
import { h, esc, today, jpDateFull, daysBetween, toast, modal, confirmDialog } from '../util.js';
import { refresh } from '../app.js';
import { weightStats } from '../data.js';
import {
  DOMAINS, domainOf, LIFE_TEXTS, WISH_CAT_LABEL, loadLife, horizonOf, goalProgress, milestoneProgress, wishProgress, wishTotals,
  stateOfMilestone, stateOfGoal, stateOfWish, STATE_LABEL, SPEC_FIELDS, saveWishImage, RECUR_LABEL, recurDone, recurNow, newId,
  normalizeStart, periodLabel, periodEnd, saveLifeText, saveMilestone, saveCondition, saveGoal, saveCheckin, saveWish, saveAllocation, saveRecurCheck,
  ensureWishCats, removeRow, saveRow,
} from '../lifeDesign.js';

const TABS = [['top', '全体'], ['vision', 'ビジョン・理念'], ['goals', '目標'], ['big', 'BIG GOALS'], ['plan', '将来の計画']];
const HZ = [['long', '長期目標', '3〜5年先に到達したい姿'], ['mid', '中期目標', '1年単位の目標'], ['short', '短期目標', '月・週・毎日の目標']];
const G_STATUS = { active: '進行中', achieved: '達成', missed: '未達', dropped: '中止' };
const M_STATUS = { active: '進行中', achieved: '達成', dropped: '中止' };
const W_STATUS = { planned: '未着手', saving: '準備中', achieved: '達成', on_hold: '保留', dropped: 'やめた' };
const EV_CAT = { wish: 'やりたいことの達成', business: '事業', travel: '旅行', experience: '経験', purchase: '買い物', work_life: '仕事・生活', important: '大切な出来事', other: 'その他' };

const yen = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? '—' : `${Math.round(Number(n)).toLocaleString('ja-JP')}円`);
// 1万円以上は「○万円」で表示（端数がある場合は円で表示）
const man = (n) => {
  if (n == null || n === '' || !Number.isFinite(Number(n))) return '未設定';
  const v = Math.round(Number(n));
  return v >= 10000 && v % 10000 === 0 ? `${(v / 10000).toLocaleString('ja-JP')}万円` : yen(v);
};
const numFmt = (n) => (n == null || n === '' ? '—' : String(Math.round(Number(n) * 100) / 100));
const bar = (pct) => `<div class="progress"><div style="width:${pct ?? 0}%"></div></div>`;
const dBadge = (code) => { const [, n, c] = domainOf(code); return `<span class="badge" style="border-color:${c}88;color:${c}">${esc(n)}</span>`; };
const stBadge = (st) => `<span class="badge ld-st-${st} ${st === 'done' ? 'badge-real' : ''}">${esc(STATE_LABEL[st] || st)}</span>`;
const nOrNull = (v) => { if (v === '' || v == null) return null; const n = Number(String(v).replace(/[,，円]/g, '')); return Number.isFinite(n) ? n : NaN; };
// 「万円」単位の入力（例：50 → 500,000円）
const manIn = (v) => { const n = nOrNull(v); return n == null || Number.isNaN(n) ? n : Math.round(n * 10000); };
const manOut = (v) => (v == null || v === '' ? '' : String(Math.round(Number(v) / 100) / 100));
function remain(date) {
  if (!date) return '';
  const d = daysBetween(today(), date);
  return d > 0 ? `あと${d}日` : d === 0 ? '今日まで' : `${-d}日超過`;
}
const fmtKg = (n) => (n == null ? '—' : `${(Math.round(n * 10) / 10).toFixed(1)}kg`);

function ensureStyle() {
  if (document.getElementById('ld-style')) return;
  const s = document.createElement('style');
  s.id = 'ld-style';
  s.textContent = `
.ld-text { white-space: pre-wrap; line-height: 1.75; margin: 0; overflow-wrap: anywhere; }
.ld-ol { display: flex; flex-direction: column; gap: 10px; }
.ld-ol .n { display: flex; gap: 10px; align-items: baseline; }
.ld-ol .n i { font-style: normal; font-weight: 800; color: var(--neon); min-width: 1.6em; text-align: right; font-variant-numeric: tabular-nums; text-shadow: var(--glow); }
.ld-ol .n b { font-weight: 700; overflow-wrap: anywhere; }
.ld-ol .d { color: var(--muted); font-size: 14px; margin: 2px 0 0 calc(1.6em + 10px); overflow-wrap: anywhere; }
.ld-ol p { margin: 4px 0 0; overflow-wrap: anywhere; }
.ld-motto { font-weight: 800; letter-spacing: .08em; color: var(--neon); text-shadow: var(--glow); }
.ld-item { border-top: 1px solid var(--border); padding: 14px 0; }
.ld-item:first-of-type { border-top: 0; padding-top: 4px; }
.ld-item .t { font-weight: 700; font-size: 16px; overflow-wrap: anywhere; }
.ld-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: 6px; font-size: 13px; color: var(--muted); }
.ld-prog { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; margin-top: 8px; color: var(--muted); }
.ld-prog b { color: var(--text); font-variant-numeric: tabular-nums; white-space: nowrap; }
.ld-item .progress { margin-top: 6px; }
.ld-acts { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.ld-cond { display: flex; align-items: center; gap: 8px; padding: 6px 0; font-size: 14px; }
.ld-cond input { width: 20px; height: 20px; flex-shrink: 0; accent-color: var(--neon); }
.ld-cond span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.ld-cond.done span { color: var(--muted); }
.ld-cond.done span b { text-decoration: line-through; font-weight: 400; }
.ld-cond b { font-weight: 400; }
.ld-near .li { color: inherit; text-decoration: none; }
.ld-hz { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.ld-hz > * { background: var(--glass-deep); border: 1px solid var(--border); border-radius: 12px; padding: 12px; min-width: 0; }
.ld-hz .l { font-size: 12px; color: var(--muted); }
.ld-hz .v { font-size: 24px; font-weight: 800; font-variant-numeric: tabular-nums; }
.ld-hz .v small { font-size: 12px; color: var(--muted); font-weight: 600; margin-left: 2px; }
@container main (max-width: 420px) { .ld-hz { grid-template-columns: 1fr; } .ld-hz > * { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; } }
.ld-year { font-size: 18px; font-weight: 800; margin: 0 0 6px; color: var(--neon); }
.ld-tl .li .s { white-space: normal; }
.ld-done summary { cursor: pointer; color: var(--muted); font-size: 13px; font-weight: 600; padding: 10px 0 4px; }
.ld-note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
.ld-note-box { white-space: pre-wrap; font-size: 13px; color: var(--muted); margin: 8px 0 0; padding: 10px 12px; border-radius: 12px; background: var(--glass-deep); border: 1px solid var(--border); overflow-wrap: anywhere; }
.ld-sum { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.ld-sum > div { background: var(--glass-deep); border: 1px solid var(--border); border-radius: 12px; padding: 12px; min-width: 0; }
.ld-sum .l { font-size: 12px; color: var(--muted); }
.ld-sum .v { font-size: 22px; font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1.3; overflow-wrap: anywhere; }
.ld-sum .s { font-size: 12px; color: var(--muted); }
.ld-w { display: block; width: 100%; text-align: left; background: none; border: 0; border-top: 1px solid var(--border); padding: 12px 0; color: inherit; cursor: pointer; }
.ld-w:first-child { border-top: 0; }
.ld-w .row1 { display: flex; justify-content: space-between; gap: 10px; align-items: baseline; }
.ld-w .tt { font-weight: 700; overflow-wrap: anywhere; min-width: 0; }
.ld-w .am { font-weight: 800; font-variant-numeric: tabular-nums; white-space: nowrap; }
.ld-w .am.unset { color: var(--muted); font-weight: 600; font-size: 13px; }
.ld-w .progress { height: 6px; margin-top: 6px; }
.ld-cat-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.ld-st-doing { border-color: rgba(156,216,212,.5); color: var(--neon); }
.ld-st-todo { color: var(--muted); }
.ld-st-hold, .ld-st-missed { border-color: rgba(251,191,36,.5); color: var(--warn); }
.ld-hero { display: grid; grid-template-columns: minmax(0, 220px) minmax(0, 1fr); gap: 16px; align-items: center; }
.ld-hero .ph { aspect-ratio: 1 / 1; border-radius: 16px; overflow: hidden; background: var(--glass-deep); border: 1px solid var(--border); display: grid; place-items: center; color: var(--muted); font-size: 13px; text-align: center; padding: 0; cursor: pointer; width: 100%; }
.ld-hero .ph img { width: 100%; height: 100%; object-fit: cover; display: block; }
.ld-hero .k { font-size: 12px; letter-spacing: .12em; color: var(--neon); font-weight: 800; text-shadow: var(--glow); }
.ld-hero .tt { font-size: 22px; font-weight: 800; line-height: 1.35; margin: 4px 0; overflow-wrap: anywhere; }
.ld-hero .sp { font-size: 13px; color: var(--muted); overflow-wrap: anywhere; }
.ld-hero .am { font-size: 26px; font-weight: 800; font-variant-numeric: tabular-nums; margin-top: 8px; }
@container main (max-width: 560px) { .ld-hero { grid-template-columns: 1fr; } .ld-hero .ph { max-width: 420px; margin: 0 auto; } }
.ld-hero.mini { grid-template-columns: 96px minmax(0, 1fr); gap: 12px; }
.ld-hero.mini .ph { border-radius: 12px; max-width: none; margin: 0; }
.ld-hero.mini .tt { font-size: 17px; }
.ld-hero.mini .am { font-size: 18px; margin-top: 4px; }
@container main (max-width: 560px) { .ld-hero.mini { grid-template-columns: 96px minmax(0, 1fr); } }
.ld-w .thumb { width: 40px; height: 40px; border-radius: 8px; object-fit: cover; flex-shrink: 0; border: 1px solid var(--border); }
.ld-st-recur { border-color: rgba(156,216,212,.35); color: var(--neon-mid); }
`;
  document.head.appendChild(s);
}

export async function renderLifeDesign(c, params) {
  ensureStyle();
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : 'top';
  const L = await loadLife();
  c.appendChild(h(`<div class="page-head"><div><h1>人生設計</h1><p>ビジョンから毎日の行動まで、ひとつの流れで管理する</p></div></div>`));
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
    ${vis ? `<p class="ld-text">${esc(vis.text.length > 220 ? vis.text.slice(0, 220) + '…' : vis.text)}</p>` : '<p class="muted small" style="margin:0">まだ書いていません。目標はビジョンから逆算すると迷いにくくなります。</p>'}
    ${L.texts['life.philosophy'] ? '<p class="ld-motto" style="margin:12px 0 0">BUILD IN SILENCE. RETURN WITH RESULTS.</p>' : ''}</div>`));

  const topWish = L.wishes.find((w) => w.featured && w.status !== 'dropped');
  if (topWish) g.appendChild(featuredCard(topWish, L, true));
  const mids = L.goals.filter((x) => horizonOf(x) === 'mid'), shorts = L.goals.filter((x) => horizonOf(x) === 'short');
  const sum = (list, stFn) => {
    const act = list.filter((x) => !['dropped'].includes(x.status));
    const st = act.map(stFn);
    return { n: act.length, done: st.filter((s) => s === 'done').length, doing: st.filter((s) => s === 'doing' || s === 'recur').length, todo: st.filter((s) => s === 'todo').length };
  };
  const rows = [['long', '長期', sum(L.long, stateOfMilestone)], ['mid', '中期', sum(mids, stateOfGoal)], ['short', '短期', sum(shorts, stateOfGoal)]];
  const wt = wishTotals(L.wishes);
  g.appendChild(h(`<div class="card"><h2><span>目標の状況</span><a class="btn btn-sm" href="#life?tab=goals">目標を開く</a></h2>
    <div class="ld-hz">${rows.map(([k, l, s]) => `<a href="#life?tab=goals&h=${k}" style="color:inherit;text-decoration:none"><div class="l">${l}目標</div><div class="v">${s.n}<small>件</small></div><div class="l">${s.n ? `完了 ${s.done}・進行中 ${s.doing}・未着手 ${s.todo}` : '未登録'}</div></a>`).join('')}</div>
    <div class="kv" style="margin-top:10px"><span>BIG GOALS</span><span>${wt.count ? `完了 ${wt.done} / ${wt.count}件` : '未登録'}</span></div>
    ${wt.count ? `<div class="kv"><span>目標予算の合計（一回の目標）</span><span>${esc(man(wt.target))}</span></div><div class="kv"><span>積み立て済み</span><span>${esc(yen(wt.funded))}${wt.rate != null ? `（${wt.rate}%）` : ''}</span></div>` : ''}</div>`));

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

  // 今日・今週・今月のチェック（繰り返しの短期目標）
  const recur = L.goals.filter((x) => x.recur && x.status === 'active');
  if (recur.length) {
    const card = h(`<div class="card"><h2><span>毎日・毎週・毎月の目標</span><a class="btn btn-sm" href="#life?tab=goals&h=short">開く</a></h2></div>`);
    for (const r of recur) { const p = goalProgress(r); card.appendChild(h(`<div style="margin-top:6px"><div class="ld-prog" style="margin-top:0"><span>${esc(r.title)}</span><b>${esc(p.label || '')}</b></div>${bar(p.pct)}</div>`)); }
    g.appendChild(card);
  }

  // 期限が近いもの
  const t = today();
  const near = [
    ...L.long.filter((m) => m.status === 'active' && m.target_date).map((m) => ({ d: m.target_date, title: m.title, kind: '長期目標', tab: 'goals&h=long' })),
    ...L.goals.filter((x) => x.status === 'active' && !x.recur).map((x) => ({ d: periodEnd(x), title: x.title, kind: horizonOf(x) === 'mid' ? '中期目標' : '短期目標', tab: `goals&h=${horizonOf(x)}` })),
    ...L.wishes.filter((w) => !['achieved', 'dropped'].includes(w.status) && w.due_date).map((w) => ({ d: w.due_date, title: w.title, kind: 'BIG GOALS', tab: 'big' })),
  ].filter((x) => x.d && x.d >= t).sort((a, b) => a.d.localeCompare(b.d)).slice(0, 6);
  g.appendChild(h(`<div class="card"><h2><span>期限が近い目標</span></h2>
    ${near.length ? `<div class="list ld-near">${near.map((x) => `<a class="li" href="#life?tab=${x.tab}"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${esc(x.kind)}・${esc(jpDateFull(x.d))}まで</div></div><div class="v small">${esc(remain(x.d))}</div></a>`).join('')}</div>`
      : '<div class="empty">期限つきの進行中の目標はありません</div>'}</div>`));
  c.appendChild(g);
}

// ---------------- ビジョン・理念 ----------------
// 「1. 見出し」の次の行を説明として表示する（それ以外の行は段落）
function formatText(text) {
  const lines = String(text).split('\n');
  const out = [];
  let cur = null;
  for (const raw of lines) {
    const line = raw.trim();
    const m = /^(\d+)[.．、)]\s*(.+)$/.exec(line);
    if (m) { cur = { n: m[1], t: m[2], d: [] }; out.push(cur); continue; }
    if (!line) { cur = null; continue; }
    if (cur && /^\s+|^[^\d]/.test(raw) && cur.d.length < 3 && raw !== line) { cur.d.push(line); continue; }
    if (cur && !cur.d.length && out[out.length - 1] === cur && !/^(BUILD|REBUILD)/.test(line) && line.length < 60 && !/。$/.test(cur.t)) { cur.d.push(line); continue; }
    cur = null;
    out.push({ p: line });
  }
  if (!out.some((x) => x.n)) return `<p class="ld-text">${esc(text)}</p>`;
  return `<div class="ld-ol">${out.map((x) => (x.n ? `<div><div class="n"><i>${esc(x.n)}</i><b>${esc(x.t)}</b></div>${x.d.map((d) => `<div class="d">${esc(d)}</div>`).join('')}</div>`
    : `<p${/^[A-Z .|｜]+$/.test(x.p.replace(/[^\x20-\x7E｜]/g, '')) && /^[A-Z]/.test(x.p) ? ' class="ld-motto"' : ''}>${esc(x.p)}</p>`)).join('')}</div>`;
}
function formatPlain(text) {
  return `<div class="ld-ol">${String(text).split(/\n+/).map((l) => l.trim()).filter(Boolean)
    .map((l) => `<p${/^[A-Z][A-Z .]+\.?$/.test(l) ? ' class="ld-motto"' : ''}>${esc(l)}</p>`).join('')}</div>`;
}
function renderVision(c, L) {
  const g = h('<div class="grid g2"></div>');
  for (const [key, label, hint] of LIFE_TEXTS) {
    const v = L.texts[key];
    const listy = ['life.values', 'life.rules', 'life.money_policy'].includes(key);
    const card = h(`<div class="card ${['life.vision', 'life.philosophy'].includes(key) ? 'full' : ''}"><h2><span>${esc(label)}</span><button class="btn btn-sm">${v ? '編集' : '書く'}</button></h2>
      ${v ? `${listy ? formatText(v.text) : formatPlain(v.text)}<p class="ld-note">${v.updatedAt ? `最終更新 ${esc(jpDateFull(v.updatedAt.slice(0, 10)))}` : ''}${v.fromReport ? '・REBUILDの日報から記録' : ''}</p>`
        : `<p class="muted small" style="margin:0">${esc(hint)}</p>`}</div>`);
    card.querySelector('button').onclick = () => editText(key, label, hint, v);
    g.appendChild(card);
  }
  c.appendChild(g);
  c.appendChild(h('<p class="ld-note">番号つきの行（例：「1. 感謝」）は見出し、その次の行は説明として表示します。</p>'));
}
async function editText(key, label, hint, v) {
  const body = h(`<div><div class="field"><label>${esc(hint)}</label><textarea name="text" rows="12" maxlength="4000">${esc(v?.text || '')}</textarea></div></div>`);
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
  if (hz === 'mid') c.appendChild(h('<p class="ld-note">売上・利益などの具体的な数値目標は<a href="#biz">事業管理</a>で管理します（人生設計には重複して登録しません）。</p>'));
  if (hz === 'short') c.appendChild(h('<p class="ld-note">「毎日・毎週・毎月」の目標は、期間が変わるとチェックが新しくなります（過去のチェックは記録に残ります）。短期目標の「上位の目標」に中期目標を選ぶと、つながりが表示されます。</p>'));
}

function checklistHtml(items, doneFn) {
  return items.map((x) => `<label class="ld-cond ${doneFn(x) ? 'done' : ''}" data-id="${esc(x.id)}"><input type="checkbox" ${doneFn(x) ? 'checked' : ''}><span><b>${esc(x.label)}</b>${x.done_on ? ` <span class="small muted">${esc(jpDateFull(x.done_on))}</span>` : ''}</span></label>`).join('');
}

function milestoneItem(m, L) {
  const p = milestoneProgress(m);
  const st = stateOfMilestone(m);
  const wishes = L.wishes.filter((w) => w.milestone_id === m.id);
  const el = h(`<div class="ld-item"><div class="t">${esc(m.title)}</div>
    <div class="ld-meta">${dBadge(m.domain_code)}${stBadge(st)}<span>${m.target_date ? `期限 ${esc(jpDateFull(m.target_date))}${m.status === 'active' ? `（${esc(remain(m.target_date))}）` : ''}` : `期限 未設定${m.horizon_note ? `（目安 ${esc(m.horizon_note)}）` : ''}`}</span></div>
    <div class="ld-prog"><span>${p.pct != null ? `達成した項目 ${p.met} / ${p.total}${p.auto ? `（自動判定${p.auto}件は未判定）` : ''}` : esc(p.label)}</span><b>${p.pct != null ? `${p.pct}%` : ''}</b></div>${p.pct != null ? bar(p.pct) : ''}
    <div class="ld-conds"></div>
    ${m.note ? `<div class="ld-note-box">${esc(m.note)}</div>` : ''}
    ${wishes.length ? `<p class="ld-note">関係するBIG GOALS：${wishes.map((w) => esc(w.title)).join('、')}</p>` : ''}
    <div class="ld-acts"><button class="btn btn-sm" data-a="cond">＋項目</button><button class="btn btn-sm" data-a="edit">編集</button><button class="btn btn-sm btn-ghost" data-a="del">削除</button></div></div>`);
  const box = el.querySelector('.ld-conds');
  for (const cd of m.conditions) {
    const auto = cd.kind === 'auto';
    const r = h(`<label class="ld-cond ${cd.met_on ? 'done' : ''}"><input type="checkbox" ${cd.met_on ? 'checked' : ''} ${auto ? 'disabled' : ''}><span><b>${esc(cd.label)}</b>${auto ? ` <span class="badge">自動判定（未対応）${cd.threshold != null ? ` ${esc(cd.comparator || '')}${esc(numFmt(cd.threshold))}${esc(cd.unit || '')}` : ''}</span>` : ''}${cd.met_on ? ` <span class="small muted">${esc(jpDateFull(cd.met_on))}</span>` : ''}</span><button class="icon-btn" aria-label="項目を削除">×</button></label>`);
    r.querySelector('input').onchange = async (e) => { await saveCondition({ ...cd, met_on: e.target.checked ? today() : null }); refresh(); };
    r.querySelector('button').onclick = async (e) => { e.preventDefault(); if (await confirmDialog('項目を削除', `「${cd.label}」を削除します。`)) { await removeRow('milestone_conditions', cd); refresh(); } };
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
    <div class="field"><label>長期目標（100文字まで）</label><input name="title" maxlength="100" value="${esc(m?.title || '')}" placeholder="例：事業・経済"></div>
    <div class="row"><div class="field"><label>分野</label>${domainSel(m?.domain_code)}</div><div class="field"><label>期限（任意）</label><input type="date" name="date" value="${esc(m?.target_date || '')}"></div></div>
    <div class="field"><label>期間の目安（任意。例：3〜5年）</label><input name="hnote" maxlength="20" value="${esc(m?.horizon_note || '')}"></div>
    ${m ? `<div class="field"><label>状態</label>${statusSel(M_STATUS, m.status)}</div>` : ''}
    <div class="field"><label>達成条件・メモ（任意）</label><textarea name="note" rows="3">${esc(m?.note || '')}</textarea></div>
    ${m ? '' : '<p class="ld-note">具体的にやることは、保存したあと「＋項目」から追加できます。</p>'}</div>`);
  await modal({ title: m ? '長期目標を編集' : '長期目標を追加', body, draftKey: m ? null : 'life-milestone-new', actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim();
    if (!title) { toast('長期目標を入力してください', 'err'); return false; }
    const status = m ? f('status') : 'active';
    const decided = status === 'active' ? null : (m?.status === status && m.decided_on) || today();
    await saveMilestone({ ...(m || {}), title, domain_code: f('domain'), target_date: f('date') || null, horizon_note: f('hnote').trim() || null, status, decided_on: decided, note: f('note').trim() || null });
    toast('保存しました'); refresh();
  } }] });
}
async function addCondition(m) {
  const body = h(`<div><div class="field"><label>項目（例：複数の事業を展開する）</label><input name="label" maxlength="100"></div></div>`);
  await modal({ title: '項目を追加', body, actions: [{ label: 'キャンセル', value: false }, { label: '追加', cls: 'btn-primary', onClick: async () => {
    const label = body.querySelector('input').value.trim();
    if (!label) { toast('項目を入力してください', 'err'); return false; }
    await saveCondition({ milestone_id: m.id, domain_code: m.domain_code, label, sort: m.conditions.length + 1 });
    refresh();
  } }] });
}

function goalItem(g, L) {
  const p = goalProgress(g);
  const st = stateOfGoal(g);
  const parent = g.parent_id ? L.goals.find((x) => x.id === g.parent_id) : null;
  const kids = L.goals.filter((x) => x.parent_id === g.id && x.status !== 'dropped');
  const list = Array.isArray(g.checklist) ? g.checklist : [];
  const valTxt = g.measure === 'check' ? '' : `現在 ${p.current != null ? esc(numFmt(p.current)) + esc(g.unit || '') : '未記録'} / 目標 ${esc(numFmt(g.target_value))}${esc(g.unit || '')}`;
  const progText = p.done != null ? esc(p.label) : (p.pct != null || p.current != null ? valTxt : esc(p.label || ''));
  const end = periodEnd(g);
  const el = h(`<div class="ld-item"><div class="t">${esc(g.title)}</div>
    <div class="ld-meta">${dBadge(g.domain_code)}${stBadge(st)}<span>${esc(periodLabel(g))}</span>${g.status === 'active' && end ? `<span>（${esc(remain(end))}）</span>` : ''}</div>
    ${parent ? `<div class="ld-note">↑ 上位の目標：${esc(parent.title)}</div>` : ''}
    ${kids.length ? `<div class="ld-note">↓ この目標につながる短期目標：${kids.map((k) => esc(k.title)).join('、')}</div>` : ''}
    <div class="ld-prog"><span>${progText}${p.lastDate ? `（${esc(jpDateFull(p.lastDate))}）` : ''}</span><b>${p.pct != null ? `${p.pct}%` : ''}</b></div>${p.pct != null ? bar(p.pct) : ''}
    <div class="ld-checks"></div>
    ${g.note ? `<div class="ld-note-box">${esc(g.note)}</div>` : ''}
    <div class="ld-acts">${g.measure !== 'check' && g.status === 'active' ? '<button class="btn btn-sm btn-primary" data-a="ci">進捗を記録</button>' : ''}
      ${g.status === 'active' && !g.recur ? '<button class="btn btn-sm" data-a="done">達成にする</button>' : ''}<button class="btn btn-sm" data-a="edit">編集</button><button class="btn btn-sm btn-ghost" data-a="del">削除</button></div></div>`);
  if (list.length) {
    const box = el.querySelector('.ld-checks');
    if (g.recur) {
      const { ids } = recurDone(g);
      box.innerHTML = checklistHtml(list.map((x) => ({ ...x, done_on: null })), (x) => ids.includes(x.id));
      box.querySelectorAll('.ld-cond input').forEach((inp) => { inp.onchange = async () => {
        const next = [...box.querySelectorAll('.ld-cond')].filter((l) => l.querySelector('input').checked).map((l) => l.dataset.id);
        await saveRecurCheck(g, next); refresh();
      }; });
    } else {
      box.innerHTML = checklistHtml(list, (x) => !!x.done_on);
      box.querySelectorAll('.ld-cond input').forEach((inp) => { inp.onchange = async () => {
        const id = inp.closest('.ld-cond').dataset.id;
        await saveGoal({ ...g, checklist: list.map((x) => (x.id === id ? { ...x, done_on: inp.checked ? today() : null } : x)) }); refresh();
      }; });
    }
  }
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
  const type = g?.recur ? `r-${g.recur}` : (g?.period_type || (hz === 'mid' ? 'year' : 'month'));
  const start = g?.period_start || t;
  const y0 = Number(t.slice(0, 4));
  const years = Array.from({ length: 11 }, (_, i) => y0 - 1 + i);
  const parents = L.goals.filter((x) => x.period_type === 'year' && !x.recur && x.id !== g?.id && (x.status === 'active' || x.id === g?.parent_id));
  const list = Array.isArray(g?.checklist) ? g.checklist : [];
  const body = h(`<div>
    <div class="field"><label>目標（100文字まで）</label><input name="title" maxlength="100" value="${esc(g?.title || '')}" placeholder="${hz === 'mid' ? '例：退職・独立準備' : '例：今月は本を4冊読む'}"></div>
    <div class="row"><div class="field"><label>分野</label>${domainSel(g?.domain_code)}</div>
      ${hz === 'short' ? `<div class="field"><label>期間</label><select name="ptype">${[['month', '月（1回）'], ['week', '週（1回）'], ['r-day', '毎日（繰り返し）'], ['r-week', '毎週（繰り返し）'], ['r-month', '毎月（繰り返し）']].map(([v, l]) => `<option value="${v}" ${v === type ? 'selected' : ''}>${l}</option>`).join('')}</select></div>` : ''}</div>
    <div class="field" data-p="year" ${type === 'year' ? '' : 'hidden'}><label>年</label><select name="year">${years.map((y) => `<option value="${y}" ${String(y) === start.slice(0, 4) ? 'selected' : ''}>${y}年</option>`).join('')}</select></div>
    <div class="row" data-p="year" ${type === 'year' ? '' : 'hidden'}><div class="field"><label>開始日（任意）</label><input type="date" name="sdate" value="${esc(g?.start_date || '')}"></div><div class="field"><label>終了日（任意）</label><input type="date" name="edate" value="${esc(g?.end_date || '')}"></div></div>
    <div class="field" data-p="month" ${type === 'month' ? '' : 'hidden'}><label>月</label><input type="month" name="month" value="${esc(start.slice(0, 7))}"></div>
    <div class="field" data-p="week" ${type === 'week' ? '' : 'hidden'}><label>週（その週のどの日でも可。月曜始まりにそろえます）</label><input type="date" name="week" value="${esc(start)}"></div>
    <div class="field"><label>測り方</label><select name="measure"><option value="check" ${!g || g.measure === 'check' ? 'selected' : ''}>チェック項目・達成したかどうか</option><option value="manual" ${g && g.measure !== 'check' ? 'selected' : ''}>数値で測る</option></select></div>
    <div data-chk><div class="field"><label>チェック項目（1行に1つ・任意）</label><textarea name="items" rows="4">${esc(list.map((x) => x.label).join('\n'))}</textarea></div></div>
    <div class="row" data-num><div class="field"><label>開始時の値（任意）</label><input name="base" inputmode="decimal" value="${g?.baseline_value ?? ''}"></div>
      <div class="field"><label>目標値</label><input name="target" inputmode="decimal" value="${g?.target_value ?? ''}"></div>
      <div class="field"><label>単位</label><input name="unit" maxlength="10" value="${esc(g?.unit || '')}" placeholder="冊・時間など"></div></div>
    <p class="ld-note" data-num>開始時の値より目標値が小さいときは「減らす目標」として計算します。開始時の値が空欄のときは0から数えます。</p>
    ${hz === 'short' ? `<div class="field"><label>上位の目標（中期目標、任意）</label><select name="parent"><option value="">なし</option>${parents.map((x) => `<option value="${esc(x.id)}" ${x.id === g?.parent_id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>` : ''}
    <div class="field"><label>内容・メモ（任意）</label><textarea name="note" rows="3">${esc(g?.note || '')}</textarea></div>
    ${g ? `<div class="field"><label>状態</label>${statusSel(G_STATUS, g.status)}</div>` : ''}</div>`);
  const sync = () => {
    const pt = hz === 'mid' ? 'year' : body.querySelector('[name=ptype]').value;
    body.querySelectorAll('[data-p]').forEach((el) => { el.hidden = el.dataset.p !== pt; });
    const recur = pt.startsWith('r-');
    const mSel = body.querySelector('[name=measure]');
    if (recur) mSel.value = 'check';
    mSel.disabled = recur;
    const num = mSel.value !== 'check';
    body.querySelectorAll('[data-num]').forEach((el) => { el.hidden = !num; });
    body.querySelectorAll('[data-chk]').forEach((el) => { el.hidden = num; });
  };
  body.querySelector('[name=ptype]')?.addEventListener('change', sync);
  body.querySelector('[name=measure]').addEventListener('change', sync);
  sync();
  await modal({ title: `${hz === 'mid' ? '中期' : '短期'}目標を${g ? '編集' : '追加'}`, body, draftKey: g ? null : `life-goal-new-${hz}`, actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim();
    if (!title) { toast('目標を入力してください', 'err'); return false; }
    const pt = hz === 'mid' ? 'year' : f('ptype');
    const recur = pt.startsWith('r-') ? pt.slice(2) : null;
    const ptype = recur ? (recur === 'month' ? 'month' : 'week') : pt;
    const raw = recur ? t : ptype === 'year' ? `${f('year')}-01-01` : ptype === 'month' ? f('month') : f('week');
    if (!raw) { toast('期間を選んでください', 'err'); return false; }
    const sdate = ptype === 'year' && !recur ? (f('sdate') || null) : null, edate = ptype === 'year' && !recur ? (f('edate') || null) : null;
    if (sdate && edate && edate < sdate) { toast('終了日は開始日より後にしてください', 'err'); return false; }
    const measure = recur ? 'check' : f('measure');
    let base = null, target = null, direction = 'up', checklist = [];
    if (measure !== 'check') {
      base = nOrNull(f('base')); target = nOrNull(f('target'));
      if (Number.isNaN(base) || Number.isNaN(target)) { toast('数値を正しく入力してください', 'err'); return false; }
      if (target == null) { toast('目標値を入力してください', 'err'); return false; }
      if (base != null && target < base) direction = 'down';
    } else {
      // 同じ文の項目はIDとチェック状態を引き継ぐ
      checklist = f('items').split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 30)
        .map((label) => list.find((x) => x.label === label) || { id: newId(), label, done_on: null });
    }
    if (recur && !checklist.length) { toast('繰り返しの目標はチェック項目を1つ以上入れてください', 'err'); return false; }
    await saveGoal({ ...(g || {}), title, domain_code: f('domain'), period_type: ptype, period_start: normalizeStart(ptype, raw), recur,
      measure: measure === 'check' ? 'check' : (g?.measure === 'auto' ? 'auto' : 'manual'),
      baseline_value: base, target_value: target, unit: measure === 'check' ? null : (f('unit').trim() || null), direction, checklist,
      start_date: sdate, end_date: edate, note: f('note').trim() || null,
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
const catLabel = (c) => WISH_CAT_LABEL[c?.name] || c?.name || 'カテゴリーなし';
function orderedCats(L) {
  const used = new Set(L.wishes.map((w) => w.category_id));
  return L.wishCats.filter((c) => c.id.startsWith('wishcat-jp-') || used.has(c.id)).sort((a, b) => (b.id.startsWith('wishcat-jp-') - a.id.startsWith('wishcat-jp-')) || (a.sort || 0) - (b.sort || 0));
}
const specLine = (o, title = '') => (o ? [o.brand, o.model, o.material, o.dial ? `${o.dial}文字盤` : '', o.reference ? `Ref. ${o.reference}` : ''].filter((x) => x && !String(title).replace(/\s/g, '').includes(String(x).replace(/\s/g, ''))).join('・') : '');
function pickPhoto(w) {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*';
  inp.onchange = async () => {
    const f = inp.files && inp.files[0]; if (!f) return;
    try { await saveWishImage(w, f); toast('写真を設定しました'); refresh(); } catch (e) { toast(e.message || '写真を保存できませんでした', 'err'); }
  };
  inp.click();
}
// 一番の目標（写真つきの大きなカード）
function featuredCard(w, L, mini = false) {
  const p = wishProgress(w);
  const when = [w.due_date ? `実行時期 ${jpDateFull(w.due_date)}` : '', w.target_age ? `${w.target_age}歳までに` : ''].filter(Boolean).join('・');
  const card = h(`<div class="card ${mini ? '' : 'full'}">
    <div class="ld-hero ${mini ? 'mini' : ''}">
      <button type="button" class="ph" aria-label="${w.imgSrc ? '写真を変更' : '写真を設定'}">${w.imgSrc ? `<img src="${w.imgSrc}" alt="${esc(w.title)}">` : '写真を<br>設定'}</button>
      <div style="min-width:0"><div class="k">一番の目標</div><div class="tt">${esc(w.title)}</div>
        ${specLine(w.specObj, w.title) && !mini ? `<div class="sp">${esc(specLine(w.specObj, w.title))}</div>` : ''}
        <div class="am">${Number(w.target_amount) > 0 ? esc(man(w.target_amount)) : '予算 未設定'}</div>
        ${when ? `<div class="sp">${esc(when)}</div>` : ''}
        ${w.status === 'achieved' ? '<div class="sp">達成</div>' : p.pct != null ? `<div class="ld-prog"><span>積み立て ${esc(yen(w.funded))}</span><b>${p.pct}%</b></div>${bar(p.pct)}` : ''}
        ${mini ? '' : `<div class="ld-acts">${w.status !== 'achieved' ? '<button class="btn btn-sm btn-primary" data-a="alloc">積み立て</button>' : ''}<button class="btn btn-sm" data-a="photo">${w.imgSrc ? '写真を変更' : '写真を設定'}</button><button class="btn btn-sm" data-a="more">詳しく</button></div>`}
      </div></div>
    ${mini ? '' : '<p class="ld-note">写真はこのiPhoneの中だけに保存されます（公開されません）。バックアップの書き出しにも含まれます。</p>'}</div>`);
  card.querySelector('.ph').onclick = () => pickPhoto(w);
  card.querySelector('[data-a=alloc]')?.addEventListener('click', () => allocModal(w));
  card.querySelector('[data-a=photo]')?.addEventListener('click', () => pickPhoto(w));
  card.querySelector('[data-a=more]')?.addEventListener('click', () => wishDetail(w, L));
  if (mini) { const a = h('<a class="btn btn-sm" href="#life?tab=big" style="margin-top:10px">BIG GOALSを開く</a>'); card.appendChild(a); }
  return card;
}

function renderBig(c, L) {
  const t = wishTotals(L.wishes);
  const g = h('<div class="grid g2"></div>');
  const head = h(`<div class="card full"><h2><span>BIG GOALS<span class="small muted" style="font-weight:400">　人生で実現したいこと</span></span><button class="btn btn-sm btn-primary">＋追加</button></h2>
    <div class="ld-sum">
      <div><div class="l">目標予算の合計（一回の目標）</div><div class="v">${esc(man(t.target))}</div><div class="s">${t.yearly ? `ほかに毎年 ${esc(man(t.yearly))}` : ''}</div></div>
      <div><div class="l">積み立て済み</div><div class="v">${esc(yen(t.funded))}</div><div class="s">${t.rate != null ? `達成率 ${t.rate}%` : '予算が未設定'}</div></div>
      <div><div class="l">状態</div><div class="v">${t.done}<small class="muted" style="font-size:13px"> / ${t.count}件 完了</small></div><div class="s">進行中 ${t.doing}・未着手 ${t.todo}</div></div>
      <div><div class="l">予算が未設定</div><div class="v">${t.unset}<small class="muted" style="font-size:13px">件</small></div><div class="s">${t.included ? `他の目標に含めた${t.included}件は合計に入れていません` : '合計には入っていません'}</div></div>
    </div>${t.rate != null ? bar(Math.min(100, t.rate)) : ''}
    <p class="ld-note">目標予算は「余裕を持って満足できる経験をするための予算」です。実際の相場や購入価格（見込み・実際の金額）は各目標で別に記録できます。達成率は、一回の目標の予算合計に対する積み立て額です（毎年の予算・他の目標に含めたもの・やめたものは除く）。</p></div>`);
  head.querySelector('h2 button').onclick = () => editWish(null, L);
  const top = L.wishes.find((w) => w.featured && w.status !== 'dropped');
  if (top) g.appendChild(featuredCard(top, L));
  g.appendChild(head);
  if (!L.wishes.length) g.appendChild(h('<div class="card full"><div class="empty">BIG GOALSはまだありません。「＋追加」から登録できます。</div></div>'));
  const cats = orderedCats(L);
  const known = new Set(cats.map((x) => x.id));
  const groups = [...cats.map((cat) => [cat, L.wishes.filter((w) => w.category_id === cat.id)]), [null, L.wishes.filter((w) => !known.has(w.category_id))]].filter(([, ws]) => ws.length);
  for (const [cat, ws] of groups) {
    const ct = wishTotals(ws);
    const card = h(`<div class="card"><div class="ld-cat-head"><h2 style="margin:0"><span>${esc(catLabel(cat))}</span></h2><span class="small muted">${ct.count}件・${esc(man(ct.target))}${ct.yearly ? `＋毎年${esc(man(ct.yearly))}` : ''}</span></div>
      <div class="ld-prog"><span>積み立て ${esc(yen(ct.funded))}・完了 ${ct.done} / ${ct.count}</span><b>${ct.rate != null ? `${ct.rate}%` : ''}</b></div>${ct.rate != null ? bar(Math.min(100, ct.rate)) : ''}
      <div class="ld-ws" style="margin-top:8px"></div></div>`);
    const box = card.querySelector('.ld-ws');
    const open = ws.filter((w) => !['achieved', 'dropped'].includes(w.status)), closed = ws.filter((w) => ['achieved', 'dropped'].includes(w.status));
    open.forEach((w) => box.appendChild(wishRow(w, L)));
    if (closed.length) { const d = h(`<details class="ld-done"><summary>完了・やめたもの（${closed.length}件）</summary></details>`); closed.forEach((w) => d.appendChild(wishRow(w, L))); box.appendChild(d); }
    g.appendChild(card);
  }
  c.appendChild(g);
}
function wishRow(w, L) {
  const p = wishProgress(w);
  const st = stateOfWish(w);
  const parent = w.included_in ? L.wishes.find((x) => x.id === w.included_in) : null;
  const when = [w.due_date ? `実行時期 ${jpDateFull(w.due_date)}` : '', w.target_age ? `${w.target_age}歳まで` : '', w.ongoing ? '継続' : ''].filter(Boolean).join('・');
  const amount = Number(w.target_amount) > 0 ? `${w.amount_period === 'year' ? '年' : ''}${man(w.target_amount)}` : null;
  const el = h(`<button type="button" class="ld-w"><div class="row1"><span style="display:flex;gap:10px;align-items:center;min-width:0">${w.imgSrc ? `<img class="thumb" src="${w.imgSrc}" alt="">` : ''}<span class="tt">${w.featured ? '★ ' : ''}${esc(w.title)}</span></span><span class="am ${amount ? '' : 'unset'}">${esc(amount || '予算 未設定')}</span></div>
    <div class="ld-meta" style="margin-top:4px">${stBadge(st)}${w.commitment === 'must' ? '<span class="badge badge-pred">必達</span>' : ''}${w.priority ? `<span>優先度 ${w.priority}</span>` : ''}${when ? `<span>${esc(when)}</span>` : ''}
      ${w.estimated_cost != null ? `<span>見込み ${esc(man(w.estimated_cost))}</span>` : ''}${w.status === 'achieved' && w.actual_amount != null ? `<span>実際 ${esc(man(w.actual_amount))}</span>` : ''}
      ${parent ? `<span>「${esc(parent.title)}」の予算に含む</span>` : ''}</div>
    ${w.funded > 0 && p.pct != null && w.status !== 'achieved' ? `<div class="ld-prog" style="margin-top:4px"><span>積み立て ${esc(yen(w.funded))}</span><b>${p.pct}%</b></div>${bar(p.pct)}` : ''}</button>`);
  el.onclick = () => wishDetail(w, L);
  return el;
}
async function wishDetail(w, L) {
  const p = wishProgress(w);
  const sp = w.specObj ? SPEC_FIELDS.filter(([k]) => w.specObj[k]).map(([k, l]) => `<div class="kv"><span>${l}</span><span>${esc(w.specObj[k])}</span></div>`).join('') : '';
  const body = h(`<div>
    ${w.imgSrc ? `<img src="${w.imgSrc}" alt="" style="width:100%;max-height:50vh;object-fit:contain;border-radius:12px;display:block;margin-bottom:10px;background:var(--bg-deep)">` : ''}
    ${w.featured ? '<p class="ld-note" style="margin:0 0 6px;color:var(--neon)">★ 一番の目標</p>' : ''}
    <div class="kv"><span>目標予算</span><span>${Number(w.target_amount) > 0 ? `${w.amount_period === 'year' ? '毎年 ' : ''}${esc(man(w.target_amount))}` : '未設定'}</span></div>
    <div class="kv"><span>実際に必要な費用の見込み</span><span>${w.estimated_cost != null ? esc(man(w.estimated_cost)) : '未設定'}</span></div>
    <div class="kv"><span>積み立て済み</span><span>${esc(yen(w.funded))}${p.pct != null && w.status !== 'achieved' ? `（${p.pct}%）` : ''}</span></div>
    <div class="kv"><span>実行時期</span><span>${w.due_date ? esc(jpDateFull(w.due_date)) : w.target_age ? `${w.target_age}歳まで` : w.ongoing ? '継続' : '未設定'}</span></div>
    <div class="kv"><span>優先度</span><span>${w.priority || '未設定'}</span></div>
    <div class="kv"><span>状態</span><span>${esc(STATE_LABEL[stateOfWish(w)])}</span></div>
    ${w.status === 'achieved' ? `<div class="kv"><span>達成した日</span><span>${esc(jpDateFull(w.achieved_on))}</span></div><div class="kv"><span>実際の金額</span><span>${w.actual_amount != null ? esc(yen(w.actual_amount)) : '未記録'}</span></div>` : ''}
    ${sp}
    ${w.memo ? `<div class="ld-note-box">${esc(w.memo)}</div>` : ''}
    <p class="ld-note">積み立ては、このBIG GOALのために取っておく金額の記録です（口座のお金は動きません）。</p></div>`);
  const actions = [{ label: '閉じる', value: false }, { label: '編集', value: 'edit' }, { label: w.imgSrc ? '写真を変更' : '写真', value: 'photo' }];
  if (w.status !== 'achieved') actions.push({ label: '積み立て', value: 'alloc' }, { label: '達成', cls: 'btn-primary', value: 'done' });
  const r = await modal({ title: w.title, body, actions });
  if (r === 'edit') editWish(w, L);
  else if (r === 'done') editWish(w, L, true);
  else if (r === 'alloc') allocModal(w);
  else if (r === 'photo') pickPhoto(w);
}
async function allocModal(w) {
  const body = h(`<div><p class="muted small" style="margin-top:0">${esc(w.title)}：積み立て済み ${esc(yen(w.funded))}${Number(w.target_amount) > 0 ? ` / 目標予算 ${esc(man(w.target_amount))}` : ''}</p>
    <div class="row"><div class="field"><label>種類</label><select name="kind"><option value="deposit">積み立て</option><option value="withdraw">取り崩し</option></select></div><div class="field"><label>日付</label><input type="date" name="date" value="${today()}" max="${today()}"></div></div>
    <div class="field"><label>金額（円）</label><input name="amount" inputmode="numeric" placeholder="例：30000"></div>
    <div class="field"><label>メモ（任意）</label><input name="note" maxlength="100"></div></div>`);
  await modal({ title: '積み立てを記録', body, actions: [{ label: 'キャンセル', value: false }, { label: '記録', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`).value;
    const amount = nOrNull(f('amount'));
    if (amount == null || Number.isNaN(amount) || amount <= 0) { toast('金額を正しく入力してください', 'err'); return false; }
    if (f('kind') === 'withdraw' && amount > w.funded) { toast('積み立て済みの金額より多くは取り崩せません', 'err'); return false; }
    await saveAllocation(w, { date: f('date') || today(), kind: f('kind'), amount, note: f('note').trim() });
    toast('記録しました'); refresh();
  } }] });
}
async function editWish(w, L, markDone = false) {
  let cats = orderedCats(L);
  if (!cats.length) cats = await ensureWishCats([]);
  const cat0 = w?.category_id || cats[0].id;
  const status = markDone ? 'achieved' : (w?.status || 'planned');
  const others = L.wishes.filter((x) => x.id !== w?.id && x.status !== 'dropped' && !x.included_in);
  const body = h(`<div>
    <div class="field"><label>やりたいこと・手に入れたいもの（100文字まで）</label><input name="title" maxlength="100" value="${esc(w?.title || '')}"></div>
    <div class="field"><label>カテゴリー</label><select name="cat">${cats.map((x) => `<option value="${esc(x.id)}" ${x.id === cat0 ? 'selected' : ''}>${esc(catLabel(x))}</option>`).join('')}</select></div>
    <div class="row"><div class="field"><label>目標予算（万円・任意）</label><input name="amount" inputmode="decimal" value="${esc(manOut(w?.target_amount))}"></div>
      <div class="field"><label>予算の単位</label><select name="per"><option value="">一回</option><option value="year" ${w?.amount_period === 'year' ? 'selected' : ''}>毎年</option></select></div></div>
    <div class="field"><label>実際に必要な費用の見込み（万円・任意。相場や見積もり）</label><input name="est" inputmode="decimal" value="${esc(manOut(w?.estimated_cost))}"></div>
    <div class="row"><div class="field"><label>実行時期（任意）</label><input type="date" name="due" value="${esc(w?.due_date || '')}"></div><div class="field"><label>何歳までに（任意）</label><input name="age" inputmode="numeric" value="${w?.target_age ?? ''}"></div></div>
    <div class="field"><label>優先度</label><select name="prio"><option value="">未設定</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${n === w?.priority ? 'selected' : ''}>${n}${n === 1 ? '（最優先）' : ''}</option>`).join('')}</select></div>
    <label class="ld-cond"><input type="checkbox" name="featured" ${w?.featured ? 'checked' : ''}><span>一番の目標にする（写真つきで一番上に表示。1つだけ）</span></label>
    <label class="ld-cond"><input type="checkbox" name="ongoing" ${w?.ongoing ? 'checked' : ''}><span>継続して続ける目標（期限なし）</span></label>
    <label class="ld-cond"><input type="checkbox" name="must" ${w?.commitment === 'must' ? 'checked' : ''}><span>必達（必ず期限までに達成する。実行時期が必要）</span></label>
    <div class="field"><label>同じ目的の目標の予算に含める（合計で二重に数えない）</label><select name="inc"><option value="">含めない</option>${others.map((x) => `<option value="${esc(x.id)}" ${x.id === w?.included_in ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></div>
    <div class="field"><label>関係する長期目標（任意）</label><select name="ms"><option value="">なし</option>${L.long.filter((m) => m.status !== 'dropped' || m.id === w?.milestone_id).map((m) => `<option value="${esc(m.id)}" ${m.id === w?.milestone_id ? 'selected' : ''}>${esc(m.title)}</option>`).join('')}</select></div>
    <div class="field"><label>状態</label>${statusSel(W_STATUS, status)}</div>
    <div class="row" data-done><div class="field"><label>達成した日</label><input type="date" name="adate" value="${esc(w?.achieved_on || today())}" max="${today()}"></div><div class="field"><label>実際の金額（円・任意）</label><input name="actual" inputmode="numeric" value="${w?.actual_amount ?? ''}"></div></div>
    <div class="field"><label>メモ（理由・詳細など、任意）</label><textarea name="memo" rows="3">${esc(w?.memo || '')}</textarea></div>
    <details class="ld-done"${w?.specObj ? ' open' : ''}><summary>欲しいものの詳細（ブランド・モデルなど、任意）</summary>${SPEC_FIELDS.map(([k, l]) => `<div class="field"><label>${l}</label><input name="sp_${k}" maxlength="80" value="${esc(w?.specObj?.[k] || '')}"></div>`).join('')}</details></div>`);
  const sync = () => { body.querySelector('[data-done]').hidden = body.querySelector('[name=status]').value !== 'achieved'; };
  body.querySelector('[name=status]').addEventListener('change', sync); sync();
  const actions = [{ label: 'キャンセル', value: false }];
  if (w) actions.push({ label: '削除', cls: 'btn-ghost', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', onClick: async () => {
    const f = (n) => body.querySelector(`[name=${n}]`)?.value;
    const title = f('title').trim();
    if (!title) { toast('内容を入力してください', 'err'); return false; }
    const amount = manIn(f('amount')), est = manIn(f('est')), age = nOrNull(f('age')), actual = nOrNull(f('actual'));
    if ([amount, est, age, actual].some(Number.isNaN) || (amount != null && amount <= 0) || (est != null && est < 0) || (age != null && (age < 0 || age > 120)) || (actual != null && actual < 0)) { toast('金額・年齢を正しく入力してください', 'err'); return false; }
    const must = body.querySelector('[name=must]').checked, due = f('due') || null;
    if (must && !due) { toast('必達にするときは実行時期を入れてください', 'err'); return false; }
    const st = f('status');
    if (st === 'achieved' && !f('adate')) { toast('達成した日を入力してください', 'err'); return false; }
    if (body.querySelector('[name=featured]').checked) for (const o of L.wishes) if (o.featured && o.id !== w?.id) await saveWish({ ...o, featured: false });
    await saveWish({ ...(w || {}), title, category_id: f('cat'), target_amount: amount, amount_period: f('per') || null, estimated_cost: est,
      priority: f('prio') ? Number(f('prio')) : null, due_date: due, target_age: age == null ? null : Math.round(age), ongoing: body.querySelector('[name=ongoing]').checked,
      included_in: f('inc') || null, milestone_id: f('ms') || null, featured: body.querySelector('[name=featured]').checked,
      spec: (() => { const o = Object.fromEntries(SPEC_FIELDS.map(([k]) => [k, (f(`sp_${k}`) || '').trim()]).filter(([, v]) => v)); return Object.keys(o).length ? JSON.stringify(o) : null; })(),
      commitment: must ? 'must' : 'lifetime', status: st, achieved_on: st === 'achieved' ? f('adate') : null, actual_amount: st === 'achieved' && actual != null ? Math.round(actual) : null, memo: f('memo').trim() || null });
    toast('保存しました'); refresh();
  } });
  const r = await modal({ title: markDone ? '達成を記録' : w ? 'BIG GOALを編集' : 'BIG GOALを追加', body, draftKey: w ? null : 'life-wish-new', actions });
  if (r === 'del') {
    if (await confirmDialog('BIG GOALを削除', `「${w.title}」を一覧から外します（記録は端末に残ります）。`)) { await saveWish({ ...w, archived_at: new Date().toISOString() }); toast('削除しました'); refresh(); }
  }
}

// ---------------- 将来の計画（目標を年ごとに並べる） ----------------
function renderPlan(c, L) {
  const items = [
    ...L.long.filter((m) => m.status !== 'dropped').map((m) => ({ d: m.target_date, t: m.title, k: '長期目標', done: m.status === 'achieved', code: m.domain_code })),
    ...L.goals.filter((g) => g.period_type === 'year' && g.status !== 'dropped').map((g) => ({ d: periodEnd(g), t: g.title, k: '中期目標', done: g.status === 'achieved', code: g.domain_code })),
    ...L.wishes.filter((w) => w.status !== 'dropped' && (w.due_date || w.achieved_on)).map((w) => ({ d: w.status === 'achieved' && w.achieved_on ? w.achieved_on : w.due_date, t: w.title, k: 'BIG GOALS', done: w.status === 'achieved', code: w.domain_code })),
  ].filter((x) => x.d).sort((a, b) => a.d.localeCompare(b.d));
  const noDate = [
    ...L.long.filter((m) => m.status === 'active' && !m.target_date).map((m) => ({ t: m.title, s: `長期目標${m.horizon_note ? `・目安 ${m.horizon_note}` : ''}` })),
    ...L.wishes.filter((w) => !['dropped', 'achieved'].includes(w.status) && !w.due_date).map((w) => ({ t: w.title, s: `BIG GOALS${w.target_age ? `・${w.target_age}歳まで` : ''}${w.ongoing ? '・継続' : ''}` })),
  ];
  const g = h('<div class="grid g2"></div>');
  const byYear = items.reduce((m, x) => ((m[x.d.slice(0, 4)] = m[x.d.slice(0, 4)] || []).push(x), m), {});
  const years = Object.keys(byYear).sort();
  const tl = h(`<div class="card full ld-tl"><h2><span>年ごとの計画</span></h2>${years.length ? '' : '<div class="empty">期限つきの長期目標・中期目標・BIG GOALS（実行時期）を登録すると、ここに年ごとに並びます。</div>'}</div>`);
  for (const y of years) {
    tl.appendChild(h(`<div style="margin-top:10px"><div class="ld-year">${y}年</div><div class="list">${byYear[y].map((x) => `<div class="li"><div class="grow"><div class="t">${x.done ? '✓ ' : ''}${esc(x.t)}</div><div class="s">${esc(x.k)}・${esc(jpDateFull(x.d))}${x.done ? '・達成' : ''}</div></div>${dBadge(x.code)}</div>`).join('')}</div></div>`));
  }
  if (noDate.length) tl.appendChild(h(`<details class="ld-done" style="margin-top:10px"><summary>期限・実行時期が未設定（${noDate.length}件）</summary><div class="list">${noDate.map((x) => `<div class="li"><div class="grow"><div class="t">${esc(x.t)}</div><div class="s">${esc(x.s)}</div></div></div>`).join('')}</div></details>`));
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
