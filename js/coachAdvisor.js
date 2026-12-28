// 専属トレーナーの総合分析（v0.8.0）— 記録から「足りないこと・改善すべきこと」を先回りで見つける
// ・ルールベース（AIなし）。判定に使うのはアプリに保存された記録だけ。記録がない項目は「データなし」と返し、断定しない。
// ・推定値（ご飯・プロテイン・時間の見積り）は「推定」と明記する。
// ・本人方針：余力1〜2回（2026-12-15）／週4回 土 下半身・日 上半身・火 押す日・水 引く日、脚は週1回／目標日に合わせた増量／睡眠を削らない／休んだ分を翌日に詰め込まない。
import { addDays, weekStart, jpDate, avg } from './util.js';
import { lastRecord, suggestNext } from './data.js';
import { setsByPart, plannedSetsByPart, planDay, isTrainingDay, menuChoices, DOW_JP, WEEK_ORDER, dowOf, itemName, REST_TEXT, plannedMinutes } from './plan.js';
import { loadLifeData, daySchedule, weekSummary, hm, hShort } from './life.js';
import { dayNutrition } from './trainer.js';

const B = (text, link) => (link ? { text, link } : { text });
const r1 = (n) => Math.round(n * 10) / 10;
const sgn = (n, d = 1) => `${n >= 0 ? '+' : '−'}${Math.abs(n).toFixed(d)}`;
export const PART_WORDS = { 肩: /肩|三角筋|サイドレイズ|ショルダー/, 胸: /胸|胸板|大胸筋|ベンチ|チェスト/, 腕: /腕|二頭|三頭|力こぶ|上腕|カール|プレスダウン|プッシュダウン/, 背中: /背中|広背筋|逆三角|ラット|ロー/ };
const PART_MAP = { 肩: ['肩'], 胸: ['胸'], 腕: ['二頭筋', '三頭筋'], 背中: ['背中'] };
const MEASURE = { 肩: [['shoulderWidth', '肩幅']], 胸: [['chest', '胸囲']], 腕: [['armL', '上腕（左）'], ['armR', '上腕（右）']], 背中: [['chest', '胸囲（背中の厚みも反映）']] };
const PART_TIPS = {
  肩: ['横幅はサイドレイズ（中部）で作る。反動を使わず、肘から上げて肩より上に上げすぎない。', '後部はリアデルトフライ。後ろの丸みが横から見た厚みになる。', 'ショルダープレスは重量を伸ばす種目。フォームが崩れたらそのセットは終了。'],
  胸: ['厚みはベンチプレスとチェストプレスの重量の伸びで作る。肩甲骨を寄せて下げ、胸で受ける。', '上部はインクライン系。鎖骨の下が盛り上がると胸板が厚く見える。', 'フライはストレッチを感じる位置まで開く。重量より可動域。'],
  腕: ['二頭はカールで肘を固定、反動なし。下ろす時もゆっくり。', '三頭は腕の太さの約2/3。プレスダウンで肘を脇に固定して伸ばし切る。', '胸・肩のプレス系で三頭、背中のロー・プルダウンで二頭にも間接的に効いている。'],
  背中: ['広がりはラットプルダウン。胸を張って肘を下に引く（腕で引かない）。', '厚みはローマシン・Tバーロー。肩甲骨を寄せ切って1秒止める。', '背中は効いている感覚が分かりにくい。軽めで「どこに効いているか」を確認してから重量を上げる。'],
};

// ---------- データ集計 ----------
function weightTrend(ctx, t) {
  const ws = ctx.weights;
  const latest = ws[ws.length - 1] || null;
  const inR = (a, b) => ws.filter((w) => w.date > a && w.date <= b).map((w) => w.weight);
  const last7 = inR(addDays(t, -7), t), prev7 = inR(addDays(t, -14), addDays(t, -7));
  const a7 = last7.length >= 3 ? avg(last7) : null, p7 = prev7.length >= 3 ? avg(prev7) : null;
  return { latest, a7, p7, n7: last7.length, np7: prev7.length, wk: a7 != null && p7 != null ? a7 - p7 : null, daysSince: latest ? Math.round((new Date(t) - new Date(latest.date)) / 86400000) : null };
}
function nutritionTrend(ctx, t, days = 7) {
  const list = [];
  for (let i = 1; i <= days; i++) { const dt = addDays(t, -i); const n = dayNutrition(ctx.mealsBy[dt] || []); if (n && ctx.complete[dt]) list.push({ date: dt, ...n }); }
  const all = [];
  for (let i = 0; i <= days; i++) { const dt = addDays(t, -i); const n = dayNutrition(ctx.mealsBy[dt] || []); if (n) all.push({ date: dt, ...n }); }
  return { complete: list, any: all, kcal: avg(list.map((x) => x.kcal)), p: avg(list.map((x) => x.p)), rice: avg(list.map((x) => x.riceGo)), shakes: avg(list.map((x) => x.proteinTimes)) };
}
function sleepTrend(ctx, t, days = 7) {
  const list = [];
  for (let i = 0; i < days; i++) { const r = ctx.recoveryBy[addDays(t, -i)]; if (r && r.sleepMin != null) list.push(r); }
  return { n: list.length, avg: list.length ? Math.round(avg(list.map((r) => r.sleepMin))) : null, short: list.filter((r) => r.sleepMin <= 330).length, list };
}
// 種目ごとの伸び（直近の記録と、その前の記録を比べる）
export function exerciseProgress(ctx, exId, t) {
  const ss = ctx.sessions.filter((s) => s.date <= t && (s.entries || []).some((e) => e.exerciseId === exId && (e.sets || []).some((x) => Number(x.reps) > 0)))
    .sort((a, b) => a.date.localeCompare(b.date));
  const pts = ss.map((s) => {
    const sets = s.entries.filter((e) => e.exerciseId === exId).flatMap((e) => e.sets).filter((x) => Number(x.reps) > 0);
    const top = Math.max(...sets.map((x) => Number(x.weight) || 0));
    return { date: s.date, top, topReps: Math.max(...sets.filter((x) => (Number(x.weight) || 0) === top).map((x) => Number(x.reps))), reps: sets.reduce((a, x) => a + Number(x.reps), 0), sets };
  });
  if (!pts.length) return { n: 0 };
  const last = pts[pts.length - 1], prev = pts[pts.length - 2] || null;
  const better = (a, b) => a.top > b.top || (a.top === b.top && a.topReps > b.topReps);
  let stall = 0; for (let i = pts.length - 1; i > 0; i--) { if (better(pts[i], pts[i - 1])) break; stall++; }
  return { n: pts.length, last, prev, first: pts[0], up: prev ? better(last, prev) : null, down: prev ? (last.top < prev.top || (last.top === prev.top && last.reps < prev.reps)) : null, stall };
}
const mainItems = (plan) => [...new Map(WEEK_ORDER.flatMap((d) => (plan.days[d]?.items || [])).map((i) => [i.exerciseId, i])).values()];

