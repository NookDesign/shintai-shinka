// 達成記録（PHASE 8）：体重マイルストーン・筋力（自己ベスト）・習慣（連続記録）
// 達成は実際の記録からだけ判定する。未達成を達成扱いにしない。達成日も記録から求める。
import * as db from '../db.js';
import { progressTabs } from './progressTabs.js';
import { getProfile, getGoals, exerciseMap, personalBest, detectPR } from '../data.js';
import { h, esc, today, addDays, jpDate, jpDateFull, weekStart } from '../util.js';

const WEIGHT_MS = [55, 60, 65, 70];

// 日付の連続（runが n に初めて届いた日を記録）
function streaks(dates, thresholds) {
  const ds = [...new Set(dates)].sort();
  let run = 0, best = 0, prev = null; const hit = {};
  for (const d of ds) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1; prev = d; best = Math.max(best, run);
    for (const n of thresholds) if (run >= n && !hit[n]) hit[n] = d;
  }
  const t = today();
  const current = prev && (prev === t || prev === addDays(t, -1)) ? run : 0;
  return { best, current, hit, last: prev };
}
// 週2回以上トレーニングした週の連続（今週は途中なので、届いていれば数える）
function weekStreak(sessionDates, thresholds) {
  const per = {};
  for (const d of new Set(sessionDates)) { const w = weekStart(d); per[w] = (per[w] || 0) + 1; }
  const weeks = Object.keys(per).filter((w) => per[w] >= 2).sort();
  let run = 0, best = 0, prev = null; const hit = {};
  for (const w of weeks) { run = prev && addDays(prev, 7) === w ? run + 1 : 1; prev = w; best = Math.max(best, run); for (const n of thresholds) if (run >= n && !hit[n]) hit[n] = addDays(w, 6); }
  const tw = weekStart(today());
  const current = prev && (prev === tw || prev === addDays(tw, -7)) ? run : 0;
  return { best, current, hit };
}

