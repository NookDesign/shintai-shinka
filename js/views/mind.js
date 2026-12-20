// 人生再構築 — 思考・自己成長（日報・振り返り、学び・読書、面談の気づき、自己分析、課題と改善点、習慣の振り返り）
// 保存先：REBUILD と同じ表名・列の形で rebuild ストア（js/rebuild.js saveRow/removeRow）。新しいストアは作らない。
//   reviews / review_domains / learning_logs … REBUILD の表そのまま
//   self_analysis / growth_issues … この画面で新しく作る表（同じ形式で保存）
//   meeting_notes … 事業管理の面談記録（ここでは読み取り表示のみ）
//   habits / habit_logs … 時間管理で記録（ここでは読み取り表示のみ。二重入力しない）
import { rows, saveRow, removeRow } from '../rebuild.js';
import { h, esc, today, jpDate, jpDateFull, addDays, weekStart, parseDate, fmtDate, modal, toast, confirmDialog } from '../util.js';
import { barChart, lineChart } from '../charts.js';

const TABS = [['summary', '概要'], ['review', '振り返り'], ['learn', '学び・読書'], ['books', '本棚'], ['audible', 'Audible'], ['meeting', '面談の気づき'], ['self', '自己分析'], ['issue', '課題と改善'], ['habit', '習慣']];

// REBUILD の初期の分野（domains 表を取り込んでいればそちらを使う）
const DEFAULT_DOMAINS = [
  { code: 'BODY', name: '身体', color: '#78BDE8', sort: 1 }, { code: 'BUSINESS', name: '事業', color: '#62A8DC', sort: 2 },
  { code: 'LIFE', name: '人生', color: '#ffffff', sort: 3 }, { code: 'MIND', name: '精神', color: '#A6B3C5', sort: 4 },
  { code: 'MONEY', name: 'お金', color: '#4B8FC4', sort: 5 }, { code: 'TIME', name: '時間', color: '#5F7590', sort: 6 },
];
// 表示色はアプリの配色（ネオングラス）に統一。取り込んだ分野の色データは変更しない
const domColor = (d) => (DEFAULT_DOMAINS.find((x) => x.code === d.code) || { color: '#A6B3C5' }).color;
const KIND = { book: '本', video: '動画', article: '記事', seminar: 'セミナー', other: 'その他' };
const PERIOD = { day: '日', week: '週', month: '月' };
const REVIEW_FIELDS = [['did', 'やったこと・業務'], ['results', '振り返り・成果'], ['issues', '課題・反省'], ['improvements', '改善点'], ['next_goals', '次の目標']];
const SELF_THEMES = [['strength', '強み'], ['weakness', '弱み・苦手'], ['value', '価値観・大切にしたいこと'], ['motivation', 'やる気が出ること'], ['pattern', '思考・行動のくせ'], ['other', 'その他']];
const ISSUE_STATUS = { open: '未着手', doing: '改善中', done: '解決' };

export function ensureStyle() {
  if (document.getElementById('mind-style')) return;
  const s = document.createElement('style');
  s.id = 'mind-style';
  s.textContent = `
  .mind-txt { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.6; }
  .mind-sec { margin-top: 8px; } .mind-sec b { display: block; font-size: 12px; color: var(--muted); font-weight: 600; margin-bottom: 2px; }
  .mind-item { padding: 12px 0; border-bottom: 1px solid rgba(120,189,232,0.15); } .mind-item:last-child { border-bottom: 0; }
  .mind-item .hd { display: flex; align-items: flex-start; gap: 8px; } .mind-item .hd .grow { flex: 1; min-width: 0; }
  .mind-item .hd .t { font-weight: 700; overflow-wrap: anywhere; } .mind-item .hd .s { color: var(--muted); font-size: 13px; }
  .mind-dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 5px; vertical-align: 1px; }
  .mind-scores { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
  a.btn { text-decoration: none; }
  .mind-scores > span { font-size: 12px; border: 1px solid var(--border); border-radius: 99px; padding: 3px 9px; background: #0B1220; }
  .mind-raw summary { cursor: pointer; font-size: 13px; color: var(--muted); padding: 6px 0; }
  .mind-score-row { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; } .mind-score-row .lbl { flex: 0 0 52px; font-size: 13px; }
  .mind-score-row .seg { flex: 1; display: grid; grid-template-columns: repeat(6, 1fr); }
  .mind-score-row .seg button { padding: 7px 0; }
  .field textarea { min-height: 76px; resize: vertical; line-height: 1.5; }
  .mind-habit .wk { display: grid; grid-template-columns: repeat(7, 1fr); gap: 4px; margin-top: 8px; }
  .mind-habit .wk i { display: block; height: 26px; border-radius: 7px; background: #0B1220; border: 1px solid var(--border); font-style: normal; font-size: 11px; text-align: center; line-height: 24px; color: var(--muted); }
  .mind-habit .wk i.done { background: rgba(120,189,232,.22); border-color: rgba(120,189,232,.6); color: var(--green); }
  .mind-habit .wk i.skip { background: rgba(166,179,197,.12); }
  .mind-habit .wk i.off { opacity: .35; }
  `;
  document.head.appendChild(s);
}

