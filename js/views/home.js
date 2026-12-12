import * as db from '../db.js';
import { weightStats, requiredPace, monthlyStats, exerciseMap, personalBest, nutritionForDate } from '../data.js';
import { today, h, esc, fmt, signed, jpDate, jpDateFull, daysBetween } from '../util.js';
import { weightForm, sizeForm } from '../forms.js';
import { lineChart } from '../charts.js';

export async function renderHome(c) {
  const t = today();
  const ws = await weightStats();
  const month = await monthlyStats();
  const sessions = await db.getAll('sessions');
  const exMap = await exerciseMap();
  const todaySessions = sessions.filter((s) => s.date === t);
  const todayMeas = await db.getByDate('measurements', t);
  const nut = await nutritionForDate(t);
  const nutTargets = await db.getSetting('nutritionTargets', null);
  const pace = ws.nextGoal ? requiredPace(ws.latest ? ws.latest.weight : ws.profile.startWeight, ws.nextGoal) : null;

  // 最新の自己ベスト（最大重量を最後に更新した種目）
  let latestPB = null;
  const exIds = new Set(sessions.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)));
  for (const id of exIds) {
    const pb = personalBest(sessions, id);
    if (pb && (!latestPB || pb.maxWeightDate > latestPB.pb.maxWeightDate)) latestPB = { pb, ex: exMap[id] };
  }
  const lastSession = sessions[sessions.length - 1];

  const hello = new Date().getHours() < 11 ? 'おはよう' : new Date().getHours() < 18 ? 'お疲れさま' : 'こんばんは';
  c.appendChild(h(`<div class="page-head"><div><h1>${hello}。今日も進化しよう。</h1><p>${jpDateFull(t)}・言い訳より行動。昨日より成長。</p></div></div>`));

  const quick = h(`<div class="quick">
    <button data-a="weight"><span class="ic">⚖</span>体重</button>
    <button data-a="training"><span class="ic">🏋</span>筋トレ</button>
    <button data-a="meal"><span class="ic">🍚</span>食事</button>
    <button data-a="size"><span class="ic">📏</span>身体測定</button></div>`);
  quick.querySelector('[data-a=weight]').onclick = async () => { if (await weightForm()) renderAgain(c); };
  quick.querySelector('[data-a=size]').onclick = async () => { if (await sizeForm()) renderAgain(c); };
  quick.querySelector('[data-a=training]').onclick = () => { location.hash = '#training?new=1'; };
  quick.querySelector('[data-a=meal]').onclick = () => { location.hash = '#meals?new=1'; };
  c.appendChild(quick);

  const L = ws.latest;
  const grid = h('<div class="grid g3"></div>');
  grid.appendChild(h(`<div class="card hero span2 stat">
    <h2><span>現在体重</span>${L ? '<span class="badge badge-real">実測</span>' : '<span class="badge badge-todo">未記録</span>'}</h2>
    ${L ? `<div class="value">${L.weight.toFixed(1)}<small>kg</small></div>
      <div class="sub">${jpDate(L.date)}測定${L.date !== t ? `（${daysBetween(L.date, t)}日前）` : '・今日'}</div>
      <div class="row" style="margin-top:12px;gap:22px">
        <div><div class="label">前回比</div><div class="${ws.diffPrev > 0 ? 'green' : ws.diffPrev < 0 ? 'red' : ''}" style="font-weight:700">${signed(ws.diffPrev, 'kg')}</div></div>
        <div><div class="label">前週比</div><div class="${ws.diffWeek > 0 ? 'green' : ws.diffWeek < 0 ? 'red' : ''}" style="font-weight:700">${ws.diffWeek === null ? '<span class="muted small">比較データなし</span>' : signed(ws.diffWeek, 'kg')}</div></div>
        <div><div class="label">開始から</div><div style="font-weight:700">${signed(ws.gain, 'kg')}</div></div>
      </div><div class="mini-chart section-gap"></div>`
    : `<div class="value muted">—</div><p class="muted small">まだ体重の実測記録がありません。上の「体重」から最初の記録をつけましょう。<br>開始体重 ${fmt(ws.profile.startWeight, 'kg')} は初期設定値（実測記録ではありません）。</p>`}
  </div>`));
  if (L) lineChart(grid.querySelector('.mini-chart'), { points: ws.list.slice(-30).map((w) => ({ date: w.date, value: w.weight })), unit: 'kg', height: 120 });

  const fg = ws.finalGoal, ng = ws.nextGoal;
  grid.appendChild(h(`<div class="card stat">
    <h2><span>目標</span><a href="#settings" class="small">変更</a></h2>
    <div class="label">次の目標</div>
    <div class="value" style="font-size:26px">${ng ? `${ng.weight}<small>kg</small>` : '—'}</div>
    <div class="sub">${ng ? `${ng.date ? jpDateFull(ng.date) + 'まで' : '期限なし'}${ng.label ? '・' + esc(ng.label) : ''}` : '目標が設定されていません'}</div>
    ${pace !== null ? `<div class="sub">必要ペース：<b class="blue">${signed(pace, 'kg/週', 2)}</b> <span class="badge badge-pred">計算値</span></div>` : ''}
    <hr class="sep">
    <div class="label">最終目標</div>
    <div style="font-weight:700;font-size:18px">${fg ? `${fg.weight}kg${fg.date ? `（${jpDateFull(fg.date)}）` : ''}` : '—'}</div>
    <div class="label" style="margin-top:10px">達成率 ${ws.progress !== null ? `<b class="green">${ws.progress.toFixed(0)}%</b>` : '<span class="muted">体重未記録</span>'}</div>
    <div class="progress"><div style="width:${ws.progress || 0}%"></div></div>
    <div class="small muted" style="margin-top:6px">開始 ${fmt(ws.profile.startWeight, 'kg')} <span class="badge badge-init">初期設定値</span> → ${fg ? fg.weight + 'kg' : '—'}</div>
  </div>`));

  // 今日の達成状況
  const checks = [
    ['体重記録', ws.latest && ws.latest.date === t],
    ['筋トレ', todaySessions.length > 0],
    ['食事記録', !!nut],
    ['身体測定', todayMeas.length > 0],
  ];
  grid.appendChild(h(`<div class="card"><h2><span>今日の達成状況</span><span class="small">${checks.filter((x) => x[1]).length}/${checks.length}</span></h2>
    <div class="checks">${checks.map(([l, d]) => `<div class="check ${d ? 'done' : ''}"><span class="dot"></span>${l}<span class="small muted" style="margin-left:auto">${d ? '済' : '未'}</span></div>`).join('')}</div>
    <p class="small muted" style="margin-bottom:0">身体測定は毎日でなくてOK（目安：2週間に1回）。</p></div>`));

  grid.appendChild(h(`<div class="card stat"><h2><span>今月の筋トレ</span><a href="#training" class="small">記録へ</a></h2>
    <div class="value">${month.count}<small>回</small></div>
    <div class="sub">総ボリューム ${Math.round(month.volume).toLocaleString()}kg</div>
    <div class="sub">${lastSession ? `前回：${jpDate(lastSession.date)}` : 'まだ記録がありません'}</div></div>`));

  grid.appendChild(h(`<div class="card stat"><h2><span>食事・栄養（今日）</span><a href="#meals" class="small">記録へ</a></h2>
    ${nut ? `<div class="value">${Math.round(nut.kcal)}<small>kcal</small></div><div class="sub">タンパク質 ${fmt(nut.protein, 'g', 0)}${nutTargets?.p ? ` / 目標 ${nutTargets.p}g${nutTargets.estimated ? " <span class=\"badge badge-est\">推定</span>" : ""}` : ''}・${nut.count}件</div>`
    : '<div class="value muted">—</div><div class="sub">今日の食事は未記録です</div>'}</div>`));

  grid.appendChild(h(`<div class="card stat"><h2><span>最新の自己ベスト</span></h2>
    ${latestPB ? `<div class="label">${esc(latestPB.ex?.name || '種目')}</div><div class="value" style="font-size:26px">${latestPB.pb.maxWeight ? `${latestPB.pb.maxWeight}<small>kg × ${latestPB.pb.repsAtMax}回</small>` : `${latestPB.pb.repsAtMax}<small>回（自重）</small>`}</div><div class="sub">${jpDate(latestPB.pb.maxWeightDate)}</div>`
    : '<div class="value muted">—</div><div class="sub">筋トレを記録すると表示されます</div>'}</div>`));

  // トレーナー（簡易版）
  const msgs = trainerLines({ ws, t, sessions, pace, nut, nutTargets });
  grid.appendChild(h(`<div class="card trainer span2"><div class="who">TRAINER ／ 今日の指示 <span class="badge badge-todo">簡易版・PHASE 7で本格化</span></div>
    ${msgs.map((m) => `<p>${m}</p>`).join('')}
    <div class="motto">NO PRESSURE, NO DIAMOND.</div></div>`));
  c.appendChild(grid);
}

