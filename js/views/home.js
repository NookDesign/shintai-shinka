// ホーム（v0.15.1 全面改善）：上から「プロテイン・マルト」→「あいさつ・今日の達成状況」→「今日の予定（筋トレメニュー込み）」→「ワンタップ入力」
// →「6分野の現在地」→「今日のコンディション」→「トレーナー（要点）」。
// ホームで直接保存するのは「プロテイン・マルトデキストリン」のワンタップ記録（js/quickSupp.js）だけ。ほかは各画面の正本を読んで要点だけ表示し、詳細は各画面へ移動する。
import * as db from '../db.js';
import { exerciseMap, personalBest, nutritionForDate } from '../data.js';
import { today, trainToday, h, esc, fmt, toast, jpDate, jpDateFull, weekStart } from '../util.js';
import { weightForm, sizeForm } from '../forms.js';
import { loadTrainerContext, dailyCard } from '../trainerUI.js';
import { recoveryForm } from './recovery.js';
import { todayCards } from '../todayMenu.js';
import { todayPlanCard } from './schedule.js';
import { domainSummary } from './homeOverview.js';
import { hm } from '../life.js';
import { KINDS, STEP, isQuick, quickTotals, tapQuick } from '../quickSupp.js';

export async function renderHome(c) {
  const t = today();
  const rerender = () => renderAgain(c);
  const [weights, sessions, exMap, todayMeas, todayRec, nut, nutTargets, todayMeals] = await Promise.all([
    db.getAll('weights'), db.getAll('sessions'), exerciseMap(), db.getByDate('measurements', t), db.getByDate('recovery', t), nutritionForDate(t), db.getSetting('nutritionTargets', null), db.getByDate('meals', t),
  ]);
  const rec = todayRec[0] || null;

  // 入力の動作（達成状況とワンタップ入力で共通）
  const act = {
    weight: async () => { if (await weightForm()) rerender(); },
    training: () => { location.hash = '#training?new=1&plan=1'; },
    meal: () => { location.hash = '#meals?new=1'; },
    sleep: async () => { if (await recoveryForm((await db.getByDate('recovery', t))[0] || null)) rerender(); },
    size: async () => { if (await sizeForm()) rerender(); },
  };

  // プロテイン・マルトデキストリン（タップごとに粉末10gずつ、食事記録に足す）。本人指定で一番上
  // 下のカードを読み込んでいる間もタップできるよう、まだ無いカード（mealEl・tw）は更新を飛ばす
  const supp = h(`<div class="card full home-supp"><h2><span>飲んだらタップ</span><span class="small muted">1タップ＝粉末${STEP}g</span></h2>
    <div class="hsp-grid">${Object.entries(KINDS).map(([k, v]) => `<div class="hsp" data-k="${k}">
      <button type="button" class="hsp-add" aria-label="${v.name}を${STEP}g追加"><span class="hsp-n">${v.name}</span><b class="hsp-g" aria-live="polite"></b><span class="hsp-p">＋${STEP}g</span></button>
      <button type="button" class="btn btn-sm hsp-sub" aria-label="${v.name}を${STEP}g戻す">−${STEP}g 戻す</button></div>`).join('')}</div></div>`);
  const showSupp = (meals) => {
    const g = quickTotals(meals);
    supp.querySelectorAll('.hsp').forEach((el) => {
      const v = g[el.dataset.k];
      el.classList.toggle('on', v > 0);
      el.querySelector('.hsp-g').innerHTML = v > 0 ? `<small>今日</small>${v}<small>g</small>` : '<small>今日は未記録</small>';
      el.querySelector('.hsp-sub').disabled = !(v > 0);
    });
  };
  showSupp(todayMeals);
  let mealEl = null, tw = null, trainerTimer = null;
  const tap = async (kind, dir) => {
    try { await tapQuick(kind, dir); } catch (e) { console.error(e); toast('記録できませんでした。もう一度タップしてください', 'err'); return; }
    if (today() !== t) { rerender(); return; } // 日付が変わっていたら画面全体を今日に切り替える
    showSupp(await db.getByDate('meals', t));
    if (mealEl) await refreshMeal();
    clearTimeout(trainerTimer);
    trainerTimer = setTimeout(() => { if (tw?.isConnected) fillTrainer(); }, 1200);
  };
  supp.querySelectorAll('.hsp').forEach((el) => {
    el.querySelector('.hsp-add').onclick = () => tap(el.dataset.k, 1);
    el.querySelector('.hsp-sub').onclick = () => tap(el.dataset.k, -1);
  });
  c.appendChild(supp);

  // ① あいさつ・今日の達成状況（最重要。未完了をタップすると入力へ）
  const hr = new Date().getHours();
  const hello = hr < 11 ? 'おはよう' : hr < 18 ? 'お疲れさま' : 'こんばんは';
  const checks = [
    ['weight', '体重', weights.some((w) => w.date === t)],
    ['training', '筋トレ', sessions.some((s) => s.date === trainToday() && (s.entries || []).length)],
    ['meal', '食事', todayMeals.some((m) => !isQuick(m))], // プロテイン・マルトだけの日は「食事」を済にしない
    ['sleep', '睡眠・体調', !!rec],
    ['size', '身体測定', todayMeas.length > 0],
  ];
  const done = checks.filter((x) => x[2]).length;
  const pct = Math.round((done / checks.length) * 100);
  const top = h(`<div class="card full home-today">
    <div class="ht-hello"><h1>${hello}。今日も進化しよう。</h1><p>${jpDateFull(t)}・言い訳より行動。昨日より成長。</p></div>
    <div class="ht-score"><span>今日の達成状況</span><b>${done}<small> / ${checks.length}</small></b><em>${pct}%</em></div>
    <div class="progress ht-bar"><div style="width:${pct}%"></div></div>
    <div class="checks ht-checks">${checks.map(([k, l, d]) => `<button type="button" class="check ${d ? 'done' : ''}" data-a="${k}"><span class="dot"></span><span class="cl">${l}</span><span class="cs">${d ? '済' : '未'}</span></button>`).join('')}</div>
    <p class="small muted" style="margin:8px 0 0">身体測定は2週間に1回が目安。</p></div>`);
  top.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => act[b.dataset.a](); });
  c.appendChild(top);

  // ② 今日の予定（時間順。筋トレメニューは予定の中に簡潔に）
  const tc = await todayCards({ compact: true, summary: true, embed: true });
  // 面談・アプリの予定・Taska の予定はこの1枚にまとめる（活動の集計・履歴は時間管理「記録」）
  const sc = await todayPlanCard(rerender, { menuEl: tc.menu, home: true });
  c.appendChild(sc.card);

  // ③ ワンタップ入力（5つ）
  const quick = h(`<div class="quick home-quick">
    <button data-a="weight"><span class="ic">⚖</span>体重</button>
    <button data-a="training"><span class="ic">🏋</span>筋トレ</button>
    <button data-a="meal"><span class="ic">🍚</span>食事</button>
    <button data-a="sleep"><span class="ic">☾</span>睡眠・体調</button>
    <button data-a="size"><span class="ic">📏</span>身体測定</button></div>`);
  quick.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => act[b.dataset.a](); });
  c.appendChild(quick);

  // ④ 6分野の現在地
  c.appendChild(await domainSummary());

  // ⑤ 今日のコンディション（体重は④の「身体」に一本化して、ここでは出さない）
  c.appendChild(h('<h3 class="home-sec">今日のコンディション</h3>'));
  const cond = h('<div class="grid home-cond"></div>');
  const L = sc.life;
  cond.appendChild(h(`<a class="card stat hc-sleep" href="#recovery"><h2><span>睡眠・起床</span><span class="hd-go">›</span></h2>
    ${rec?.sleepMin != null ? `<div class="value">${hm(rec.sleepMin)}</div><div class="sub">昨夜の睡眠${rec.bedTime && rec.wakeTime ? `（${esc(rec.bedTime)}→${esc(rec.wakeTime)}）` : ''} <span class="badge badge-real">実績</span></div>` : '<div class="value muted">—</div><div class="sub">昨夜の睡眠は未記録</div>'}
    <div class="sub">起床 ${rec?.wakeTime ? `${esc(rec.wakeTime)}（基本 ${esc(L.wake)}）` : `<span class="muted">未記録（基本 ${esc(L.wake)}）</span>`}</div>
    ${rec ? `<div class="sub">疲労 ${rec.fatigue ?? '—'}・意欲 ${rec.motivation ?? '—'}・体調 ${rec.condition ?? '—'}</div>` : ''}</a>`));
  const mealCard = (nut) => h(`<a class="card stat hc-meal" href="#meals"><h2><span>今日の食事</span><span class="hd-go">›</span></h2>
    ${nut ? `<div class="value">${Math.round(nut.kcal).toLocaleString()}<small>kcal</small></div><div class="sub">タンパク質 ${fmt(nut.protein, 'g', 0)}${nutTargets?.p ? ` / 目標 ${nutTargets.p}g${nutTargets.estimated ? ' <span class="badge badge-est">推定</span>' : ''}` : ''}・${nut.count}件</div>${nutTargets?.kcal ? `<div class="sub">カロリー目標 ${Number(nutTargets.kcal).toLocaleString()}kcal</div>` : ''}`
    : '<div class="value muted">—</div><div class="sub">今日の食事は未記録</div>'}</a>`);
  mealEl = mealCard(nut);
  cond.appendChild(mealEl);
  const refreshMeal = async () => { const next = mealCard(await nutritionForDate(t)); mealEl.replaceWith(next); mealEl = next; };
  await refreshMeal(); // 読み込み中にタップされた分も入れる
  // 最新の自己ベスト（最大重量を最後に更新した種目）
  let latestPB = null;
  for (const id of new Set(sessions.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)))) {
    const pb = personalBest(sessions, id);
    if (pb && (!latestPB || pb.maxWeightDate > latestPB.pb.maxWeightDate)) latestPB = { pb, ex: exMap[id] };
  }
  cond.appendChild(h(`<a class="card stat hc-pb" href="#achievements"><h2><span>自己ベスト</span><span class="hd-go">›</span></h2>
    ${latestPB ? `<div class="label">${esc(latestPB.ex?.name || '種目')}</div><div class="value" style="font-size:24px">${latestPB.pb.maxWeight ? `${latestPB.pb.maxWeight}<small>kg × ${latestPB.pb.repsAtMax}回</small>` : `${latestPB.pb.repsAtMax}<small>回（自重）</small>`}</div><div class="sub">${jpDate(latestPB.pb.maxWeightDate)}</div>`
    : '<div class="value muted">—</div><div class="sub">筋トレを記録すると表示されます</div>'}</a>`));
  tc.sore.classList.add('hc-sore');
  cond.appendChild(tc.sore);
  c.appendChild(cond);

  // ⑥ トレーナー（要点だけ。詳しい評価・週次分析はコーチ画面）
  // 昨日・今日の切替でカードが作り直されてもリンクが残るよう、カードの外に置く
  tw = h('<div class="full home-trainer-wrap"><div class="ht-card"></div></div>');
  const fillTrainer = async () => {
    const dc = await dailyCard(await loadTrainerContext(), t, { compact: true });
    dc.classList.add('home-trainer');
    tw.querySelector('.ht-card').replaceChildren(dc);
  };
  await fillTrainer();
  tw.appendChild(h('<div class="row home-trainer-links"><a class="btn btn-sm" href="#coach?tab=eval">評価の詳細・週次分析 ›</a><a class="btn btn-sm" href="#coach?tab=chat">コーチに相談 ›</a></div>'));
  c.appendChild(tw);
}

function renderAgain(c) { c.innerHTML = ''; renderHome(c); }