export async function computeAchievements() {
  const [weights, sessions, meals, recovery] = await Promise.all(['weights', 'sessions', 'meals', 'recovery'].map((s) => db.getAll(s)));
  const profile = await getProfile();
  const goals = await getGoals();
  const exMap = await exerciseMap();
  const t = today();
  const latest = weights[weights.length - 1] || null;
  const base = profile.startWeight;
  const list = [];

  // 体重マイルストーン（55/60/65/70 ＋ 70より上の目標）
  const ms = [...new Set([...WEIGHT_MS, ...goals.map((g) => g.weight).filter((w) => w > 70)])].sort((a, b) => a - b);
  for (const m of ms) {
    const first = weights.find((w) => w.weight >= m);
    const pct = latest && Number.isFinite(base) && m > base ? Math.max(0, Math.min(100, ((latest.weight - base) / (m - base)) * 100)) : null;
    list.push({ id: `w${m}`, cat: 'weight', ic: m >= 70 ? '💎' : '⚖️', title: `${m}kg到達`, done: !!first, date: first?.date || null,
      sub: first ? `${jpDateFull(first.date)}に${first.weight}kg（実測）` : latest ? `あと ${(m - latest.weight).toFixed(1)}kg（最新 ${latest.weight}kg）` : '体重が未記録', pct: first ? 100 : pct });
  }

  // 筋力：トレーニング回数
  const trainDates = sessions.map((s) => s.date).filter((d) => d <= t);
  const uniq = [...new Set(trainDates)].sort();
  for (const n of [1, 10, 25, 50, 100]) {
    list.push({ id: `train${n}`, cat: 'strength', ic: '🏋️', title: n === 1 ? '初めての筋トレ記録' : `筋トレ ${n}回`, done: uniq.length >= n, date: uniq[n - 1] || null,
      sub: uniq.length >= n ? `${jpDate(uniq[n - 1])}に達成` : `現在 ${uniq.length}回`, pct: Math.min(100, (uniq.length / n) * 100) });
  }
  // 自己ベストの更新履歴（その時点より前の記録とだけ比較）
  const sorted = sessions.slice().sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  const prEvents = [];
  sorted.forEach((s, i) => {
    const before = sorted.slice(0, i);
    for (const e of s.entries || []) for (const p of detectPR(before, e, null)) prEvents.push({ date: s.date, name: exMap[e.exerciseId]?.name || '削除された種目', text: p });
  });
  for (const n of [1, 10, 30]) list.push({ id: `pr${n}`, cat: 'strength', ic: '🏆', title: n === 1 ? '初めての自己ベスト更新' : `自己ベスト更新 ${n}回`, done: prEvents.length >= n, date: prEvents[n - 1]?.date || null,
    sub: prEvents.length >= n ? `${jpDate(prEvents[n - 1].date)}に達成` : `現在 ${prEvents.length}回`, pct: Math.min(100, (prEvents.length / n) * 100) });
  const ws = weekStreak(trainDates, [4, 8, 12]);
  for (const n of [4, 8, 12]) list.push({ id: `wk${n}`, cat: 'habit', ic: '📅', title: `週2回以上を${n}週連続`, done: !!ws.hit[n], date: ws.hit[n] || null,
    sub: ws.hit[n] ? `${jpDate(ws.hit[n])}の週で達成` : `現在 ${ws.current}週連続（最高 ${ws.best}週）`, pct: Math.min(100, (Math.max(ws.current, 0) / n) * 100) });

  // 習慣：連続記録
  const habit = [
    ['wlog', '体重を', weights.map((w) => w.date), [7, 14, 30, 100], '📈'],
    ['mlog', '食事を', meals.map((m) => m.date), [7, 30], '🍚'],
    ['slog', '睡眠を', recovery.filter((r) => r.sleepMin != null).map((r) => r.date), [7, 30], '☾'],
  ];
  const streakInfo = {};
  for (const [key, label, dates, ths, ic] of habit) {
    const st = streaks(dates, ths); streakInfo[key] = st;
    for (const n of ths) list.push({ id: `${key}${n}`, cat: 'habit', ic, title: `${label}${n}日連続で記録`, done: !!st.hit[n], date: st.hit[n] || null,
      sub: st.hit[n] ? `${jpDate(st.hit[n])}に達成` : `現在 ${st.current}日連続（最高 ${st.best}日）`, pct: Math.min(100, (st.current / n) * 100) });
  }
  const pbs = Object.values(exMap).map((ex) => ({ ex, pb: personalBest(sessions, ex.id) })).filter((x) => x.pb);
  return { list, prEvents, pbs, streakInfo, ws };
}

const CAT = { weight: '体重マイルストーン', strength: '筋力・トレーニング', habit: '習慣・継続' };

