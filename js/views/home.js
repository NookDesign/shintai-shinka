import * as db from '../db.js';
import { weightStats, requiredPace, monthlyStats, exerciseMap, personalBest, nutritionForDate } from '../data.js';
import { today, h, esc, fmt, signed, jpDate, jpDateFull, daysBetween } from '../util.js';
import { weightForm, sizeForm } from '../forms.js';
import { lineChart } from '../charts.js';
import { loadTrainerContext, dailyCard, weeklyCard, defaultEvalDate } from '../trainerUI.js';
import { recoveryForm } from './recovery.js';
import { weekStart } from '../util.js';
import { getPlan, planDay, isTrainingDay, weekReport } from '../plan.js';
import { todayCards } from '../todayMenu.js';
import { lifeHomeCards } from './schedule.js';
import { overviewCard } from './homeOverview.js';

export async function renderHome(c) {
  const t = today();
  const ws = await weightStats();
  const month = await monthlyStats();
  const sessions = await db.getAll('sessions');
  const exMap = await exerciseMap();
  const todaySessions = sessions.filter((s) => s.date === t);
  const todayMeas = await db.getByDate('measurements', t);
  const todayRec = await db.getByDate('recovery', t);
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
  const plan = await getPlan();
  const tdp = planDay(plan, t);
  const wkr = weekReport(plan, sessions, exMap, weekStart(t), t);

  const hello = new Date().getHours() < 11 ? 'おはよう' : new Date().getHours() < 18 ? 'お疲れさま' : 'こんばんは';
  c.appendChild(h(`<div class="page-head"><div><h1>${hello}。今日も進化しよう。</h1><p>${jpDateFull(t)}・言い訳より行動。昨日より成長。</p></div></div>`));

  const quick = h(`<div class="quick">
    <button data-a="weight"><span class="ic">⚖</span>体重</button>
    <button data-a="training"><span class="ic">🏋</span>筋トレ</button>
    <button data-a="meal"><span class="ic">🍚</span>食事</button>
    <button data-a="sleep"><span class="ic">☾</span>睡眠・体調</button>
    <button data-a="size"><span class="ic">📏</span>身体測定</button></div>`);
  quick.querySelector('[data-a=sleep]').onclick = async () => { if (await recoveryForm((await db.getByDate('recovery', t))[0] || null)) renderAgain(c); };
  quick.querySelector('[data-a=weight]').onclick = async () => { if (await weightForm()) renderAgain(c); };
  quick.querySelector('[data-a=size]').onclick = async () => { if (await sizeForm()) renderAgain(c); };
  quick.querySelector('[data-a=training]').onclick = () => { location.hash = '#training?new=1&plan=1'; };
  quick.querySelector('[data-a=meal]').onclick = () => { location.hash = '#meals?new=1'; };
  c.appendChild(quick);
  // 全体の状況（今日やること・事業・お金・長期目標）— 人生再構築の司令塔
  const ov = await overviewCard();
  if (ov) c.appendChild(ov);
  // 今日のメニュー（選択・記録へ）と筋肉痛・疲労の身体マップ
  const tc = await todayCards({ compact: matchMedia('(max-width: 600px)').matches, summary: true }) // iPhoneはコンパクト（1画面に収める）、iPadは従来表示（本人指定）;

  // 生活スケジュール（①今日の予定 ②筋トレ ③事業 ④睡眠・体重）
  const life = await lifeHomeCards(() => renderAgain(c));
  const lg = h('<div class="grid home-grid life-grid"></div>');
  lg.appendChild(life.cards[0]); lg.appendChild(tc.menu); lg.appendChild(life.cards[1]); lg.appendChild(life.cards[2]);
  c.appendChild(lg);

  const L = ws.latest;
  const grid = h('<div class="grid home-grid"></div>');
  grid.appendChild(h(`<div class="card hero home-hero stat">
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
  grid.appendChild(tc.sore); // 体重と目標の間（本人指定）
  if (L) lineChart(grid.querySelector('.mini-chart'), { points: ws.list.slice(-30).map((w) => ({ date: w.date, value: w.weight })), unit: 'kg', height: 120 });

  const fg = ws.finalGoal, ng = ws.nextGoal;
  grid.appendChild(h(`<div class="card stat home-goal">
    <h2><span>目標</span><a href="#settings" class="small">変更</a></h2>
    <div class="goal-cols"><div>
    <div class="label">次の目標</div>
    <div class="value" style="font-size:26px">${ng ? `${ng.weight}<small>kg</small>` : '—'}</div>
    <div class="sub">${ng ? `${ng.date ? jpDateFull(ng.date) + 'まで' : '期限なし'}${ng.label ? '・' + esc(ng.label) : ''}` : '目標が設定されていません'}</div>
    ${pace !== null ? `<div class="sub">必要ペース：<b class="blue">${signed(pace, 'kg/週', 2)}</b> <span class="badge badge-pred">計算値</span></div>` : ''}
    </div><hr class="sep"><div>
    <div class="label">最終目標</div>
    <div class="value" style="font-size:22px">${fg ? `${fg.weight}<small>kg</small>` : '—'}</div>${fg?.date ? `<div class="sub">${jpDateFull(fg.date)}まで</div>` : ''}
    <div class="label" style="margin-top:10px">達成率 ${ws.progress !== null ? `<b class="green">${ws.progress.toFixed(0)}%</b>` : '<span class="muted">体重未記録</span>'}</div>
    <div class="progress"><div style="width:${ws.progress || 0}%"></div></div>
    <div class="small muted" style="margin-top:6px">開始 ${fmt(ws.profile.startWeight, 'kg')} <span class="badge badge-init">初期設定値</span> → ${fg ? fg.weight + 'kg' : '—'}</div>
  </div></div></div>`));
  const mini = h('<div class="full home-mini"></div>');
  grid.appendChild(mini);

  // 今日の達成状況
  const checks = [
    ['体重', ws.latest && ws.latest.date === t],
    ['筋トレ', todaySessions.length > 0],
    ['食事', !!nut],
    ['睡眠・体調', todayRec.length > 0],
    ['身体測定', todayMeas.length > 0],
  ];
  const checksCard = h(`<div class="card full"><h2><span>今日の達成状況</span><span class="small">${checks.filter((x) => x[1]).length}/${checks.length}</span></h2>
    <div class="checks">${checks.map(([l, d]) => `<div class="check ${d ? 'done' : ''}"><span class="dot"></span><span class="cl">${l}</span><span class="cs">${d ? '済' : '未'}</span></div>`).join('')}</div>
    <p class="small muted" style="margin-bottom:0">身体測定は毎日でなくて大丈夫（目安：2週間に1回）。</p></div>`);

  mini.appendChild(h(`<div class="card stat"><h2><span>今月の筋トレ</span><a href="#training" class="small">記録へ</a></h2>
    <div class="value">${month.count}<small>回</small></div>
    <div class="sub">総ボリューム ${Math.round(month.volume).toLocaleString()}kg</div>
    <div class="sub">${lastSession ? `前回：${jpDate(lastSession.date)}` : 'まだ記録がありません'}</div>
    <div class="sub">今週 <b>${wkr.count}</b> / ${life.week.mode}回（週4〜5回）・今日：${isTrainingDay(tdp) ? `<a href="#training">${esc(tdp.title)}</a>` : esc(tdp.title)}</div></div>`));

  mini.appendChild(h(`<div class="card stat"><h2><span>食事・栄養（今日）</span><a href="#meals" class="small">記録へ</a></h2>
    ${nut ? `<div class="value">${Math.round(nut.kcal)}<small>kcal</small></div><div class="sub">タンパク質 ${fmt(nut.protein, 'g', 0)}${nutTargets?.p ? ` / 目標 ${nutTargets.p}g${nutTargets.estimated ? " <span class=\"badge badge-est\">推定</span>" : ""}` : ''}・${nut.count}件</div>`
    : '<div class="value muted">—</div><div class="sub">今日の食事は未記録です</div>'}</div>`));

  mini.appendChild(h(`<div class="card stat"><h2><span>最新の自己ベスト</span></h2>
    ${latestPB ? `<div class="label">${esc(latestPB.ex?.name || '種目')}</div><div class="value" style="font-size:26px">${latestPB.pb.maxWeight ? `${latestPB.pb.maxWeight}<small>kg × ${latestPB.pb.repsAtMax}回</small>` : `${latestPB.pb.repsAtMax}<small>回（自重）</small>`}</div><div class="sub">${jpDate(latestPB.pb.maxWeightDate)}</div>`
    : '<div class="value muted">—</div><div class="sub">筋トレを記録すると表示されます</div>'}<p class="small" style="margin:8px 0 0"><a href="#achievements">達成記録を見る →</a></p></div>`));

  // 専属トレーナー（毎日の評価・週次分析）
  grid.appendChild(checksCard);
  const ctx = await loadTrainerContext();
  const dc = await dailyCard(ctx, t); // 本人要望：基本は今日を表示（昨日はボタンで切替）
  dc.insertAdjacentHTML('beforeend', '<p class="small" style="margin:8px 0 0"><a href="#coach?tab=eval">コーチ画面で筋トレ指導・評価の履歴を見る →</a>　<a href="#coach?tab=chat">コーチに相談する →</a></p>');
  dc.classList.add('full');
  grid.appendChild(dc);
  const wc = weeklyCard(ctx, weekStart(t), { compact: true });
  wc.classList.add('full');
  grid.appendChild(wc);
  c.appendChild(grid);
}

function renderAgain(c) { c.innerHTML = ''; renderHome(c); }