// ── データ ──
async function domains() {
  const d = (await rows('domains')).filter((x) => !x.archived_at);
  return (d.length ? d : DEFAULT_DOMAINS).slice().sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0));
}
const byDateDesc = (k) => (a, b) => String(b[k] || '').localeCompare(String(a[k] || '')) || String(b.created_at || '').localeCompare(String(a.created_at || ''));
export async function loadAll() {
  const [doms, reviews, rds, learns, meets, selfs, issues, habits, hlogs] = await Promise.all([
    domains(), rows('reviews'), rows('review_domains'), rows('learning_logs'), rows('meeting_notes'), rows('self_analysis'), rows('growth_issues'), rows('habits'), rows('habit_logs'),
  ]);
  const scores = {};
  for (const r of rds) (scores[r.review_id] = scores[r.review_id] || []).push(r);
  return {
    doms, scores,
    reviews: reviews.sort(byDateDesc('period_start')),
    learns: learns.sort(byDateDesc('date')),
    meets: meets.sort(byDateDesc('date')),
    selfs: selfs.sort(byDateDesc('date')),
    issues: issues.sort(byDateDesc('found_on')),
    habits: habits.filter((x) => !x.archived_at).sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0)),
    hlogs,
  };
}
const domName = (doms, code) => (doms.find((d) => d.code === code) || {}).name || code || '';
const domDot = (doms, code) => { const d = doms.find((x) => x.code === code); return d ? `<span class="mind-dot" style="background:${domColor(d)}"></span>${esc(d.name)}` : ''; };
const periodLabel = (r) => r.period_type === 'week' ? `${jpDate(r.period_start)}〜の週` : r.period_type === 'month' ? `${parseDate(r.period_start).getFullYear()}年${parseDate(r.period_start).getMonth() + 1}月` : jpDate(r.period_start);
const sourceLabel = (s) => (s === 'report' ? '日報から' : s === 'import' || s === 'json' ? '取り込み' : s === 'audible' ? 'Audible（推定を含む）' : s === 'read' ? '本棚で読書' : s === 'tts' ? '本棚で読み上げ' : s === 'audio' ? '本棚の音声' : '');
const minutesLabel = (m) => (m >= 60 ? `${Math.floor(m / 60)}時間${m % 60 ? (m % 60) + '分' : ''}` : `${m}分`);
const txt = (s) => `<div class="mind-txt">${esc(s)}</div>`;

// ── 画面 ──
export async function renderMind(c, params = {}) {
  ensureStyle();
  const tab = TABS.some(([id]) => id === params.tab) ? params.tab : 'summary';
  c.appendChild(h(`<div class="page-head"><div><h1>思考・自己成長</h1><p>振り返り・学び・自己分析を記録して、考える力を育てる</p></div></div>`));
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#mind?tab=${b.dataset.t}`; }; });
  c.appendChild(seg);
  const body = h('<div></div>');
  c.appendChild(body);
  await drawTab(body, tab, params);
}
async function drawTab(body, tab, params = {}) {
  body.innerHTML = '';
  const re = () => drawTab(body, tab, params);
  if (tab === 'audible') return (await import('./audible.js')).renderAudibleTab(body, re);
  if (tab === 'books') return (await import('./books.js')).renderBooks(body, params);
  const d = await loadAll();
  ({ summary: summaryTab, review: reviewTab, learn: learnTab, meeting: meetingTab, self: selfTab, issue: issueTab, habit: habitTab })[tab](body, d, re, params);
}

