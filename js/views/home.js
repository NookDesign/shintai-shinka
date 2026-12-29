// ホーム（v0.27.0 整理）：上から「プロテイン・マルト」→「今日の達成状況（タップで入力）」→「今日の学び」→「予定」→「今日の記録」→「トレーナー」→「現在地」。
// 同じ数字は1か所だけに出す（体重＝現在地の「身体」）。食事・睡眠・体調は初期設定では出さない（v0.31.0 本人指示）。出す項目は js/homeLayout.js で本人が選べる。
// ホームで直接保存するのは「プロテイン・マルトデキストリン」のワンタップ記録（js/quickSupp.js）だけ。ほかは各画面の正本を読んで要点だけ表示し、詳細は各画面へ移動する。
import * as db from '../db.js';
import { exerciseMap, personalBest, nutritionForDate, getSizeInterval, sizeDue } from '../data.js';
import { today, h, esc, fmt, toast, jpDate, jpDateFull, dayHour, dayClock } from '../util.js';
import { weightForm, sizeForm, sizeIntervalForm, suppTargetForm } from '../forms.js';
import { loadTrainerContext, dailyCard } from '../trainerUI.js';
import { recoveryForm } from './recovery.js';
import { todayCards } from '../todayMenu.js';
import { todayPlanCard } from './schedule.js';
import { domainSummary } from './homeOverview.js';
import { hm } from '../life.js';
import { soreFold } from '../soremap.js';
import { homeLearnCard } from './learn.js';
import { getHomeLayout, homeLayoutForm } from '../homeLayout.js';
import { KINDS, STEP, isQuick, quickTotals, tapQuick, targetText, targetState, getTargets } from '../quickSupp.js';

