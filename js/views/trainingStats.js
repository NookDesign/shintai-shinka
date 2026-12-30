// 筋トレの分析：部位別セット数（週・月、肩は前部・中部・後部、直接と間接を区別）、実施率、回数、自己ベスト更新数
import { detectPR } from '../data.js';
import { h, esc, today, addDays, jpDate, weekStart, signed } from '../util.js';
import { barChart } from '../charts.js';
import { weekReport, frequencyComparison, volumeByPart, plannedVolume, adherence, getPlanHistory, scheduleSince, VOLUME_PARTS, VOLUME_LABEL } from '../plan.js';

const label = (p) => VOLUME_LABEL[p] || p;
const partsOf = (v) => [...VOLUME_PARTS, ...Object.keys(v.parts).filter((p) => !VOLUME_PARTS.includes(p) && (v.parts[p].direct || v.parts[p].indirect))];
const pressNote = (v) => (v.pressOnly ? `合計のうちショルダープレス系${v.pressOnly}セットは、肩・前部への間接刺激として数え、直接には入れていません。` : '');
const NOTE = '直接＝主に鍛えた部位（1セットは1か所だけに数える）。間接＝補助で使った部位のセット数で、直接や合計には足しません。';

// 計画の週間セット数（表）
export function volumeText(v) {
  return `<div class="vol-grid"><span class="vh">部位</span><span class="vh">直接</span><span class="vh">間接</span>${partsOf(v).map((p) => `<span>${esc(label(p))}</span><b>${v.parts[p].direct}</b><span class="muted">${v.parts[p].indirect || '−'}</span>`).join('')}</div>
    <p class="small muted" style="margin:8px 0 0">週の合計 ${v.total}セット。${pressNote(v)}${NOTE}</p>`;
}

const monthStart = (d) => `${d.slice(0, 7)}-01`;
const monthEnd = (d) => addDays(monthStart(addDays(monthStart(d), 32)), -1);
const inRange = (sessions, a, b) => sessions.filter((s) => s.date >= a && s.date <= b && (s.entries || []).length);
const dayCount = (list) => new Set(list.map((s) => s.date)).size;
// 自己ベストを更新した種目の数（その日より前の記録と比べる。初回は数えない）
function prCount(sessions, list) {
  let n = 0;
  for (const s of list) { const before = sessions.filter((y) => y.date < s.date); for (const e of s.entries) if (detectPR(before, e, null).length) n++; }
  return n;
}