export async function renderAchievements(c) {
  const a = await computeAchievements();
  const done = a.list.filter((x) => x.done).length;
  c.appendChild(h(`<div class="page-head"><div><h1>達成記録</h1><p>実際の記録から自動で判定。未達成のものを達成にはしません</p></div></div>`));
  c.appendChild(progressTabs('ach'));
  const s = a.streakInfo;
  c.appendChild(h(`<div class="grid g3">
    <div class="card stat"><div class="label">達成した実績</div><div class="value">${done}<small>/${a.list.length}</small></div><div class="sub">体重・筋力・習慣の合計</div></div>
    <div class="card stat"><div class="label">体重の連続記録</div><div class="value">${s.wlog.current}<small>日</small></div><div class="sub">最高 ${s.wlog.best}日${s.wlog.current === 0 && s.wlog.last ? `・最後の記録 ${jpDate(s.wlog.last)}` : ''}</div></div>
    <div class="card stat g3-last-full"><div class="label">週2回以上の筋トレ</div><div class="value">${a.ws.current}<small>週連続</small></div><div class="sub">最高 ${a.ws.best}週</div></div></div>`));
  for (const cat of Object.keys(CAT)) {
    const items = a.list.filter((x) => x.cat === cat);
    const card = h(`<div class="card section-gap"><h2><span>${CAT[cat]}</span><span class="small muted">${items.filter((x) => x.done).length}/${items.length}</span></h2><div class="ach-grid">${items.map((x) => `
      <div class="ach ${x.done ? 'done' : ''}"><span class="ic">${x.ic}</span><b>${esc(x.title)}</b><small>${x.done ? '✔ ' : '未達成・'}${esc(x.sub)}</small>
      ${!x.done && x.pct != null ? `<div class="prog"><i style="width:${x.pct.toFixed(0)}%"></i></div>` : ''}</div>`).join('')}</div></div>`);
    c.appendChild(card);
  }
  // 自己ベスト一覧
  const pbCard = h(`<div class="card section-gap"><h2><span>種目別の自己ベスト</span></h2>${a.pbs.length ? `<div style="overflow-x:auto"><table class="tbl"><thead><tr><th>種目</th><th>最大重量</th><th>最大回数</th><th>推定1RM</th></tr></thead><tbody>
    ${a.pbs.map(({ ex, pb }) => `<tr><td>${esc(ex.name)}</td><td>${pb.maxWeight ? pb.maxWeight + 'kg' : '自重'}×${pb.repsAtMax}<span class="small muted">（${jpDate(pb.maxWeightDate)}）</span></td><td>${pb.maxReps}回</td><td>${pb.e1rm ? pb.e1rm.toFixed(1) + 'kg' : '—'}</td></tr>`).join('')}</tbody></table></div><p class="small muted" style="margin-bottom:0">推定1RMはEpley式による推定値です。</p>` : '<div class="empty">筋トレを記録すると、ここに自己ベストが並びます</div>'}</div>`);
  c.appendChild(pbCard);
  const evCard = h(`<div class="card section-gap"><h2><span>自己ベスト更新の履歴</span></h2>${a.prEvents.length ? `<div class="list">${a.prEvents.slice().reverse().slice(0, 40).map((e) => `<div class="li"><div class="grow"><div class="t">🏆 ${esc(e.name)}</div><div class="s">${esc(e.text)}</div></div><div class="v small">${jpDate(e.date)}</div></div>`).join('')}</div>` : '<div class="empty">まだ更新はありません（初回の記録は比較対象がないため数えません）</div>'}</div>`);
  c.appendChild(evCard);
  await markSeen(a.list, true);
}

// 新しく達成した実績の演出（1度だけ）
async function markSeen(list, celebrate) {
  const seen = await db.getSetting('achievementsSeen', null);
  const doneIds = list.filter((x) => x.done).map((x) => x.id);
  const fresh = list.filter((x) => x.done && !(seen || []).includes(x.id));
  if (!fresh.length) return;
  await db.setSetting('achievementsSeen', [...new Set([...(seen || []), ...doneIds])]);
  if (celebrate) showCelebration(fresh);
}
export async function checkNew() {
  try { const a = await computeAchievements(); await markSeen(a.list, true); } catch (e) { console.warn(e); }
}

function showCelebration(items) {
  if (document.querySelector('.celebrate')) return;
  const main = items.find((x) => x.cat === 'weight') || items[0];
  const colors = ['#78BDE8', '#62A8DC', '#4B8FC4', '#ffffff', '#A6B3C5'];
  const conf = Array.from({ length: 36 }, (_, i) => `<i class="conf" style="left:${(i * 2.8 + Math.random() * 3).toFixed(1)}%;background:${colors[i % 5]};animation-duration:${(1.8 + Math.random() * 1.6).toFixed(2)}s;animation-delay:${(Math.random() * 0.5).toFixed(2)}s"></i>`).join('');
  const el = h(`<div class="celebrate" role="dialog" aria-label="達成">${conf}<div class="cbox"><div class="big">${main.ic}</div><h3>${esc(main.title)}！</h3>
    <p class="small">${esc(main.sub)}</p>${items.length > 1 ? `<p class="small muted">ほか ${items.length - 1}件の実績を達成：${items.filter((x) => x !== main).map((x) => esc(x.title)).join('・')}</p>` : ''}
    <p style="margin:10px 0 14px;font-weight:700">言い訳より行動。昨日より成長。結果で証明する。</p><button class="btn btn-primary btn-block">閉じる</button></div></div>`);
  el.querySelector('button').onclick = () => el.remove();
  document.body.appendChild(el);
}