export async function renderHome(c) {
  const t = today();
  const rerender = () => renderAgain(c);
  const [weights, sessions, exMap, allMeas, todayRec, nut, nutTargets, todayMeals] = await Promise.all([
    db.getAll('weights'), db.getAll('sessions'), exerciseMap(), db.getAll('measurements'), db.getByDate('recovery', t), nutritionForDate(t), db.getSetting('nutritionTargets', null), db.getByDate('meals', t),
  ]);
  const rec = todayRec[0] || null;
  const show = await getHomeLayout();
  const size = sizeDue(allMeas, await getSizeInterval(), t); // 最後の測定から設定の日数以内は「済」

  // 入力の動作（今日の達成状況のボタン）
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
      <button type="button" class="hsp-add" aria-label="${v.name}を${STEP}g追加"><span class="hsp-n">${v.name}</span><b class="hsp-g" aria-live="polite"></b><span class="hsp-t"></span><span class="progress hsp-bar"><div></div></span><span class="hsp-s"></span><span class="hsp-p">＋${STEP}g</span></button>
      <button type="button" class="btn btn-sm hsp-sub" aria-label="${v.name}を${STEP}g戻す">−${STEP}g 戻す</button></div>`).join('')}</div>
    <button type="button" class="btn btn-sm btn-ghost hsp-edit">目標を変更</button></div>`);
  let targets = await getTargets();
  const showSupp = (meals) => {
    const g = quickTotals(meals);
    supp.querySelectorAll('.hsp').forEach((el) => {
      const v = g[el.dataset.k];
      el.classList.toggle('on', v > 0);
      el.querySelector('.hsp-g').innerHTML = v > 0 ? `<small>今日</small>${v}<small>g</small>` : '<small>今日は未記録</small>';
      el.querySelector('.hsp-sub').disabled = !(v > 0);
      const tg = targets[el.dataset.k], st = targetState(v, tg);
      el.querySelector('.hsp-t').textContent = targetText(tg);
      el.querySelector('.hsp-bar').hidden = !st;
      el.querySelector('.hsp-bar > div').style.width = `${st?.pct || 0}%`;
      el.querySelector('.hsp-s').textContent = st?.text || '';
      el.querySelector('.hsp-s').className = `hsp-s ${st?.cls || ''}`;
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
  supp.querySelector('.hsp-edit').onclick = async () => {
    if (await suppTargetForm(targets)) { targets = await getTargets(); showSupp(await db.getByDate('meals', t)); }
  };
  c.appendChild(supp);

  // ① あいさつ・今日の達成状況（最重要。未完了をタップすると入力へ）
  const hr = dayHour();
  const hello = hr < 11 ? 'おはよう' : hr < 18 ? 'お疲れさま' : 'こんばんは';
  const checks = [
    ['weight', '⚖', '体重', weights.some((w) => w.date === t)],
    ['training', '🏋', '筋トレ', sessions.some((s) => s.date === today() && (s.entries || []).length)],
    show.meal && ['meal', '🍚', '食事', todayMeals.some((m) => !isQuick(m))], // プロテイン・マルトだけの日は「食事」を済にしない
    show.sleep && ['sleep', '☾', '睡眠・体調', !!rec],
    ['size', '📏', '身体測定', size.done],
  ].filter(Boolean);
  const done = checks.filter((x) => x[3]).length;
  const pct = Math.round((done / checks.length) * 100);
  const top = h(`<div class="card full home-today">
    <div class="ht-hello"><h1>${hello}。今日も進化しよう。</h1><p>${jpDateFull(t)}・言い訳より行動。昨日より成長。</p></div>
    <div class="ht-score"><span>今日の達成状況</span><b>${done}<small> / ${checks.length}</small></b><em>${pct}%</em></div>
    <div class="progress ht-bar"><div style="width:${pct}%"></div></div>
    <div class="checks ht-checks" style="grid-template-columns:repeat(${checks.length},minmax(0,1fr))">${checks.map(([k, ic, l, d]) => `<button type="button" class="check ${d ? 'done' : ''}" data-a="${k}"><span class="ic">${ic}</span><span class="cl">${l}</span><span class="cs">${d ? '✓ 済' : '記録する'}</span></button>`).join('')}</div>
    <div class="ht-size small muted"><span>身体測定は${size.days}日ごと。${!size.last ? '測定するとその日から数えます。' : size.done ? `次回は${jpDate(size.next)}。` : `前回は${jpDate(size.last)}。${size.late ? `予定日を${size.late}日過ぎています。` : '今日が測定日です。'}`}</span><button type="button" class="btn btn-sm btn-ghost">間隔を変更</button></div></div>`);
  top.querySelector('.ht-size button').onclick = async () => { if (await sizeIntervalForm()) rerender(); };
  top.querySelectorAll('[data-a]').forEach((b) => { b.onclick = () => act[b.dataset.a](); });
  c.appendChild(top);

  // 今日の学び（1日1つ。図・イラスト付き。本人指定で、ホームでそのまま学べるようにする）
  if (show.learn) c.appendChild(await homeLearnCard());

  // ② 今日の予定（時間順。筋トレメニューは予定の中に簡潔に）
  const tc = await todayCards({ compact: true, summary: true, embed: true });
  // 面談・アプリの予定・Taska の予定はこの1枚にまとめる（活動の集計・履歴は時間管理「記録」）
  const sc = await todayPlanCard(rerender, { menuEl: show.menu ? tc.menu : null, home: true, showFlow: show.flow, showSleep: show.sleep });
  c.appendChild(sc.card);

  // ③ 今日の記録（1行ずつ。体重は⑤の「身体」だけに出す）
  const row = (href, label, value, sub) => h(`<a class="hc-row" href="${href}"><span class="hc-l">${label}</span><span class="hc-v"><b>${value}</b>${sub ? `<small>${sub}</small>` : ''}</span><span class="hd-go">›</span></a>`);
  const L = sc.life;
  const cond = h('<div class="card full home-cond"><h2><span>今日の記録</span></h2></div>');
  if (show.sleep) cond.appendChild(row('#recovery', '睡眠', rec?.sleepMin != null ? hm(rec.sleepMin) : '<span class="muted">未記録</span>',
    [rec?.bedTime && rec?.wakeTime ? `${dayClock(rec.bedTime)}→${dayClock(rec.wakeTime)}` : rec?.wakeTime ? `起床 ${dayClock(rec.wakeTime)}` : `基本の起床 ${esc(L.wake)}`,
      rec ? `疲労 ${rec.fatigue ?? '—'}・意欲 ${rec.motivation ?? '—'}・体調 ${rec.condition ?? '—'}` : ''].filter(Boolean).join('<br>')));
  const est = nutTargets?.estimated ? ' <span class="badge badge-est">推定</span>' : '';
  const mealRow = (n) => row('#meals', '食事', n ? `${Math.round(n.kcal).toLocaleString()}kcal` : '<span class="muted">未記録</span>',
    [n ? `タンパク質 ${fmt(n.protein, 'g', 0)}・${n.count}件` : '', nutTargets?.kcal || nutTargets?.p ? `目標 ${[nutTargets.kcal ? `${Number(nutTargets.kcal).toLocaleString()}kcal` : '', nutTargets.p ? `${nutTargets.p}g` : ''].filter(Boolean).join('・')}${est}` : ''].filter(Boolean).join('<br>'));
  if (show.meal) { mealEl = mealRow(nut); cond.appendChild(mealEl); }
  const refreshMeal = async () => { const next = mealRow(await nutritionForDate(t)); mealEl.replaceWith(next); mealEl = next; };
  if (mealEl) await refreshMeal(); // 読み込み中にタップされた分も入れる
  // 最新の自己ベスト（最大重量を最後に更新した種目）
  let latestPB = null;
  for (const id of new Set(sessions.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)))) {
    const pb = personalBest(sessions, id);
    if (pb && (!latestPB || pb.maxWeightDate > latestPB.pb.maxWeightDate)) latestPB = { pb, ex: exMap[id] };
  }
  if (latestPB) cond.appendChild(row('#achievements', '自己ベスト', latestPB.pb.maxWeight ? `${latestPB.pb.maxWeight}kg × ${latestPB.pb.repsAtMax}回` : `${latestPB.pb.repsAtMax}回（自重）`, `${esc(latestPB.ex?.name || '種目')}・${jpDate(latestPB.pb.maxWeightDate)}`));
  if (show.cond && cond.querySelector('.hc-row')) c.appendChild(cond);
  if (show.sore) c.appendChild(soreFold(tc.sore, 'home-sore'));

  // ④ トレーナー（要点だけ。詳しい評価はコーチ画面）
  // 昨日・今日の切替でカードが作り直されてもリンクが残るよう、カードの外に置く
  tw = h('<div class="full home-trainer-wrap"><div class="ht-card"></div></div>');
  const fillTrainer = async () => {
    const dc = await dailyCard(await loadTrainerContext(), t, { compact: true, hide: { meal: !show.meal, sleep: !show.sleep } });
    dc.classList.add('home-trainer');
    tw.querySelector('.ht-card').replaceChildren(dc);
  };
  if (show.trainer) {
    await fillTrainer();
    tw.appendChild(h('<div class="row home-trainer-links"><a class="btn btn-sm" href="#coach?tab=eval">評価の詳細 ›</a><a class="btn btn-sm" href="#coach?tab=chat">コーチに相談 ›</a></div>'));
    c.appendChild(tw);
  }

  // ⑤ 現在地（分野ごとの要点）
  const dom = await domainSummary(show);
  if (dom) c.appendChild(dom);

  const cfg = h('<button type="button" class="btn btn-ghost btn-block home-cfg">ホームに出す項目を選ぶ</button>');
  cfg.onclick = async () => { if (await homeLayoutForm()) rerender(); };
  c.appendChild(cfg);
}

function renderAgain(c) { c.innerHTML = ''; renderHome(c); }