export async function trainingStats(c, { plan, sessions, exMap, weights }) {
  const t = today(), cur = weekStart(t);
  const hist = await getPlanHistory();
  const planned = plannedVolume(plan, exMap);
  const lastMonth = addDays(monthStart(t), -1);
  const PERIODS = [['week', '今週', cur, addDays(cur, 6)], ['pweek', '先週', addDays(cur, -7), addDays(cur, -1)], ['month', '今月', monthStart(t), monthEnd(t)], ['pmonth', '先月', monthStart(lastMonth), lastMonth]];

  // 期間のまとめ＋部位別セット数
  const card = h(`<div class="card section-gap"><h2><span>部位別セット数と実施状況</span></h2><div class="chips vol-periods">${PERIODS.map(([id, l], i) => `<button type="button" class="chip ${i ? '' : 'active'}" data-p="${id}">${l}</button>`).join('')}</div><div class="vol-body"></div></div>`);
  const draw = (id) => {
    const [, name, from, to] = PERIODS.find((x) => x[0] === id);
    const isWeek = id.endsWith('week');
    const list = inRange(sessions, from, to);
    const v = volumeByPart(list, exMap), ad = adherence(plan, hist, sessions, from, to, t);
    const useGoal = isWeek && to >= (plan.adoptedAt || to); // 旧メニューの週に、今の計画の目標は当てはめない
    const parts = partsOf(v), eff = (x) => x.direct + x.indirect * 0.5;
    const mx = Math.max(1, ...parts.map((p) => Math.max(eff(v.parts[p]), useGoal ? planned.parts[p]?.direct || 0 : 0)));
    card.querySelector('.vol-body').innerHTML = `<div class="sum-hero vol-sum">
      <div><b>${dayCount(list)}<small>回</small></b><span>${name}の回数</span></div>
      <div><b>${ad.rate == null ? '—' : `${Math.round(ad.rate * 100)}<small>%</small>`}</b><span>${ad.rate == null ? '実施率：対象日なし' : `実施率 ${ad.done}/${ad.planned}日`}</span></div>
      <div><b>${prCount(sessions, list)}<small>件</small></b><span>自己ベスト更新</span></div></div>
      ${parts.map((p) => { const a = v.parts[p], goal = useGoal ? planned.parts[p]?.direct || 0 : 0; return `<div class="ps-row vol-row"><span class="bar-label">${esc(label(p))}</span>
        <div class="bar-track ps-track"><div class="bar-fill" style="width:${(a.direct / mx) * 100}%"></div><div class="ps-ind" style="width:${(a.indirect * 0.5 / mx) * 100}%"></div>${goal ? `<div class="ps-goal" style="left:${(goal / mx) * 100}%"></div>` : ''}</div>
        <span class="bar-val">${a.direct}${goal ? `<small class="muted"> / ${goal}</small>` : ''}<small class="muted vol-ind">${a.indirect ? `間接${a.indirect}` : ''}</small></span></div>`; }).join('')}
      <p class="small muted" style="margin:8px 0 0">合計 ${v.total}セット。${pressNote(v)}${NOTE}薄い棒は間接を半分（1セット＝0.5）で表したもの。${useGoal ? '縦線と／の右は計画のセット数。' : ''}実施率は、予定日のうちその日か同じ週の別の日にやった割合です（今日は実施後に数えます）。</p>`;
  };
  card.querySelectorAll('[data-p]').forEach((b) => { b.onclick = () => { card.querySelectorAll('[data-p]').forEach((x) => x.classList.toggle('active', x === b)); draw(b.dataset.p); }; });
  draw('week');
  c.appendChild(card);

  // 週間・月間のトレーニング回数
  const target = plan.weeklyTarget || 4;
  const wBars = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * (7 - i))).map((ws) => ({ label: `${Number(ws.slice(5, 7))}/${Number(ws.slice(8))}`, full: `${jpDate(ws)}〜の週`, value: dayCount(inRange(sessions, ws, addDays(ws, 6))), note: ws === cur ? '今週（途中）' : '', highlight: ws === cur }));
  const months = [monthStart(t)]; while (months.length < 6) months.unshift(monthStart(addDays(months[0], -1)));
  const mBars = months.map((m) => ({ label: `${Number(m.slice(5, 7))}月`, full: `${Number(m.slice(0, 4))}年${Number(m.slice(5, 7))}月`, value: dayCount(inRange(sessions, m, monthEnd(m))), note: m === monthStart(t) ? '今月（途中）' : '', highlight: m === monthStart(t) }));
  const cmp = frequencyComparison(plan, sessions, exMap, weights, t);
  const row = (lbl, g2) => `<tr><td>${lbl}</td><td>${g2.n}週</td><td>${g2.n ? Math.round(g2.direct) + 'セット' : '—'}</td><td>${g2.n ? Math.round(g2.volume).toLocaleString() + 'kg' : '—'}</td><td>${g2.wDiff != null ? signed(g2.wDiff, 'kg', 2) : '—'}</td></tr>`;
  const fq = h(`<div class="card section-gap"><h2><span>トレーニング回数</span></h2>
    <h3 class="small" style="margin:0 0 6px">週間（直近8週）</h3><div class="wk-chart"></div>
    <h3 class="small" style="margin:14px 0 6px">月間（直近6か月）</h3><div class="mo-chart"></div>
    <h3 class="small" style="margin:14px 0 6px">週5回・週4回の実績比較（計画採用後の完了した週）</h3>
    ${cmp.weeks.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>回数</th><th>週数</th><th>平均セット</th><th>平均ボリューム</th><th>体重 週平均の変化</th></tr></thead><tbody>${row('週5回以上', cmp.g5)}${row('週4回', cmp.g4)}${row('週3回以下', cmp.g3)}</tbody></table></div>` : `<p class="small muted">まだ比較できる週がありません。計画採用（${jpDate(scheduleSince(plan))}）の週が終わると集計を始めます。</p>`}</div>`);
  c.appendChild(fq);
  barChart(fq.querySelector('.wk-chart'), { bars: wBars, unit: '回', height: 150, target: { value: target, label: '目標' }, emptyText: 'まだトレーニングの記録がありません' });
  barChart(fq.querySelector('.mo-chart'), { bars: mBars, unit: '回', height: 150, emptyText: 'まだトレーニングの記録がありません' });

  // 週次分析（直近8週）
  const rows = Array.from({ length: 8 }, (_, i) => addDays(cur, -7 * i)).map((ws) => {
    const ss = inRange(sessions, ws, addDays(ws, 6));
    const durs = ss.map((x) => Number(x.durationMin)).filter((x) => x > 0);
    return { ws, n: weekReport(plan, sessions, exMap, ws, t).count, v: volumeByPart(ss, exMap), prs: prCount(sessions, ss), dur: durs.length ? Math.round(durs.reduce((a, b) => a + b, 0) / durs.length) : null, durN: durs.length };
  }).filter((x) => x.n || x.ws === cur);
  const cell = (a) => (a.direct || a.indirect ? `${a.direct}${a.indirect ? `<small class="muted">（間接${a.indirect}）</small>` : ''}` : '<span class="muted">0</span>');
  c.appendChild(h(`<div class="card section-gap"><h2><span>週次分析</span><span class="small muted">直近8週・記録のある週</span></h2>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>週</th><th>回数</th><th>自己ベスト</th><th>平均時間</th>${VOLUME_PARTS.map((p) => `<th>${label(p)}</th>`).join('')}</tr></thead><tbody>
    ${rows.map((w) => `<tr><td>${jpDate(w.ws)}〜${w.ws === cur ? '<small class="muted">（途中）</small>' : ''}</td><td>${w.n}回</td><td>${w.prs}件</td><td>${w.dur != null ? `${w.dur}分<small class="muted">（${w.durN}回分）</small>` : '<span class="muted">未記録</span>'}</td>${VOLUME_PARTS.map((p) => `<td>${cell(w.v.parts[p])}</td>`).join('')}</tr>`).join('')}
    </tbody></table></div>
    <p class="small muted" style="margin:8px 0 0">時間は記録した回だけで平均し、未記録の回は推測で補いません。重量・回数の推移は下の「種目別の推移」で確認できます。</p></div>`));
}