function trainerLines({ ws, t, sessions, pace, nut, nutTargets }) {
  const out = [];
  if (!ws.latest) out.push('体重の記録がゼロだ。測らなければ管理できない。まず今日の体重を記録しろ。');
  else if (ws.latest.date !== t) out.push(`今日の体重が未記録。最終記録は${daysBetween(ws.latest.date, t)}日前だ。毎朝、同じ条件で測れ。`);
  else out.push('今日の体重は記録済み。良い。この習慣を切らすな。');
  if (ws.diffWeek !== null && pace !== null && pace > 0) {
    if (ws.diffWeek >= pace) out.push(`前週比 ${signed(ws.diffWeek, 'kg')}。目標ペース（${signed(pace, 'kg/週', 2)}）を満たしている。結果で証明できている。`);
    else out.push(`前週比 ${signed(ws.diffWeek, 'kg')}。必要ペース ${signed(pace, 'kg/週', 2)} に届いていない。食事量を1日+300kcal増やすことから始めろ。`);
  }
  const last = sessions[sessions.length - 1];
  if (!last) out.push('筋トレの記録がまだない。最初の1回を記録して基準を作れ。');
  else if (last.date === t) out.push('今日のトレーニング完了。記録した重量と回数が次回の基準になる。回復も練習の一部だ。');
  else { const d = daysBetween(last.date, t); if (d >= 3) out.push(`最後のトレーニングから${d}日空いている。体調に問題がないなら、今日やれ。`); }
  if (!nut) out.push('今日の食事が未記録。増量は食事で決まる。食べた物を記録しろ。');
  else if (nutTargets?.p && nut.protein < nutTargets.p) out.push(`タンパク質が目標まで残り ${Math.round(nutTargets.p - nut.protein)}g。今日中に埋めろ。`);
  out.push('痛みや体調不良があるなら無理はするな。それは言い訳ではなく判断だ。');
  return out.map(esc);
}

function renderAgain(c) { c.innerHTML = ''; renderHome(c); }