// ---------- 総合診断 ----------
// 戻り値：findings [{ area, level: 'high'|'mid'|'info'|'nodata', title, fact, action, ask? }]
export async function diagnose(d) {
  const { ctx, plan, t } = d;
  const life = await loadLifeData();
  const f = [];
  const add = (x) => f.push(x);
  // 安全
  const r = d.rec;
  if (r?.sick || r?.condition === 1) add({ area: '体調', level: 'high', title: '体調不良の記録あり', fact: '今日の体調が「悪い」と記録されている。', action: '今日はトレーニングしない。食べられる物を食べて早く寝る。' });
  if (r?.pain) add({ area: '痛み', level: 'high', title: '痛みの記録あり', fact: `痛む部位：${(r.painParts || []).join('・') || '未入力'}`, action: '痛む動きの種目は中止。続く・腫れる・しびれる時は整形外科へ。' });
  // 体重
  const wt = weightTrend(ctx, t);
    if (!wt.latest) add({ area: '体重', level: 'nodata', title: '体重の記録がない', fact: '体重の実測記録が0件。', action: '毎朝、起きてトイレの後に測る。', ask: '最近の体重は何kg？' });
  else {
    if (wt.daysSince >= 3) add({ area: '体重', level: 'mid', title: `体重を${wt.daysSince}日測っていない`, fact: `最新 ${wt.latest.weight.toFixed(1)}kg（${jpDate(wt.latest.date)}）。`, action: '毎朝測る。週平均で判断するので1日の増減は気にしない。' });
    if (wt.wk == null) add({ area: '体重', level: 'nodata', title: '増量ペースはまだ判定できない', fact: `直近7日 ${wt.n7}回・その前の7日 ${wt.np7}回の記録（各3回以上で判定）。`, action: '毎朝測れば来週から週単位で判定できる。' });
    else if (wt.wk < 0.1) add({ area: '体重', level: 'high', title: '体重が2週間ほぼ増えていない', fact: `7日平均 ${wt.p7.toFixed(2)}kg → ${wt.a7.toFixed(2)}kg（${sgn(wt.wk, 2)}kg/週）。`, action: '食べる量を1日あたり約+300kcal増やす（ご飯+0.5〜1合、または牛乳・おにぎり1つ）。1週間続けて変化を見る。', ask: '最近の食事量は前より増えている？' });
    else if (wt.wk > 1.2) add({ area: '体重', level: 'mid', title: '増え方が速い', fact: `週${sgn(wt.wk, 2)}kg。`, action: 'ウエストを測って脂肪ばかり増えていないか確認。急に増やした間食があれば少し戻す。' });
    else add({ area: '体重', level: 'info', title: '体重は増えている', fact: `7日平均 ${sgn(wt.wk, 2)}kg/週（${wt.a7.toFixed(2)}kg）。`, action: 'このペースを維持。' });
  }
  // 食事
  const nt = nutritionTrend(ctx, t);
  const tg = d.day.items || {};
  const kT = tg.kcal?.target || ctx.targets?.kcal || null, pT = tg.protein?.target || ctx.targets?.p || null;
  if (!nt.any.length) add({ area: '食事', level: 'nodata', title: '食事の記録がない', fact: '直近7日の食事記録が0件。', action: 'ご飯の合数とプロテインの回数だけでも記録する（細かくなくていい）。', ask: '1日に何回、どのくらい食べている？' });
  else if (!nt.complete.length) add({ area: '食事', level: 'nodata', title: '1日分そろった食事記録がない', fact: `記録はあるが「記録完了」の日が0日（${nt.any.length}日分の記録）。`, action: '食べ終わったら「記録完了」を押す。押した日だけ1日の合計として判定する。' });
  else {
    if (pT && nt.p != null && nt.p < pT * 0.9) add({ area: '食事', level: 'high', title: 'タンパク質が足りない', fact: `直近${nt.complete.length}日の平均 ${Math.round(nt.p)}g ／ 目標 ${Math.round(pT)}g（約${Math.round(pT - nt.p)}g不足）。`, action: `プロテインを1日${ctx.habits?.proteinTimes || 3}回守る（1杯 約20g・推定）。足りない分は卵2個（約12g）・納豆（約8g）・サラダチキン（約20g）を1品足す（推定）。` });
    if (kT && nt.kcal != null && nt.kcal < kT * 0.9) add({ area: '食事', level: 'high', title: 'カロリーが足りない', fact: `直近${nt.complete.length}日の平均 ${Math.round(nt.kcal)}kcal ／ 目標 ${Math.round(kT)}kcal。`, action: `差は約${Math.round(kT - nt.kcal)}kcal。ご飯をあと${Math.max(1, Math.round((kT - nt.kcal) / 515 * 2) / 2)}合（1合 約515kcal・推定）か、休憩中におにぎり・パン・牛乳を足す。` });
    if (ctx.habits?.riceMin && nt.rice != null && nt.rice < ctx.habits.riceMin) add({ area: '食事', level: 'mid', title: 'ご飯の量が目安に届いていない', fact: `平均 ${r1(nt.rice)}合 ／ 目安 ${ctx.habits.riceMin}〜${ctx.habits.riceMax}合。`, action: '朝・休憩・帰宅後の3回に分けると届きやすい。' });
  }
  // 睡眠
  const sl = sleepTrend(ctx, t);
  if (!sl.n) add({ area: '睡眠', level: 'nodata', title: '睡眠の記録がない', fact: '直近7日の睡眠記録が0件。', action: '就寝と起床の時刻だけ記録する。', ask: '最近は何時に寝て何時に起きている？' });
  else if (sl.avg < 360) add({ area: '睡眠', level: 'high', title: '睡眠が足りない', fact: `直近${sl.n}日の平均 ${hm(sl.avg)}（5時間30分以下が${sl.short}日）。`, action: '23時以降の事業作業を30分短くして就寝を早める。1:30就寝の翌朝は筋トレを休養にする（翌日に詰め込まない）。' });
  else if (sl.short) add({ area: '睡眠', level: 'mid', title: '短い睡眠の日がある', fact: `直近${sl.n}日で5時間30分以下が${sl.short}日（平均 ${hm(sl.avg)}）。`, action: '遅くなった翌日は早く寝て取り戻す。' });
  // 筋トレ頻度
  const ws = weekSummary(life, plan, t, t);
  const prevWs = weekSummary(life, plan, addDays(weekStart(t), -7), t);
  if (prevWs.trainedCount < 4 && weekStart(t) > (plan.adoptedAt || t) && addDays(weekStart(t), -7) >= weekStart(plan.adoptedAt || t)) add({ area: '筋トレ', level: 'mid', title: '先週の筋トレが週4回に届いていない', fact: `先週 ${prevWs.trainedCount}回（目標 週4回）。`, action: '休んだ分を翌日に詰め込まず、今週は土・日・火・水の4回を確実にやる。' });
  // 部位のトレーニング量（計画開始から7日以上たってから。直近14日 実績 vs 計画）
  const from = [addDays(t, -13), plan.adoptedAt || t].sort().pop();
  const spanDays = Math.round((new Date(t) - new Date(from)) / 86400000) + 1;
  const recent = ctx.sessions.filter((s) => s.date >= from && s.date <= t);
  const actual = setsByPart(recent, ctx.exMap);
  const planned = plannedSetsByPart(plan, ctx.exMap, { includeOptional: ws.mode === 5 });
  if (spanDays >= 7) {
    const low = [];
    for (const [label, keys] of Object.entries(PART_MAP)) {
      const a = keys.reduce((x, k) => x + (actual[k]?.direct || 0), 0), p = Math.round(keys.reduce((x, k) => x + (planned[k]?.direct || 0), 0) * spanDays / 7);
      if (p && a < p * 0.6) low.push({ label, a, p, days: WEEK_ORDER.filter((x) => (plan.days[x]?.items || []).some((i) => keys.includes(ctx.exMap[i.exerciseId]?.part || i.part))).map((x) => DOW_JP[x]).join('・') });
    }
    if (low.length) add({ area: '部位', level: low.some((x) => x.label === '肩') ? 'high' : 'mid', title: `${low.map((x) => x.label).join('・')}のセット数が計画より少ない`, fact: low.map((x) => `${x.label} ${x.a}/${x.p}セット`).join('・') + `（直近${spanDays}日）`, action: low.map((x) => `${x.label}の日（${x.days}）`).join('、') + 'を飛ばさない。セットを途中で切り上げない。' });
  }
  // 筋力の停滞
  const stalls = [], ups = [], ready = [];
  for (const it of mainItems(plan)) {
    const pr = exerciseProgress(ctx, it.exerciseId, t);
    const atTop = pr.n && pr.last.sets.filter((x) => (Number(x.weight) || 0) === pr.last.top).length >= it.sets && pr.last.sets.filter((x) => (Number(x.weight) || 0) === pr.last.top).every((x) => Number(x.reps) >= it.repHi);
    if (atTop && pr.last.top > 0) { ready.push(`${itemName(it, ctx.exMap)}（${pr.last.top}kg×${it.repHi}回を全セット達成）`); continue; }
    if (pr.n >= 3 && pr.stall >= 2) stalls.push(`${itemName(it, ctx.exMap)}（${pr.stall}回連続で伸びなし・${pr.last.top}kg×${pr.last.topReps}回）`);
    if (pr.n >= 2 && pr.last.top > pr.first.top) ups.push(itemName(it, ctx.exMap));
  }
  if (ready.length) add({ area: '筋力', level: 'mid', title: '重量を上げる時期の種目がある', fact: ready.join('、'), action: '次回はその種目を最小単位（バーベル・マシン2.5kg前後、ダンベル1〜2kg）で上げる。フォームが崩れたら元の重量に戻す。' });
  if (stalls.length) add({ area: '筋力', level: 'mid', title: '伸びていない種目がある', fact: stalls.join('、'), action: 'フォーム（可動域・反動）、休憩時間（大きい種目2〜3分）、睡眠と食事を確認。3回続けて伸びなければ重量を5〜10%下げて回数から作り直す。' });
  if (wt.wk != null && wt.wk >= 0.2 && ctx.sessions.length >= 6 && !ups.length) add({ area: '筋力', level: 'mid', title: '体重は増えているが重量が伸びていない', fact: `体重 ${sgn(wt.wk, 2)}kg/週、主要種目の最大重量は開始時から据え置き。`, action: '目標回数の上限に全セット届いたら重量を上げる、を守る。食事は今の量を維持し、タンパク質を落とさない。' });
  // 事業と睡眠
  if (sl.n && sl.avg < 360 && ws.bizMin > ws.bizTarget * 0.8) add({ area: '生活', level: 'mid', title: '事業作業が睡眠を削っている可能性', fact: `今週の事業 ${hShort(ws.bizMin)}・睡眠平均 ${hm(sl.avg)}。`, action: '夜の作業を朝へ移す（筋トレのない朝は7:05〜8:55）。週21時間は平均の目安で、睡眠より優先しない。' });
  const order = { high: 0, mid: 1, nodata: 2, info: 3 };
  f.sort((a, b) => order[a.level] - order[b.level]);
  return { findings: f, wt, nt, sl, ws, life, ups, stalls, ready, actual, planned };
}