// 概要
function summaryTab(c, d, re) {
  const t = today(), month = t.slice(0, 7);
  const mLearn = d.learns.filter((x) => (x.date || '').startsWith(month));
  const mMin = mLearn.reduce((a, x) => a + (Number(x.minutes) || 0), 0);
  const mRev = d.reviews.filter((x) => x.period_type === 'day' && (x.period_start || '').startsWith(month));
  // 連続日数（今日か昨日から遡って日の振り返りがある日数）
  const daySet = new Set(d.reviews.filter((x) => x.period_type === 'day').map((x) => x.period_start));
  let streak = 0; let cur = daySet.has(t) ? t : addDays(t, -1);
  while (daySet.has(cur)) { streak++; cur = addDays(cur, -1); }
  const openIssues = d.issues.filter((x) => x.status !== 'done');
  const hw = habitWeek(d, weekStart(t), t);
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary" data-a="r">＋ 振り返りを書く</button><button class="btn" data-a="l">＋ 学びを記録</button><button class="btn" data-a="i">＋ 課題を追加</button></div>`);
  head.querySelector('[data-a=r]').onclick = async () => { if (await reviewForm(d)) re(); };
  head.querySelector('[data-a=l]').onclick = async () => { if (await learnForm(d)) re(); };
  head.querySelector('[data-a=i]').onclick = async () => { if (await issueForm(d)) re(); };
  c.appendChild(head);
  const g = h('<div class="grid g4"></div>');
  [
    ['今月の学び', `${mLearn.length}<small>件</small>`, mMin ? `合計 ${minutesLabel(mMin)}` : (mLearn.length ? '時間は未記録' : 'まだ記録なし')],
    ['今月の日の振り返り', `${mRev.length}<small>日</small>`, streak ? `${streak}日連続で記録中` : '今日・昨日の記録なし'],
    ['未解決の課題', `${openIssues.length}<small>件</small>`, `改善中 ${openIssues.filter((x) => x.status === 'doing').length}件`],
    ['今週の習慣', hw.sched ? `${Math.round((hw.done / hw.sched) * 100)}<small>%</small>` : '—', hw.sched ? `${hw.done}/${hw.sched}回 達成` : (d.habits.length ? '今週の記録なし' : '習慣は未登録')],
  ].forEach(([l, v, s]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:26px">${v}</div><div class="sub">${esc(s)}</div></div>`)));
  c.appendChild(g);

  const g2 = h('<div class="grid g2 section-gap"></div>');
  // 学びの時間（月別・直近6か月）
  const lc = h('<div class="card"><h2><span>学びの時間（月別）</span><span class="badge badge-real">実績</span></h2><div class="bc"></div><p class="small muted" style="margin:6px 0 0">時間を入れた学びだけを合計します。記録のない月は空欄です。</p></div>');
  g2.appendChild(lc);
  // 振り返りの自己評価（平均）の推移
  const sc = h('<div class="card"><h2><span>自己評価の推移（5段階・分野の平均）</span><span class="badge badge-real">実績</span></h2><div class="lc"></div></div>');
  g2.appendChild(sc);
  c.appendChild(g2);
  const months = []; { const base = parseDate(t); for (let i = 5; i >= 0; i--) { const m = new Date(base.getFullYear(), base.getMonth() - i, 1); months.push(fmtDate(m).slice(0, 7)); } }
  barChart(lc.querySelector('.bc'), {
    unit: '分', emptyText: '学びの時間を記録するとグラフが表示されます',
    bars: months.map((m) => { const xs = d.learns.filter((x) => (x.date || '').startsWith(m) && Number(x.minutes) > 0); return { label: `${Number(m.slice(5))}月`, full: `${m.slice(0, 4)}年${Number(m.slice(5))}月`, value: xs.length ? xs.reduce((a, x) => a + Number(x.minutes), 0) : null, note: xs.length ? `${xs.length}件` : '', highlight: m === month }; }),
  });
  const pts = d.reviews.filter((r) => r.period_type === 'day' && (d.scores[r.id] || []).some((s) => s.self_score)).map((r) => {
    const ss = d.scores[r.id].filter((s) => s.self_score).map((s) => Number(s.self_score));
    return { date: r.period_start, value: ss.reduce((a, x) => a + x, 0) / ss.length };
  }).sort((a, b) => a.date.localeCompare(b.date)).slice(-60);
  lineChart(sc.querySelector('.lc'), { points: pts, unit: '', digits: 1, height: 200, emptyText: '日の振り返りで自己評価をつけるとグラフが表示されます' });

  const g3 = h('<div class="grid g2 section-gap"></div>');
  const last = d.reviews.find((r) => r.period_type === 'day');
  const lr = h(`<div class="card"><h2><span>最新の振り返り</span>${last ? `<span class="small muted">${esc(periodLabel(last))}</span>` : ''}</h2></div>`);
  if (last) {
    REVIEW_FIELDS.filter(([k]) => last[k]).slice(0, 3).forEach(([k, l]) => lr.appendChild(h(`<div class="mind-sec"><b>${l}</b>${txt(last[k])}</div>`)));
    if (!REVIEW_FIELDS.some(([k]) => last[k]) && last.raw_text) lr.appendChild(h(`<div class="mind-sec"><b>日報</b>${txt(last.raw_text.slice(0, 300))}</div>`));
  } else lr.appendChild(h('<div class="empty">まだ振り返りがありません</div>'));
  lr.appendChild(h('<div class="row" style="margin-top:10px"><a class="btn btn-sm" href="#mind?tab=review">振り返りの一覧</a></div>'));
  g3.appendChild(lr);
  const ll = h('<div class="card"><h2><span>最近の学び</span></h2><div class="list"></div><div class="row" style="margin-top:10px"><a class="btn btn-sm" href="#mind?tab=learn">学びの一覧</a></div></div>');
  const list = ll.querySelector('.list');
  if (!d.learns.length) list.appendChild(h('<div class="empty">まだ学びの記録がありません</div>'));
  d.learns.slice(0, 5).forEach((x) => list.appendChild(h(`<div class="li"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${jpDate(x.date)}・${esc(KIND[x.kind] || x.kind)}${x.minutes ? '・' + minutesLabel(x.minutes) : ''}</div></div></div>`)));
  g3.appendChild(ll);
  c.appendChild(g3);
  { const slot = h('<div class="section-gap"></div>'); c.appendChild(slot);
    import('./calSync.js').then(async (m) => { const card = await m.calRefCard({ cats: ['learn'], kind: 'month', title: '今月のカレンダー記録（読書・学習）', overlapDates: new Set(d.learns.map((x) => x.date)) }); if (card) slot.appendChild(card); else slot.remove(); }).catch(() => slot.remove()); }
  if (openIssues.length) {
    const ic = h('<div class="card section-gap"><h2><span>取り組み中の課題</span><a class="small" href="#mind?tab=issue">すべて見る</a></h2><div class="list"></div></div>');
    openIssues.slice(0, 4).forEach((x) => ic.querySelector('.list').appendChild(h(`<div class="li"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${x.improvement ? '改善策：' + esc(x.improvement) : '改善策は未記入'}</div></div><span class="badge ${x.status === 'doing' ? 'badge-init' : 'badge-todo'}">${ISSUE_STATUS[x.status] || ''}</span></div>`)));
    c.appendChild(ic);
  }
}

// 振り返り（日報・週・月）
function reviewTab(c, d, re, params) {
  const p = params.p && PERIOD[params.p] ? params.p : 'all';
  const head = h(`<div class="row" style="margin-bottom:14px;align-items:center"><button class="btn btn-primary">＋ 振り返りを書く</button>
    <div class="seg">${[['all', 'すべて'], ['day', '日'], ['week', '週'], ['month', '月']].map(([k, l]) => `<button data-p="${k}" class="${k === p ? 'active' : ''}">${l}</button>`).join('')}</div></div>`);
  head.querySelector('.btn-primary').onclick = async () => { if (await reviewForm(d, null, p === 'all' ? 'day' : p)) re(); };
  head.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { location.hash = `#mind?tab=review${b.dataset.p === 'all' ? '' : '&p=' + b.dataset.p}`; }; });
  c.appendChild(head);
  const list = d.reviews.filter((r) => p === 'all' || r.period_type === p);
  const card = h(`<div class="card"><h2><span>振り返りの記録</span><span class="small muted">${list.length}件</span></h2><div class="items"></div></div>`);
  const items = card.querySelector('.items');
  if (!list.length) items.appendChild(h('<div class="empty">まだ振り返りがありません。1日の終わりに、やったこと・成果・課題・改善点・次の目標を書きましょう。</div>'));
  list.slice(0, 120).forEach((r) => {
    const sc = (d.scores[r.id] || []).filter((s) => s.self_score);
    const el = h(`<div class="mind-item"><div class="hd"><div class="grow"><div class="t">${esc(periodLabel(r))} <span class="badge badge-todo">${PERIOD[r.period_type] || ''}</span></div>
      <div class="s">${esc(sourceLabel(r.source))}</div></div><button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="d" aria-label="削除">🗑</button></div>
      ${REVIEW_FIELDS.filter(([k]) => r[k]).map(([k, l]) => `<div class="mind-sec"><b>${l}</b>${txt(r[k])}</div>`).join('')}
      ${sc.length ? `<div class="mind-scores">${sc.map((s) => `<span>${domDot(d.doms, s.domain_code)} ${s.self_score}/5</span>`).join('')}</div>` : ''}
      ${r.raw_text ? `<details class="mind-raw"><summary>日報の原文を見る</summary>${txt(r.raw_text)}</details>` : ''}</div>`);
    el.querySelector('[data-a=e]').onclick = async () => { if (await reviewForm(d, r)) re(); };
    el.querySelector('[data-a=d]').onclick = async () => {
      if (await confirmDialog('振り返りを削除', `${periodLabel(r)} の振り返りを削除します。`)) { await removeRow('reviews', r); toast('削除しました'); re(); }
    };
    items.appendChild(el);
  });
  if (list.length > 120) items.appendChild(h(`<p class="small muted">新しい120件を表示しています（全${list.length}件）</p>`));
  c.appendChild(card);
}