// ---------- 回答（結論 → 現状分析 → 必要なこと → 改善方法 → 優先順位 → 次の行動） ----------
export async function ansOverall(d, { focus = null, lead = null } = {}) {
  const g = await diagnose(d);
  let list = g.findings;
  if (focus) list = list.filter((x) => focus.includes(x.area));
  const probs = list.filter((x) => x.level === 'high' || x.level === 'mid');
  const nodata = list.filter((x) => x.level === 'nodata');
  const good = list.filter((x) => x.level === 'info');
  const out = [];
  if (lead) out.push(B(`【結論】${lead(g)}`)); else out.push(B(`【結論】${probs.length ? `今いちばん必要なのは「${probs[0].title.replace(/がある$|がない$/, (m) => m)}」への対処。${probs.length > 1 ? `ほかに${probs.length - 1}つ改善点がある。` : ''}` : nodata.length ? '記録が足りず、判断できない項目がある。まず記録をそろえる。' : '大きな問題は見当たらない。今のやり方を続ければいい。'}`));
  const facts = [...probs, ...good].slice(0, 6).map((x) => `・${x.area}：${x.fact}`);
  if (g.wt.latest) facts.unshift(`・現在 ${g.wt.latest.weight.toFixed(1)}kg（${jpDate(g.wt.latest.date)}・実測）→ 60kgまで あと${Math.max(0, 60 - g.wt.latest.weight).toFixed(1)}kg、70kgまで あと${Math.max(0, 70 - g.wt.latest.weight).toFixed(1)}kg`);
  facts.push(`・今週の筋トレ ${g.ws.trainedCount}回（週${g.ws.mode}回の設定）・事業 ${hShort(g.ws.bizMin)}／${hShort(g.ws.bizTarget)}`);
  out.push(B(`【現状分析】記録から\n${facts.join('\n')}${nodata.length ? `\n・データなし：${nodata.map((x) => x.area).join('・')}（判定していない）` : ''}`));
  if (probs.length) {
    out.push(B(`【必要なこと・改善方法】\n${probs.slice(0, 4).map((x, i) => `${i + 1}. ${x.title}\n　→ ${x.action}`).join('\n')}`));
    out.push(B(`【優先順位】${probs.slice(0, 3).map((x, i) => `${i + 1}位 ${x.area}`).join('／')}${probs.some((x) => x.area === '睡眠') ? '\n睡眠は削らない。足りない時は筋トレより回復が先。' : ''}`));
  }
  const next = [];
  const sch = daySchedule(g.life, d.plan, d.tt);
  if (sch.train && !d.started) next.push(`今日の「${sch.pd.title}」をやる（あと1〜2回残す・フォームが崩れたら終了）`);
  else if (!sch.train) next.push(`今日の筋トレは${sch.trainWhy || '休養'}。休んだ分は詰め込まない`);
  if (probs[0]) next.push(probs[0].action.split('。')[0]);
  if (nodata[0]) next.push(nodata[0].action.split('。')[0]);
  out.push(B(`【次の行動（今日から）】\n${[...new Set(next)].slice(0, 3).map((x) => '・' + x).join('\n')}`));
  const ask = [...probs, ...nodata].find((x) => x.ask);
  if (ask) out.push(B(`ひとつ確認したい：${ask.ask}`));
  return out;
}

// 部位を大きくするには
export function ansPart(d, label, g) {
  const { ctx, plan } = d;
  const keys = PART_MAP[label];
  const days = WEEK_ORDER.filter((x) => (plan.days[x]?.items || []).some((i) => keys.includes(ctx.exMap[i.exerciseId]?.part || i.part)));
  const items = mainItems(plan).filter((i) => keys.includes(ctx.exMap[i.exerciseId]?.part || i.part));
  const pW = keys.reduce((x, k) => x + (g.planned[k]?.direct || 0), 0), pI = keys.reduce((x, k) => x + (g.planned[k]?.indirect || 0), 0);
  const aW = keys.reduce((x, k) => x + (g.actual[k]?.direct || 0), 0);
  const prog = items.map((i) => ({ i, p: exerciseProgress(ctx, i.exerciseId, d.tt) }));
  const recorded = prog.filter((x) => x.p.n);
  const out = [];
  out.push(B(`【結論】${label}は${label === '肩' ? '優先順位1位' : label === '胸' ? '優先順位2位' : label === '腕' ? '優先順位3位' : '優先順位4位'}。今のメニューで週${pW}セット（直接）${pI ? `＋間接${pI}` : ''}。量は筋肥大の目安（1部位 週10〜20セット前後・一般的な目安）の範囲${pW >= 10 ? 'に入っている' : 'に近い'}。増やすより「予定どおりやって、重量・回数を伸ばす」が先。`));
  out.push(B(`【今のメニューとの関係】${days.map((x) => `${DOW_JP[x]}（${plan.days[x].title}）`).join('・')}\n${items.map((i) => `・${itemName(i, ctx.exMap)} ${i.sets}×${i.repLo}〜${i.repHi}`).join('\n')}`));
  out.push(B(`【現状分析】${recorded.length ? recorded.map((x) => `・${itemName(x.i, ctx.exMap)}：最新 ${x.p.last.top}kg×${x.p.last.topReps}回（${jpDate(x.p.last.date)}）${x.p.n >= 2 ? `、初回 ${x.p.first.top}kg×${x.p.first.topReps}回から${x.p.last.top > x.p.first.top ? '重量アップ' : x.p.stall >= 2 ? `${x.p.stall}回伸びなし` : '維持'}` : '（記録1回）'}`).join('\n') : 'この部位の種目の記録がまだない。判断はできない。'}\n・直近14日の直接セット ${aW}（計画 ${pW * 2}）`));
  out.push(B(`【大きくするために】\n${PART_TIPS[label].map((x) => '・' + x).join('\n')}\n・どの部位も、体重が増えないと大きくならない。食事とセットで考える。`));
  const ms = MEASURE[label].map(([k, nm]) => { const m = ctx.measurements.filter((x) => x[k] != null); return m.length ? `${nm} ${m[m.length - 1][k]}cm（${jpDate(m[m.length - 1].date)}）${m.length >= 2 ? `・前回比 ${sgn(m[m.length - 1][k] - m[m.length - 2][k])}cm` : ''}` : `${nm} 未記録`; });
  let lr = '';
  if (label === '腕') { const m = ctx.measurements.filter((x) => x.armL != null && x.armR != null).pop(); if (m) lr = Math.abs(m.armL - m.armR) >= 1 ? `\n・左右差 ${Math.abs(m.armL - m.armR).toFixed(1)}cm。細い方から始め、回数を太い方に合わせる（ダンベル種目で）。` : '\n・左右差は1cm未満。問題なし。'; }
  out.push(B(`【成長の確認】2週間に1回、同じ条件で測る＋写真。\n${ms.map((x) => '・' + x).join('\n')}${lr}`, { href: '#body', label: '身体測定へ' }));
  out.push(B('【注意】フォームが崩れた回は数えない。関節が痛む種目は中止。あと1〜2回できる所（余力1〜2回）で止める。'));
  return out;
}