export function normPeriod(type, date) {
  if (type === 'week') return weekStart(date);
  if (type === 'month') return `${date.slice(0, 7)}-01`;
  return date;
}
export async function reviewForm(d, existing = null, defType = 'day') {
  const r = existing || { period_type: defType, period_start: normPeriod(defType, today()) };
  const sc = Object.fromEntries((existing ? d.scores[existing.id] || [] : []).map((s) => [s.domain_code, s]));
  const body = h(`<div>
    <div class="row"><div class="field"><label>期間</label><select name="period_type">${Object.entries(PERIOD).map(([k, l]) => `<option value="${k}" ${r.period_type === k ? 'selected' : ''}>${l}の振り返り</option>`).join('')}</select></div>
    <div class="field"><label>日付（週は月曜・月は1日に合わせます）</label><input type="date" name="period_start" value="${esc(r.period_start)}" max="${today()}"></div></div>
    ${REVIEW_FIELDS.map(([k, l]) => `<div class="field"><label>${l}</label><textarea name="${k}" rows="3">${esc(r[k] || '')}</textarea></div>`).join('')}
    <div class="field"><label>分野ごとの自己評価（1〜5、任意）</label></div>
    <div class="scores">${d.doms.map((dm) => `<div class="mind-score-row"><span class="lbl"><span class="mind-dot" style="background:${domColor(dm)}"></span>${esc(dm.name)}</span>
      <div class="seg" data-dom="${esc(dm.code)}">${['—', 1, 2, 3, 4, 5].map((v, i) => `<button type="button" data-v="${i}" class="${(sc[dm.code]?.self_score || 0) === i ? 'active' : ''}">${v}</button>`).join('')}</div>
      <input type="hidden" name="score_${esc(dm.code)}" value="${sc[dm.code]?.self_score || ''}"></div>`).join('')}</div>
    <p class="small muted">書いたことだけを保存します。空欄の項目は「未記入」のままです。</p>
    <p class="small red form-err" style="display:none"></p></div>`);
  body.querySelectorAll('.seg[data-dom]').forEach((sg) => sg.querySelectorAll('button').forEach((b) => {
    b.onclick = () => { sg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b)); const inp = sg.parentElement.querySelector('input[type=hidden]'); inp.value = b.dataset.v === '0' ? '' : b.dataset.v; inp.dispatchEvent(new Event('input', { bubbles: true })); };
  }));
  // 下書きの復元後、自己評価ボタンの表示を保存値に合わせる
  setTimeout(() => body.querySelectorAll('.seg[data-dom]').forEach((sg) => { const v = sg.parentElement.querySelector('input[type=hidden]').value || '0'; sg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.v === v)); }), 400);
  return modal({
    title: existing ? '振り返りを編集' : '振り返りを書く', body, draftKey: `mind-review:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const err = (m) => { const e = wrap.querySelector('.form-err'); e.textContent = m; e.style.display = ''; return false; };
        const type = wrap.querySelector('[name=period_type]').value;
        const date = wrap.querySelector('[name=period_start]').value;
        if (!date) return err('日付を入力してください');
        if (date > today()) return err('未来の日付の振り返りは書けません');
        const start = normPeriod(type, date);
        const vals = Object.fromEntries(REVIEW_FIELDS.map(([k]) => [k, wrap.querySelector(`[name=${k}]`).value.trim() || null]));
        const scores = d.doms.map((dm) => [dm.code, Number(wrap.querySelector(`[name="score_${dm.code}"]`).value) || null]);
        if (!Object.values(vals).some(Boolean) && !scores.some(([, v]) => v) && !existing?.raw_text) return err('どれか1つは書いてください');
        const dup = d.reviews.find((x) => x.period_type === type && x.period_start === start && x.id !== existing?.id);
        if (dup) return err(`${periodLabel(dup)}の${PERIOD[type]}の振り返りは既にあります。重複を防ぐため、一覧から編集してください。`);
        const saved = await saveRow('reviews', { ...(existing || { source: 'manual' }), period_type: type, period_start: start, ...vals });
        for (const [code, v] of scores) {
          const old = sc[code];
          if (v) await saveRow('review_domains', { ...(old || {}), review_id: saved.id, domain_code: code, self_score: v });
          else if (old) await removeRow('review_domains', old, { hard: true });
        }
        toast(existing ? '振り返りを更新しました' : '振り返りを保存しました');
      },
    }],
  });
}

// 学び・読書
function learnTab(c, d, re, params) {
  const k = params.k && KIND[params.k] ? params.k : 'all';
  const dm = params.d || 'all';
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 学びを記録</button></div>`);
  head.querySelector('button').onclick = async () => { if (await learnForm(d, null, k === 'all' ? 'book' : k)) re(); };
  c.appendChild(head);
  const usedDoms = d.doms.filter((x) => d.learns.some((l) => l.domain_code === x.code));
  const filt = h(`<div class="card" style="margin-bottom:14px"><div class="chips">${[['all', 'すべて'], ...Object.entries(KIND)].map(([v, l]) => `<button class="chip ${v === k ? 'active' : ''}" data-k="${v}">${l}</button>`).join('')}</div>
    ${usedDoms.length > 1 ? `<div class="chips" style="margin-top:8px">${[{ code: 'all', name: 'すべての分野' }, ...usedDoms].map((x) => `<button class="chip ${x.code === dm ? 'active' : ''}" data-d="${esc(x.code)}">${esc(x.name)}</button>`).join('')}</div>` : ''}</div>`);
  const go = (kk, dd) => { const q = new URLSearchParams({ tab: 'learn' }); if (kk !== 'all') q.set('k', kk); if (dd !== 'all') q.set('d', dd); location.hash = `#mind?${q}`; };
  filt.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => go(b.dataset.k, dm); });
  filt.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => go(k, b.dataset.d); });
  c.appendChild(filt);
  const list = d.learns.filter((x) => (k === 'all' || x.kind === k) && (dm === 'all' || x.domain_code === dm));
  const yr = today().slice(0, 4);
  const g = h('<div class="grid g4" style="margin-bottom:14px"></div>');
  const tot = list.reduce((a, x) => a + (Number(x.minutes) || 0), 0);
  [
    ['件数', `${list.length}<small>件</small>`, k === 'all' ? 'すべての種類' : KIND[k]],
    ['合計時間', tot ? minutesLabel(tot) : '—', '時間を入れた記録の合計'],
    [`今年読んだ本`, `${new Set(d.learns.filter((x) => x.kind === 'book' && (x.date || '').startsWith(yr)).map((x) => x.book_id || x.title)).size}<small>冊</small>`, `${yr}年`],
    ['次の行動あり', `${list.filter((x) => x.next_action).length}<small>件</small>`, '学びを行動に移す'],
  ].forEach(([l, v, s]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:24px">${v}</div><div class="sub">${esc(s)}</div></div>`)));
  c.appendChild(g);
  const card = h(`<div class="card"><h2><span>学びの記録</span><span class="small muted">${list.length}件</span></h2><div class="items"></div></div>`);
  const items = card.querySelector('.items');
  if (!list.length) items.appendChild(h('<div class="empty">まだ記録がありません。本・動画・記事・セミナーから学んだことと、次にやる行動を残しましょう。</div>'));
  list.slice(0, 200).forEach((x) => {
    const el = h(`<div class="mind-item"><div class="hd"><div class="grow"><div class="t">${esc(x.title)}</div>
      <div class="s">${jpDate(x.date)}・${esc(KIND[x.kind] || x.kind)}${x.minutes ? '・' + minutesLabel(x.minutes) : ''}${x.domain_code && x.domain_code !== 'MIND' ? '・' + esc(domName(d.doms, x.domain_code)) : ''}${sourceLabel(x.source) ? '・' + sourceLabel(x.source) : ''}</div></div>
      <button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="d" aria-label="削除">🗑</button></div>
      ${x.takeaway ? `<div class="mind-sec"><b>学んだこと</b>${txt(x.takeaway)}</div>` : ''}${x.next_action ? `<div class="mind-sec"><b>次の行動</b>${txt(x.next_action)}</div>` : ''}</div>`);
    el.querySelector('[data-a=e]').onclick = async () => { if (await learnForm(d, x)) re(); };
    el.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('学びの記録を削除', `「${x.title}」を削除します。`)) { await removeRow('learning_logs', x); toast('削除しました'); re(); } };
    items.appendChild(el);
  });
  c.appendChild(card);
}
async function learnForm(d, existing = null, defKind = 'book') {
  const x = existing || { date: today(), kind: defKind, domain_code: 'MIND' };
  const body = h(`<div>
    <div class="row"><div class="field"><label>日付</label><input type="date" name="date" value="${esc(x.date)}" max="${today()}"></div>
    <div class="field"><label>種類</label><select name="kind">${Object.entries(KIND).map(([k, l]) => `<option value="${k}" ${x.kind === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="field"><label>タイトル（本の名前・動画・記事・セミナー名）</label><input name="title" value="${esc(x.title || '')}" placeholder="例 7つの習慣"></div>
    <div class="row"><div class="field"><label>かけた時間（分・任意）</label><input type="number" name="minutes" inputmode="numeric" min="1" max="1440" value="${x.minutes ?? ''}"></div>
    <div class="field"><label>分野</label><select name="domain_code">${d.doms.map((dm) => `<option value="${esc(dm.code)}" ${x.domain_code === dm.code ? 'selected' : ''}>${esc(dm.name)}</option>`).join('')}</select></div></div>
    <div class="field"><label>学んだこと・気づき</label><textarea name="takeaway" rows="4">${esc(x.takeaway || '')}</textarea></div>
    <div class="field"><label>次の行動（自分の仕事・生活にどう活かすか）</label><textarea name="next_action" rows="2">${esc(x.next_action || '')}</textarea></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  return modal({
    title: existing ? '学びを編集' : '学びを記録', body, draftKey: `mind-learn:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const err = (m) => { const e = wrap.querySelector('.form-err'); e.textContent = m; e.style.display = ''; return false; };
        const v = (n) => wrap.querySelector(`[name=${n}]`).value.trim();
        const date = v('date'), title = v('title'), min = v('minutes');
        if (!date) return err('日付を入力してください');
        if (date > today()) return err('未来の日付は記録できません');
        if (!title) return err('タイトルを入力してください');
        const minutes = min === '' ? null : Math.round(Number(min));
        if (minutes !== null && !(minutes >= 1 && minutes <= 1440)) return err('時間は1〜1440分で入力してください');
        const secFix = existing && existing.seconds && minutes !== existing.minutes ? { seconds: minutes ? minutes * 60 : null, time_basis: 'manual' } : {}; // Audible・読書の記録は秒も合わせる
        await saveRow('learning_logs', { ...(existing || { source: 'manual' }), ...secFix, date, kind: v('kind'), title, minutes, domain_code: v('domain_code'), takeaway: v('takeaway') || null, next_action: v('next_action') || null });
        toast(existing ? '学びを更新しました' : '学びを記録しました');
      },
    }],
  });
}

// 面談の気づき（事業管理の面談記録を読み取り表示）
function meetingTab(c, d) {
  const list = d.meets;
  const card = h(`<div class="card"><h2><span>面談から得た気づき</span><span class="small muted">${list.length}件</span></h2>
    <p class="small muted" style="margin-top:0">面談の内容と気づきは「事業管理」の面談記録で入力します。ここでは気づきと次の行動を振り返り用に表示します。</p><div class="items"></div>
    <div class="row" style="margin-top:10px"><a class="btn btn-sm" href="#biz">事業管理を開く</a></div></div>`);
  const items = card.querySelector('.items');
  if (!list.length) items.appendChild(h('<div class="empty">まだ面談記録がありません</div>'));
  list.forEach((x) => items.appendChild(h(`<div class="mind-item"><div class="hd"><div class="grow"><div class="t">${esc(x.title || x.partner || '面談')}</div>
    <div class="s">${jpDate(x.date)}${x.partner ? '・' + esc(x.partner) : ''}</div></div></div>
    ${x.insights ? `<div class="mind-sec"><b>気づき</b>${txt(x.insights)}</div>` : '<div class="small muted" style="margin-top:6px">気づきは未記入</div>'}
    ${x.next_action ? `<div class="mind-sec"><b>次の行動</b>${txt(x.next_action)}</div>` : ''}</div>`)));
  c.appendChild(card);
}

// 自己分析
function selfTab(c, d, re) {
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 自己分析を書く</button></div>`);
  head.querySelector('button').onclick = async () => { if (await selfForm()) re(); };
  c.appendChild(head);
  c.appendChild(h('<p class="small muted" style="margin:-4px 0 12px">自分の強み・弱み・価値観などを言葉にして残します。考えが変わったら書き直して大丈夫（書いた日付が残ります）。</p>'));
  const g = h('<div class="grid g2"></div>');
  for (const [k, l] of SELF_THEMES) {
    const xs = d.selfs.filter((x) => x.theme === k);
    const card = h(`<div class="card"><h2><span>${l}</span><button class="btn btn-sm btn-ghost">＋ 追加</button></h2><div class="items"></div></div>`);
    card.querySelector('h2 button').onclick = async () => { if (await selfForm(null, k)) re(); };
    const items = card.querySelector('.items');
    if (!xs.length) items.appendChild(h('<div class="empty" style="padding:10px 4px">未記入</div>'));
    xs.forEach((x) => {
      const el = h(`<div class="mind-item"><div class="hd"><div class="grow">${txt(x.content)}${x.evidence ? `<div class="mind-sec"><b>根拠・具体例</b>${txt(x.evidence)}</div>` : ''}<div class="s" style="margin-top:4px">${jpDateFull(x.date)}</div></div>
        <button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="d" aria-label="削除">🗑</button></div></div>`);
      el.querySelector('[data-a=e]').onclick = async () => { if (await selfForm(x)) re(); };
      el.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('自己分析を削除', 'この項目を削除します。')) { await removeRow('self_analysis', x); toast('削除しました'); re(); } };
      items.appendChild(el);
    });
    g.appendChild(card);
  }
  c.appendChild(g);
}
async function selfForm(existing = null, theme = 'strength') {
  const x = existing || { date: today(), theme };
  const body = h(`<div>
    <div class="row"><div class="field"><label>項目</label><select name="theme">${SELF_THEMES.map(([k, l]) => `<option value="${k}" ${x.theme === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field"><label>日付</label><input type="date" name="date" value="${esc(x.date)}" max="${today()}"></div></div>
    <div class="field"><label>内容</label><textarea name="content" rows="3" placeholder="例 人を巻き込んで店を回すのが得意">${esc(x.content || '')}</textarea></div>
    <div class="field"><label>根拠・具体例（任意）</label><textarea name="evidence" rows="2" placeholder="例 新人3人を1か月で独り立ちさせた">${esc(x.evidence || '')}</textarea></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  return modal({
    title: existing ? '自己分析を編集' : '自己分析を書く', body, draftKey: `mind-self:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const v = (n) => wrap.querySelector(`[name=${n}]`).value.trim();
        const err = (m) => { const e = wrap.querySelector('.form-err'); e.textContent = m; e.style.display = ''; return false; };
        if (!v('date')) return err('日付を入力してください');
        if (!v('content')) return err('内容を入力してください');
        await saveRow('self_analysis', { ...(existing || { source: 'manual' }), theme: v('theme'), date: v('date'), content: v('content'), evidence: v('evidence') || null });
        toast('保存しました');
      },
    }],
  });
}

// 課題と改善点
function issueTab(c, d, re) {
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 課題を追加</button></div>`);
  head.querySelector('button').onclick = async () => { if (await issueForm(d)) re(); };
  c.appendChild(head);
  const g = h('<div class="grid g2"></div>');
  for (const st of ['doing', 'open', 'done']) {
    const xs = d.issues.filter((x) => (x.status || 'open') === st);
    const card = h(`<div class="card${st === 'done' ? '' : ''}"><h2><span>${ISSUE_STATUS[st]}</span><span class="small muted">${xs.length}件</span></h2><div class="items"></div></div>`);
    const items = card.querySelector('.items');
    if (!xs.length) items.appendChild(h('<div class="empty" style="padding:10px 4px">なし</div>'));
    xs.slice(0, st === 'done' ? 30 : 100).forEach((x) => {
      const el = h(`<div class="mind-item"><div class="hd"><div class="grow"><div class="t">${esc(x.title)}</div>
        <div class="s">${x.domain_code ? domDot(d.doms, x.domain_code) + '・' : ''}${jpDate(x.found_on)}に記録${x.resolved_on ? `・${jpDate(x.resolved_on)}に解決` : ''}</div></div>
        <button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="d" aria-label="削除">🗑</button></div>
        ${x.detail ? `<div class="mind-sec"><b>課題の内容・原因</b>${txt(x.detail)}</div>` : ''}${x.improvement ? `<div class="mind-sec"><b>改善策</b>${txt(x.improvement)}</div>` : ''}
        ${st !== 'done' ? `<div class="row" style="margin-top:8px">${st === 'open' ? '<button class="btn btn-sm" data-s="doing">改善を始める</button>' : ''}<button class="btn btn-sm" data-s="done">解決した</button></div>` : ''}</div>`);
      el.querySelector('[data-a=e]').onclick = async () => { if (await issueForm(d, x)) re(); };
      el.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('課題を削除', `「${x.title}」を削除します。`)) { await removeRow('growth_issues', x); toast('削除しました'); re(); } };
      el.querySelectorAll('[data-s]').forEach((b) => { b.onclick = async () => { const s = b.dataset.s; await saveRow('growth_issues', { ...x, status: s, resolved_on: s === 'done' ? today() : null }); toast(s === 'done' ? '解決にしました' : '改善中にしました'); re(); }; });
      items.appendChild(el);
    });
    g.appendChild(card);
  }
  // 振り返りに書いた課題・反省（直近）— ここから課題リストに追加できる
  const recent = d.reviews.filter((r) => r.issues).slice(0, 8);
  const rc = h(`<div class="card"><h2><span>振り返りに書いた課題・反省（直近）</span></h2><div class="items"></div></div>`);
  if (!recent.length) rc.querySelector('.items').appendChild(h('<div class="empty" style="padding:10px 4px">振り返りの「課題・反省」はまだありません</div>'));
  recent.forEach((r) => {
    const el = h(`<div class="mind-item"><div class="s small muted">${esc(periodLabel(r))}</div>${txt(r.issues)}${r.improvements ? `<div class="mind-sec"><b>改善点</b>${txt(r.improvements)}</div>` : ''}<div class="row" style="margin-top:8px"><button class="btn btn-sm">課題リストに追加</button></div></div>`);
    el.querySelector('button').onclick = async () => { if (await issueForm(d, null, { title: r.issues.split('\n')[0].slice(0, 60), detail: r.issues, improvement: r.improvements || '', found_on: r.period_start })) re(); };
    rc.querySelector('.items').appendChild(el);
  });
  g.appendChild(rc);
  c.appendChild(g);
}
async function issueForm(d, existing = null, prefill = {}) {
  const x = existing || { found_on: today(), status: 'open', domain_code: 'MIND', ...prefill };
  const body = h(`<div>
    <div class="field"><label>課題（ひとことで）</label><input name="title" value="${esc(x.title || '')}" placeholder="例 夜にスマホを見て寝るのが遅くなる"></div>
    <div class="row"><div class="field"><label>分野</label><select name="domain_code">${d.doms.map((dm) => `<option value="${esc(dm.code)}" ${x.domain_code === dm.code ? 'selected' : ''}>${esc(dm.name)}</option>`).join('')}</select></div>
    <div class="field"><label>状態</label><select name="status">${Object.entries(ISSUE_STATUS).map(([k, l]) => `<option value="${k}" ${(x.status || 'open') === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
    <div class="field"><label>気づいた日</label><input type="date" name="found_on" value="${esc(x.found_on || today())}" max="${today()}"></div>
    <div class="field"><label>課題の内容・原因（任意）</label><textarea name="detail" rows="3">${esc(x.detail || '')}</textarea></div>
    <div class="field"><label>改善策（具体的な行動）</label><textarea name="improvement" rows="3">${esc(x.improvement || '')}</textarea></div>
    <p class="small red form-err" style="display:none"></p></div>`);
  return modal({
    title: existing ? '課題を編集' : '課題を追加', body, draftKey: existing ? `mind-issue:${existing.id}` : (prefill.found_on ? null : 'mind-issue:new'),
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const v = (n) => wrap.querySelector(`[name=${n}]`).value.trim();
        const err = (m) => { const e = wrap.querySelector('.form-err'); e.textContent = m; e.style.display = ''; return false; };
        if (!v('title')) return err('課題を入力してください');
        if (!v('found_on')) return err('気づいた日を入力してください');
        const status = v('status');
        await saveRow('growth_issues', { ...(existing || { source: 'manual' }), title: v('title'), domain_code: v('domain_code'), status, found_on: v('found_on'), detail: v('detail') || null, improvement: v('improvement') || null,
          resolved_on: status === 'done' ? (existing?.resolved_on || today()) : null });
        toast('保存しました');
      },
    }],
  });
}

// 習慣（時間管理で記録した内容を、成長の振り返りとして表示のみ）
const scheduledOn = (habit, date) => {
  if (habit.started_on && date < habit.started_on) return false;
  const bit = (parseDate(date).getDay() + 6) % 7; // REBUILD は 月=0 … 日=6
  return ((habit.weekdays ?? 127) & (1 << bit)) !== 0;
};
function habitWeek(d, from, to) {
  let sched = 0, done = 0;
  for (const hb of d.habits) for (let x = from; x <= to; x = addDays(x, 1)) {
    if (!scheduledOn(hb, x)) continue;
    sched++;
    if (d.hlogs.some((l) => l.habit_id === hb.id && l.date === x && l.status === 'done')) done++;
  }
  return { sched, done };
}
function habitTab(c, d) {
  const t = today();
  c.appendChild(h(`<div class="card" style="margin-bottom:14px"><p class="small muted" style="margin:0">習慣の登録と毎日のチェックは「時間管理」で行います。ここでは自己成長の振り返りとして、続いているか・崩れていないかを確認します。</p>
    <div class="row" style="margin-top:10px"><a class="btn btn-sm" href="#schedule">時間管理を開く</a></div></div>`));
  if (!d.habits.length) { c.appendChild(h('<div class="card"><div class="empty">まだ習慣がありません</div></div>')); return; }
  const g = h('<div class="grid g2"></div>');
  const days = Array.from({ length: 7 }, (_, i) => addDays(t, i - 6));
  for (const hb of d.habits) {
    const logs = new Map(d.hlogs.filter((l) => l.habit_id === hb.id).map((l) => [l.date, l.status]));
    // 直近28日の達成率（予定日のみ）
    let s28 = 0, d28 = 0;
    for (let i = 0; i < 28; i++) { const x = addDays(t, -i); if (scheduledOn(hb, x)) { s28++; if (logs.get(x) === 'done') d28++; } }
    // 連続（予定日に done が続いている数。今日が未チェックなら昨日から数える）
    let streak = 0; let x = t; if (scheduledOn(hb, x) && logs.get(x) !== 'done') x = addDays(x, -1);
    for (let i = 0; i < 400; i++, x = addDays(x, -1)) { if (!scheduledOn(hb, x)) continue; if (logs.get(x) === 'done') streak++; else break; }
    const card = h(`<div class="card mind-habit"><h2><span style="color:var(--text)">${esc(hb.name)}</span><span class="small muted">${domDot(d.doms, hb.domain_code)}</span></h2>
      <div class="kv"><span>直近4週の達成率</span><span>${s28 ? Math.round((d28 / s28) * 100) + '%' : '—'}<small class="muted">（${d28}/${s28}）</small></span></div>
      <div class="kv"><span>連続</span><span>${streak}回</span></div>
      <div class="wk">${days.map((dd) => { const st = logs.get(dd); const on = scheduledOn(hb, dd); return `<i class="${st === 'done' ? 'done' : st === 'skip' ? 'skip' : ''}${on ? '' : ' off'}">${'日月火水木金土'[parseDate(dd).getDay()]}</i>`; }).join('')}</div></div>`);
    g.appendChild(card);
  }
  c.appendChild(g);
}