// 目標（月ごとの体重目標）までの計画
export function ansGoal(d, g) {
  const L = g.wt.latest;
  if (!L) return [B('【結論】体重の記録がないので計画を出せない。まず今の体重を測って記録しろ。', { href: '#body', label: '体重を記録' })];
  const goals = (d.goals || []).filter((x) => x.date).sort((a, b) => a.weight - b.weight);
  const base = g.wt.a7 ?? L.weight;
  const lines = goals.map((x) => {
    const left = x.weight - base; const weeks = Math.max(0.1, (new Date(x.date) - new Date(d.t)) / 604800000);
    return `・${x.weight}kg（${jpDate(x.date)}）：7日平均から あと${Math.max(0, left).toFixed(1)}kg・残り約${Math.round(weeks)}週 → 必要ペース 週${(Math.max(0, left) / weeks).toFixed(2)}kg`;
  });
  const out = [B(`【結論】現在 ${L.weight.toFixed(1)}kg（実測・${jpDate(L.date)}）${g.wt.a7 != null ? `、7日平均 ${g.wt.a7.toFixed(2)}kg` : ''}。60kgまで あと${Math.max(0, 60 - L.weight).toFixed(1)}kg、70kgまで あと${Math.max(0, 70 - L.weight).toFixed(1)}kg。`)];
  out.push(B(`【必要なペース】（計算値）\n${lines.join('\n') || '目標日が設定されていない'}`));
  if (g.wt.wk != null) {
    const wk = g.wt.wk;
    const eta60 = wk > 0.05 ? Math.ceil((60 - base) / wk) : null;
    out.push(B(`【今のペース】週${sgn(wk, 2)}kg（直近7日平均と前の7日平均の差）。${eta60 != null && 60 > base ? `このままなら60kgまで約${eta60}週（予測）。` : wk <= 0.05 ? '今のままでは目標日に届かない。食べる量を増やす必要がある。' : ''}`));
  } else out.push(B('【今のペース】まだ判定できない（直近7日とその前の7日にそれぞれ3回以上の体重記録が必要）。'));
  const months = [];
  const ahead = goals.filter((x) => x.date > d.t && x.weight > base).sort((a, b) => a.date.localeCompare(b.date));
  if (ahead.length) {
    // 計画値：今の7日平均→これからの各目標（目標日）を直線で結んだ月末の値
    const pts = [{ date: d.t, weight: base }, ...ahead];
    const plan = (date) => { const k = pts.findIndex((p) => p.date >= date), b = pts[k], a = pts[k - 1]; return a ? a.weight + (b.weight - a.weight) * ((new Date(date) - new Date(a.date)) / (new Date(b.date) - new Date(a.date))) : b.weight; };
    const last = pts[pts.length - 1].date;
    for (let [y, m] = d.t.split('-').map(Number); ; m === 12 ? (y++, m = 1) : m++) {
      const end = `${y}-${String(m).padStart(2, '0')}-${new Date(y, m, 0).getDate()}`;
      if (end > last) break;
      months.push(`・${m}月末 ${plan(end).toFixed(1)}kg`);
    }
    if (months.length) out.push(B(`【月ごとの目標】（計画値。予測ではない）\n${months.join('\n')}`));
  }
  out.push(B('【次の行動】毎朝体重を測る・米とプロテインの回数を守る・週単位で判定する。1日の増減では判断しない。急に増やしすぎ（週1.2kg超）ならウエストを確認する。'));
  return out;
}

// 時間内（計画の筋トレ枠）に収めるには（推定）
export function ansTime(d) {
  const p = d.adv.plan;
  if (!isTrainingDay(p)) return [B('【結論】今日は休養日。時間の調整は不要。')];
  const est = (i) => { const rest = i.rest === 'big' ? 2.5 : 1.5; return Math.round(i.sets * (0.75 + rest)); };
  const rows = (p.items || []).map((i, k) => ({ i, k, m: est(i) }));
  const total = rows.reduce((a, x) => a + x.m, 0);
  const out = [B(`【結論】今日の「${p.title}」は約${total}分（推定：1セット約45秒＋休憩${REST_TEXT.big.replace('休憩 ', '')}または${REST_TEXT.small.replace('休憩 ', '')}）。本番の枠は${p.time?.main || 48}分（ジム利用は最大60分）。${total <= (p.time?.main || 48) + 2 ? '休憩を守ってもほぼ収まる。' : '少し超える。'}`)];
  out.push(B(`【種目ごとの目安】\n${rows.map((x) => `・${itemName(x.i, d.ctx.exMap)} ${x.i.sets}セット → 約${x.m}分`).join('\n')}`));
  out.push(B(`【時間内に終わらない時】\n・削らない：メイン種目（最初の1〜2種目）と、必要な休憩・フォーム\n・調整する：最後の補助種目のセットを1つ減らす（例：${itemName(rows[rows.length - 1].i, d.ctx.exMap)}）\n・準備を速くする：次の種目のマシンを休憩中に確認しておく\n・休んだ種目を翌日に回さない`));
  return out;
}

// 短時間でやりたい：今日のメニューの残りから、指定の時間（なければ30分）に収まる短縮版を組む
// ・削る順番：補助種目のセット → 補助種目 → メイン種目の3セット目。メイン種目と休憩・フォーム・ウォームアップは削らない
// ・時間は推定（1セット約45秒＋休憩 大きな種目2.5分・補助1.5分）
export function minutesFromText(text) {
  const n = String(text).replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  const h = n.match(/(\d+(?:\.\d+)?)\s*時間/); const m = n.match(/(\d+)\s*分/);
  const v = (h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0);
  if (!v && /(1時間|一時間)/.test(n)) return 60;
  return v || null;
}
export function ansShort(d, minutes = null) {
  const p = d.adv.plan;
  if (d.rec && (d.rec.sick || d.rec.condition === 1)) return [B('【結論】今日は短時間でもやらない。体調不良の記録がある。回復が最優先だ。')];
  if (!isTrainingDay(p)) return [B(`【結論】今日は休息日（${p.purpose || '回復を優先'}）。短時間でもやらない。休んだ分を別の日に詰め込む必要もない。`), B('どうしても動きたいなら散歩か軽いストレッチまで。食事と睡眠は休むな。')];
  const est = (i, n) => n * (0.75 + (i.rest === 'big' ? 2.5 : 1.5));
  const left = d.items.filter((i) => i.left > 0);
  if (!left.length) return [B('【結論】今日のメニューはもう全部終わっている。追加はしない。あとは食べて寝ろ。')];
  const full = Math.round(left.reduce((a, i) => a + est(i, i.left), 0));
  const warm = d.started ? 0 : 5;
  const budget = Math.max(10, minutes || 30);
  const avail = budget - warm;
  if (full <= avail) return [B(`【結論】${budget}分あれば、今日の残り（約${full}分＋ウォームアップ${warm}分）は全部できる。削らずにやれ。`, { href: `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.tt)}`, label: 'このメニューで記録する' })];
  const pick = left.map((i) => ({ i, n: 0 }));
  let used = 0;
  const tryAdd = (x, upto) => { while (x.n < Math.min(upto, x.i.left) && used + est(x.i, 1) <= avail) { x.n++; used += est(x.i, 1); } };
  pick.filter((x) => x.i.rest === 'big').forEach((x) => tryAdd(x, 2)); // メイン種目は2セットずつ
  pick.filter((x) => x.i.rest !== 'big').forEach((x) => tryAdd(x, 1)); // 補助種目は1セットずつ
  pick.filter((x) => x.i.rest === 'big').forEach((x) => tryAdd(x, x.i.left)); // 余ればメインを元のセット数へ
  pick.filter((x) => x.i.rest !== 'big').forEach((x) => tryAdd(x, x.i.left));
  const doIt = pick.filter((x) => x.n > 0), cut = pick.filter((x) => x.n < x.i.left);
  if (!doIt.length) { const f = left[0]; return [B(`【結論】${budget}分ではウォームアップを入れると1セットも組めない。やるなら「${itemName(f, d.ctx.exMap)}」だけを2セット。時間を作れる日に回し、今日は食事と睡眠を優先しろ。`)]; }
  const sets = doIt.reduce((a, x) => a + x.n, 0), plannedSets = left.reduce((a, i) => a + i.left, 0);
  const out = [B(`【結論】${budget}分ならこれをやる（推定 約${Math.round(used)}分${warm ? `＋ウォームアップ${warm}分` : ''}、計画の${plannedSets}セット中${sets}セット）。\n${doIt.map((x) => `・${itemName(x.i, d.ctx.exMap)} ${x.n}セット×${x.i.repLo}〜${x.i.repHi}回（${REST_TEXT[x.i.rest] || ''}）${x.i.sug ? `\n　→ ${x.i.sug.text}` : x.i.startWeight ? `\n　→ 初回は${x.i.startWeight}kgから` : ''}`).join('\n')}`, { href: `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.tt)}`, label: 'このメニューで記録する' })];
  if (cut.length) out.push(B(`【今日は削る】\n${cut.map((x) => `・${itemName(x.i, d.ctx.exMap)}：${x.n ? `${x.i.left - x.n}セット減らす` : 'やらない'}`).join('\n')}\n削った分は翌日に詰め込まない。次の同じメニューの日に戻せばいい。`));
  out.push(B('【守ること】削るのはセット数と補助種目だけ。ウォームアップ・休憩・フォームは削らない（休憩を削ると回数が落ちて、結局記録が伸びない）。強度は計画どおり、あと1〜2回できる所（余力1〜2回）まで。記録は短縮した内容のまま正直に残せ。'));
  return out;
}

// 部位のトレーニングを今日やりたい
export function ansTrainPart(d, label) {
  const { plan, ctx, tt: t } = d;
  const keys = PART_MAP[label];
  const dow = dowOf(t);
  const cands = menuChoices(plan).filter((m) => m.items.some((i) => keys.includes(ctx.exMap[i.exerciseId]?.part || i.part)));
  // 曜日に合うメニュー（今日の予定がその部位を含めばそれ。胸は火＝胸・三頭、日＝ベンチ重点）
  const today = cands.find((m) => m.dow === dow);
  const pick = today || (label === '肩' ? cands.find((m) => m.dow === 4) : cands[0]);
  const lastPart = ctx.sessions.filter((s) => s.date < t && (s.entries || []).some((e) => keys.includes(ctx.exMap[e.exerciseId]?.part))).map((s) => s.date).sort().pop();
  const gap = lastPart ? Math.round((new Date(t) - new Date(lastPart)) / 86400000) : null;
  const out = [B(`【結論】${today ? `今日（${DOW_JP[dow]}）は予定どおり「${today.title}」。これをやる。` : `今日の予定は「${planDay(plan, t).title}」。${label}をやるなら基準は${DOW_JP[pick.dow]}曜の「${pick.title}」。`}`)];
  out.push(B(`${pick.title}：\n${pick.items.map((i) => `・${itemName(i, ctx.exMap)} ${i.sets}×${i.repLo}〜${i.repHi}（${REST_TEXT[i.rest] || ''}）`).join('\n')}`, { href: `#training?new=1&plan=1&menu=${pick.dow}`, label: 'このメニューで記録' }));
  if (!today) {
    out.push(B(`【メニューとの関係】${gap != null ? `最後に${label}をやったのは${gap}日前（${jpDate(lastPart)}）。` : `${label}の記録はまだない。`}${gap != null && gap < 2 ? '48時間たっていないので今日は休ませる。' : ''}予定外に入れると週の負荷と回復の順番が崩れる。入れ替えるなら、その週の${DOW_JP[pick.dow]}曜を代わりに休みにする（同じ部位を週に重ねない）。`));
    out.push(B('【注意】休んだ分を翌日に詰め込まない。予定の部位に他の部位を足すなら、時間内に収まる範囲で補助種目1つまで。'));
  }
  return out;
}

// 前回比較・成長
export function ansGrowth(d, { worried = false } = {}) {
  const { ctx, plan, tt: t } = d;
  const rows = mainItems(plan).map((i) => ({ i, p: exerciseProgress(ctx, i.exerciseId, t) })).filter((x) => x.p.n);
  if (!rows.length) return [B('【結論】筋トレの記録がまだないので、成長は判定できない。記録すれば前回比較を出す。', { href: '#training', label: '筋トレ記録へ' })];
  const up = rows.filter((x) => x.p.up), down = rows.filter((x) => x.p.down), flat = rows.filter((x) => x.p.n >= 2 && !x.p.up && !x.p.down);
  const parts = {};
  for (const x of up) { const pt = ctx.exMap[x.i.exerciseId]?.part || x.i.part; parts[pt] = (parts[pt] || 0) + 1; }
  const out = [B(`${worried ? '【記録】' : '【結論】'}前回より伸びた種目 ${up.length}・横ばい ${flat.length}・下がった ${down.length}（記録2回以上の種目）。${Object.keys(parts).length ? `伸びている部位：${Object.entries(parts).sort((a, b) => b[1] - a[1]).map(([k]) => k).join('・')}` : ''}`)];
  out.push(B(rows.map((x) => `・${itemName(x.i, ctx.exMap)}：${x.p.prev ? `${x.p.prev.top}kg×${x.p.prev.topReps} → ` : ''}${x.p.last.top}kg×${x.p.last.topReps}（${jpDate(x.p.last.date)}）${x.p.up ? ' ↑' : x.p.down ? ' ↓' : x.p.n === 1 ? ' 初回' : ' →'}`).join('\n')));
  if (worried) out.unshift(B(`【結論】${down.length ? `下がった種目：${down.map((x) => itemName(x.i, ctx.exMap)).join('・')}。` : '記録上、前回より下がった種目はない。'}1回減っただけなら問題ない。睡眠・疲労・食事でその日の力は変わる。2回続けて下がったら、休憩時間・睡眠・食事を確認し、重量を5〜10%下げて回数から作り直す。`));
  if (down.length) out.push(B('下がった種目は、その日の睡眠・疲労・食事を確認。1回の後退は問題ない。2回続いたら原因を探す。'));
  return out;
}

// 来週の調整
export async function ansNextWeek(d) {
  const g = await diagnose(d);
  const out = [];
  const sleepOk = g.sl.n >= 3 && g.sl.avg >= 360;
  out.push(B(`【結論】来週も週4回（土・日・火・水）。${!g.sl.n ? '睡眠の記録がないので、回復の判断ができない。睡眠を記録しろ。' : sleepOk ? `睡眠平均 ${hm(g.sl.avg)}で余裕がある。` : `睡眠平均 ${hm(g.sl.avg)}で余裕がない。疲れが残る日はセット数を減らす。`}`));
  const items = g.findings.filter((x) => x.level === 'high' || x.level === 'mid').slice(0, 3);
  if (items.length) out.push(B(`【来週の重点】\n${items.map((x) => `・${x.title} → ${x.action}`).join('\n')}`));
  if (g.stalls.length) out.push(B(`【種目】伸びていない：${g.stalls.join('、')}。フォームと休憩を見直し、同じ重量で回数から伸ばす。メニューは変えない（4〜6週の評価で判断）。`));
  out.push(B('【変えないこと】曜日の割り当て（土・日・火・水）・脚は週1回・余力1〜2回（フォームが崩れたら終了）・休んだ分を詰め込まない。'));
  return out;
}

// 寝るのが遅くなる日
export async function ansLateNight(d) {
  const life = await loadLifeData();
  const tm = daySchedule(life, d.plan, addDays(d.t, 1));
  return [
    B(`【結論】1:30就寝で7:00起床なら睡眠は5時間30分。翌朝の筋トレは原則休養にする。`),
    B(`【理由】睡眠不足の日は筋力が落ち、フォームも崩れやすい。睡眠を削ってまでトレーニングはしない。休んだメニューは翌日に詰め込まず、その週の次の予定日へ。`),
    B(`【今どうするか】面談を時間管理の「予定・タスク」に登録するか、その日の就寝予定を入れておけば、翌朝の予定が自動で休養になる。明日（${jpDate(tm.date)}）の予定：${tm.train ? `筋トレ「${tm.pd.title}」` : `筋トレ ${tm.trainWhy || '休養'}`}・事業 ${hm(tm.bizTarget)}。`, { href: '#schedule', label: '生活スケジュール' }),
    B('【注意】遅くなった翌日は事業作業も減らしていい。回復できる日は早めに寝る。'),
  ];
}

// 事業作業の状況
export async function ansBiz(d) {
  const life = await loadLifeData();
  const w = weekSummary(life, d.plan, d.t, d.t);
  const s = daySchedule(life, d.plan, d.t);
  return [B(`【結論】今週の事業作業は${hShort(w.bizMin)}／目標${hShort(w.bizTarget)}${w.periodDays < 7 ? `（期間内${w.periodDays}日で按分）` : ''}。今日は${hShort(s.actual.bizMin)}／${hShort(s.bizTarget)}。`),
    B(`${w.bizLeft ? `残り${hm(w.bizLeft)}。1日3時間は平均の目安で、毎日のノルマではない。` : '今週の目標は達成。'}本業の休憩は食事と休息に使う。睡眠を削って作業時間を作らない。`, { href: '#schedule', label: '事業作業を記録' })];
}

// 今日の食事のおすすめ（コンビニ・安い・外食）。値はすべて推定
export function ansFoodIdeas(d, text) {
  const out = [];
  const conv = /コンビニ/.test(text), cheap = /安|節約|コスパ/.test(text), out2 = /外食|牛丼|定食|ラーメン/.test(text), timing = /前|後|タイミング/.test(text);
  out.push(B('【結論】増量は「米を主食に量を確保」＋「1食ごとにタンパク質20g以上」。食べ続けられる物を選ぶ。'));
  if (conv || (!cheap && !out2)) out.push(B('【コンビニ】（推定値）\n・おにぎり2個 約360kcal・P約8g\n・サラダチキン 約110kcal・P約22g\n・ゆで卵2個 約150kcal・P約12g\n・牛乳500ml 約340kcal・P約17g\n・ギリシャヨーグルト 約100kcal・P約10g\n→ 休憩（15:30〜16:30）に「おにぎり2個＋サラダチキン」で約470kcal・P約30g'));
  if (cheap) out.push(B('【安く栄養を取る】（推定値）\n・米（家で炊く）1合 約515kcal\n・卵 1個 約75kcal・P約6g\n・納豆 1パック 約90kcal・P約8g\n・鶏むね肉100g 約110kcal・P約23g\n・プロテイン1杯 約110kcal・P約20g\n・牛乳・バナナ・オートミールで間食'));
  if (out2) out.push(B('【外食】牛丼は大盛り＋卵、定食はご飯大盛り＋肉か魚のメイン。ラーメン単品はタンパク質が少ないので、チャーシュー増しか卵を足す。'));
  if (timing) out.push(B('【トレーニング前後】朝の筋トレなら、起きてすぐバナナ・おにぎり1個（消化の軽い炭水化物）。終わったらプロテインと朝ご飯をしっかり。'));
  if (d.nut) out.push(B(`【今日の記録】${Math.round(d.nut.kcal || 0)}kcal・P${Math.round(d.nut.p || 0)}g（${d.nut.count}件${d.nut.estimated ? '・推定を含む' : ''}）。足りない分は上から選ぶ。`, { href: '#meals', label: '食事を記録' }));
  else out.push(B('【今日の記録】まだない。食べたら記録すれば、残りを計算して出す。', { href: '#meals', label: '食事を記録' }));
  return out;
}
