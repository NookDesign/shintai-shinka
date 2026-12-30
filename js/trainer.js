// 専属トレーナー — 判定エンジン（PHASE 7）
// 仕様：トレーナー判定ルール仕様書（2026-12-12）。
// ・判定は「記録された実績」だけで行う。未記録は未記録（0や未達成にしない）。
// ・しきい値は settings.trainerSettings（設定画面で変更可）。判定履歴に当時の設定を保存し、後から設定を変えても過去の判定は変わらない。
// ・evaluateDay / evaluateWeek は ctx（読み込み済みデータ）だけを使う純粋関数。DOMやDBに触れない。
import { addDays, parseDate, weekStart, avg, daysBetween, dayOf, dayClock } from './util.js';

export const DEFAULT_TRAINER_SETTINGS = {
  kcalAchievePct: 95, kcalMinPct: 85,          // カロリー：達成 / 最低ライン（%・推測）
  proteinTargetGPerKg: 2.0, proteinMinGPerKg: 1.6, // タンパク質 g/kg（Iraki 2019, Morton 2018）
  sleepTargetH: 7, sleepMinH: 6, sleepSafetyH: 5, // 夜の睡眠（6hは厚労省2023、7hと5hは推測）
  freqGapDays: 4,                              // 最後の筋トレから何日空いたら頻度不足（週2〜3回から逆算）
  stallCount: 3,                               // 停滞＝同じ種目で連続「維持以下」の回数（推測）
  paceMinPct: 85, paceMaxPct: 115,             // 週次：必要ペースに対する適正範囲（推測）
  paceCapKg: 1.2,                              // 週次：判定ペースの上限 kg/週（推測）
  evalHour: 23,                                // 当日分を確定表示する時刻（仕事終わり・仮定）
};
export const SETTING_LABELS = {
  kcalAchievePct: ['カロリー 達成ライン', '%'], kcalMinPct: ['カロリー 最低ライン', '%'],
  proteinTargetGPerKg: ['タンパク質 目標', 'g/kg'], proteinMinGPerKg: ['タンパク質 最低ライン', 'g/kg'],
  sleepTargetH: ['睡眠 目標（夜）', '時間'], sleepMinH: ['睡眠 最低ライン', '時間'], sleepSafetyH: ['睡眠 安全ルール発動', '時間未満'],
  freqGapDays: ['筋トレ 頻度不足の判定', '日以上空いたら'], stallCount: ['停滞の判定', '回連続'],
  paceMinPct: ['体重ペース 適正範囲（下限）', '%'], paceMaxPct: ['体重ペース 適正範囲（上限）', '%'], paceCapKg: ['体重ペース 上限', 'kg/週'],
  evalHour: ['当日の評価を確定する時刻', '時'],
};

export const STATUS_LABEL = { ok: '達成', min: '最低ライン', short: '不足', none: '未記録', pending: '集計中', over: '過剰' };
export const SCALE = {
  fatigue: ['なし', '少し', 'ふつう', '強い', '非常に強い'],
  soreness: ['なし', '少し', 'ふつう', '強い', '非常に強い'],
  condition: ['悪い', 'やや悪い', 'ふつう', '良い', 'とても良い'],
  motivation: ['低い', 'やや低い', 'ふつう', '高い', 'とても高い'],
};

// ---------- 小さな道具 ----------
const r0 = (n) => Math.round(n);
const r1 = (n) => Math.round(n * 10) / 10;
const sgn = (n, unit = '', d = 1) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${Math.abs(n).toFixed(d)}${unit}`;
const hm = (min) => `${Math.floor(min / 60)}時間${min % 60 ? `${Math.round(min % 60)}分` : ''}`;
// 日付から決まる（毎回変わらない）文面の選択
function pick(list, seed) { let x = 0; for (const ch of seed) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return list[x % list.length]; }

export function toMin(t) { if (!t) return null; const [h, m] = t.split(':').map(Number); return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null; }
// 就寝・起床から睡眠時間（分）。日付をまたぐ場合を考慮。
export function sleepMinutes(bed, wake) {
  const b = toMin(bed), w = toMin(wake);
  if (b === null || w === null) return null;
  let d = w - b; if (d <= 0) d += 1440;
  return d;
}
export function fromMin(min) { const m = ((min % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; }

// 1件の食事の栄養（簡単入力・詳細入力の両方）
function mealNut(m) {
  const src = m.mode === 'detail' ? (m.items || []) : [m];
  const t = { kcal: null, p: null, f: null, c: null, estimated: false };
  for (const it of src) {
    for (const k of ['kcal', 'p', 'f', 'c']) if (it[k] != null && Number.isFinite(Number(it[k]))) t[k] = (t[k] ?? 0) + Number(it[k]);
    if (it.source === 'estimate') t.estimated = true;
  }
  if (m.source === 'estimate') t.estimated = true;
  return t;
}
export function dayNutrition(meals) {
  if (!meals.length) return null;
  const t = { kcal: null, p: null, f: null, c: null, estimated: false, count: meals.length, riceGo: 0, proteinTimes: 0, p20Meals: 0 };
  for (const m of meals) {
    const n = mealNut(m);
    for (const k of ['kcal', 'p', 'f', 'c']) if (n[k] != null) t[k] = (t[k] ?? 0) + n[k];
    if (n.estimated) t.estimated = true;
    if ((n.p || 0) >= 20) t.p20Meals++;
    t.riceGo += m.mode === 'detail' ? (m.items || []).reduce((s, i) => s + (i.riceGo || 0), 0) : (m.riceGo || 0);
    if (m.proteinShake) t.proteinTimes++;
  }
  return t;
}

// ---------- データの束 ----------
// raw: { weights, meals, sessions, recovery, measurements, exercises, templates, settings:{...}, logs }
export function buildContext(raw, now = new Date()) {
  const by = (list) => { const o = {}; for (const x of list) (o[x.date] = o[x.date] || []).push(x); return o; };
  const ts = { ...DEFAULT_TRAINER_SETTINGS, ...(raw.settings.trainerSettings || {}) };
  const exMap = Object.fromEntries((raw.exercises || []).map((e) => [e.id, e]));
  const logs = Object.fromEntries((raw.logs || []).map((l) => [l.date, l]));
  return {
    now, weights: raw.weights, weightsBy: by(raw.weights), mealsBy: by(raw.meals), sessions: raw.sessions, sessionsBy: by(raw.sessions),
    recoveryBy: Object.fromEntries(raw.recovery.map((r) => [r.date, r])), measurements: raw.measurements || [], exMap, templates: raw.templates || [],
    targets: raw.settings.nutritionTargets || null, complete: raw.settings.mealDayComplete || {}, habits: raw.settings.mealHabitTargets || { riceMin: 4, riceMax: 5, proteinTimes: 3 },
    goals: (raw.settings.goals || []).slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')),
    profile: raw.settings.profile || {}, ts, logs, plan: raw.settings.trainingPlan || null,
  };
}
export const settingsFor = (ctx, date) => ({ ...ctx.ts, ...(ctx.logs[date]?.settings || {}) });

// 日付Dまでの7日間（D-6〜D）の平均体重。4日以上の記録が必要（仕様2章）。
export function weightAvg7(ctx, date) {
  const vals = [];
  for (let i = 0; i < 7; i++) { const w = ctx.weightsBy[addDays(date, -i)]; if (w && w.length) vals.push(w[0].weight); }
  return vals.length >= 4 ? { avg: avg(vals), n: vals.length } : { avg: null, n: vals.length };
}
function latestWeightOn(ctx, date) { let w = null; for (const x of ctx.weights) if (x.date <= date) w = x; return w; }
function refWeight(ctx, date) { const a = weightAvg7(ctx, date); return a.avg ?? latestWeightOn(ctx, date)?.weight ?? ctx.profile.startWeight ?? null; }

// ---------- 筋トレ：前回比較 ----------
function topOf(sets) {
  const ok = (sets || []).filter((s) => Number(s.reps) > 0);
  if (!ok.length) return null;
  const topW = Math.max(...ok.map((s) => Number(s.weight) || 0));
  const reps = ok.filter((s) => (Number(s.weight) || 0) === topW).reduce((a, s) => a + Number(s.reps), 0);
  const maxReps = Math.max(...ok.filter((s) => (Number(s.weight) || 0) === topW).map((s) => Number(s.reps)));
  return { topW, reps, maxReps, sets: ok.length };
}
function compare(cur, prev) {
  if (!prev) return 'first';
  if (cur.topW > prev.topW || (cur.topW === prev.topW && cur.reps > prev.reps)) return 'up';
  if (cur.topW === prev.topW && cur.reps === prev.reps) return 'same';
  if (cur.topW < prev.topW && cur.reps <= prev.reps) return 'down';
  if (cur.topW === prev.topW && cur.reps < prev.reps) return 'down';
  return 'mixed'; // 重量は下げたが回数は増えた等
}
// 種目ごとの記録履歴（日付順）
function exerciseHistory(ctx, exerciseId, uptoDate) {
  const out = [];
  const ss = ctx.sessions.filter((s) => s.date <= uptoDate).sort((a, b) => a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  for (const s of ss) for (const e of s.entries || []) if (e.exerciseId === exerciseId) { const t = topOf(e.sets); if (t) out.push({ date: s.date, ...t }); }
  return out;
}
export function trainingOfDay(ctx, date, ts) {
  const todays = ctx.sessionsBy[date] || [];
  const entries = [];
  for (const s of todays) for (const e of s.entries || []) {
    const cur = topOf(e.sets); if (!cur) continue;
    const hist = exerciseHistory(ctx, e.exerciseId, date);
    const idx = hist.findIndex((x) => x.date === date && x.topW === cur.topW && x.reps === cur.reps);
    const before = hist.slice(0, idx < 0 ? hist.length : idx).filter((x) => x.date < date);
    const prev = before[before.length - 1] || null;
    let status = compare(cur, prev);
    // 自己ベスト：過去最高重量、または同重量で過去最多回数（1セット）
    const isPR = before.length > 0 && (cur.topW > Math.max(...before.map((x) => x.topW)) || (cur.topW === Math.max(...before.map((x) => x.topW)) && cur.maxReps > Math.max(...before.filter((x) => x.topW === cur.topW).map((x) => x.maxReps))));
    // 停滞：直近 stallCount 回の比較がすべて「維持以下」
    const seq = [...before, cur];
    let stall = seq.length > ts.stallCount;
    for (let i = seq.length - ts.stallCount; stall && i < seq.length; i++) { const c = compare(seq[i], seq[i - 1]); if (c === 'up') stall = false; }
    entries.push({ exerciseId: e.exerciseId, name: ctx.exMap[e.exerciseId]?.name || '種目', part: ctx.exMap[e.exerciseId]?.part || null, cur, prev, status: isPR ? 'pr' : status, stall: stall && !isPR });
  }
  const lastBefore = ctx.sessions.filter((s) => s.date < date).map((s) => s.date).sort().pop() || null;
  return { trained: todays.length > 0, entries, lastBefore, gap: lastBefore ? daysBetween(lastBefore, date) : null, minutes: todays.reduce((a, s) => a + (Number(s.durationMin) || 0), 0) || null };
}

// ---------- 安全ルール（仕様7章）：上ほど優先 ----------
export function safetyRules(ctx, date, ts) {
  const out = [];
  const rec = ctx.recoveryBy[date];
  if (rec?.pain) out.push({ code: 'pain', level: 1, text: `痛みの記録あり（${(rec.painParts || []).join('・') || '部位未入力'}）。その部位を使う種目は中止。続く・強い場合は医療機関を受診しよう。` });
  if (rec && (rec.condition === 1 || rec.sick)) out.push({ code: 'sick', level: 2, text: '体調不良の記録あり。今日は休養。食事は食べられる範囲でいい。未達成は責めない。' });
  if (rec?.sleepMin != null && rec.sleepMin < ts.sleepSafetyH * 60) out.push({ code: 'sleep_lt5', level: 3, text: `睡眠${hm(rec.sleepMin)}。高重量・自己ベストには挑まない。前回と同じ重量で、セット数を1つ減らす。` });
  const f3 = [0, 1, 2].every((i) => (ctx.recoveryBy[addDays(date, -i)]?.fatigue || 0) >= 4);
  if (f3) out.push({ code: 'fatigue3', level: 4, text: '疲労感4以上が3日続いている。今週は軽めの週にしよう（セット数を半分程度）。' });
  const sore = rec && rec.soreness >= 4;
  if (sore) out.push({ code: 'sore', level: 5, text: `筋肉痛が強い（${(rec.soreParts || []).join('・') || '部位未入力'}）。その部位は休め、別の部位をやろう。` });
  // 体重が2週連続で減少 / 食事が目標の70%未満の日が直近7日で3日以上
  const w0 = weightAvg7(ctx, date).avg, w1 = weightAvg7(ctx, addDays(date, -7)).avg, w2 = weightAvg7(ctx, addDays(date, -14)).avg;
  const drop2 = w0 != null && w1 != null && w2 != null && w0 < w1 && w1 < w2;
  let low = 0;
  if (ctx.targets?.kcal) for (let i = 1; i <= 7; i++) { const n = dayNutrition(ctx.mealsBy[addDays(date, -i)] || []); if (n?.kcal != null && n.kcal < ctx.targets.kcal * 0.7) low++; }
  if (drop2 || low >= 3) out.push({ code: 'appetite', level: 6, byMeal: !drop2, text: drop2 ? '7日平均体重が2週続けて減っている。食欲・体調・生活に変化はないか。続くなら医師に相談しよう。' : `直近7日で食事が目標の70%未満の日が${low}日。食欲や体調に変化はないか。続くなら医師に相談しよう。` });
  return out.sort((a, b) => a.level - b.level);
}

// ---------- 毎日の判定 ----------
export function evaluateDay(ctx, date, { final = true } = {}) {
  const ts = settingsFor(ctx, date);
  const meals = ctx.mealsBy[date] || [];
  const nut = dayNutrition(meals);
  const tg = ctx.targets;
  const wRef = refWeight(ctx, date);
  const isToday = date === dayOf(ctx.now);
  // 食事は「記録完了」または翌日以降で確定。今日の未完了は集計中。
  const nutFinal = !!nut && (ctx.complete[date] || !isToday || final);
  const items = {};

  // カロリー
  if (!nut || nut.kcal == null) items.kcal = { status: 'none' };
  else if (!tg?.kcal) items.kcal = { status: 'none', value: nut.kcal, note: '目標未設定' };
  else {
    const pct = (nut.kcal / tg.kcal) * 100;
    const st = !nutFinal ? 'pending' : pct >= ts.kcalAchievePct ? 'ok' : pct >= ts.kcalMinPct ? 'min' : 'short';
    items.kcal = { status: st, value: nut.kcal, target: tg.kcal, diff: nut.kcal - tg.kcal, pct, over: pct > 115, estimated: nut.estimated || tg.estimated };
  }
  // タンパク質（g/kg は7日平均体重、なければ最新体重）
  if (!nut || nut.p == null) items.protein = { status: 'none' };
  else if (!wRef) items.protein = { status: 'none', value: nut.p, note: '体重未記録' };
  else {
    const target = tg?.p || r0(wRef * ts.proteinTargetGPerKg), min = r0(wRef * ts.proteinMinGPerKg);
    const st = !nutFinal ? 'pending' : nut.p >= target ? 'ok' : nut.p >= min ? 'min' : 'short';
    items.protein = { status: st, value: nut.p, target, min, diff: nut.p - target, perKg: nut.p / wRef, meals20: nut.p20Meals, estimated: nut.estimated };
  }
  // 睡眠（夜の睡眠で判定。仮眠は別記録・合計は参考）
  const rec = ctx.recoveryBy[date];
  if (!rec || rec.sleepMin == null) items.sleep = { status: 'none', napMin: rec?.napMin ?? null };
  else {
    const h = rec.sleepMin / 60;
    items.sleep = { status: h >= ts.sleepTargetH ? 'ok' : h >= ts.sleepMinH ? 'min' : 'short', value: rec.sleepMin, napMin: rec.napMin ?? null, total: rec.sleepMin + (rec.napMin || 0), wake: rec.wakeTime || null, bed: rec.bedTime || null };
  }
  // 体重記録
  const w = (ctx.weightsBy[date] || [])[0];
  items.weight = w ? { status: 'ok', value: w.weight } : { status: 'short', missing: true };
  if (!w && isToday && !final) items.weight = { status: 'pending' };

  // 参考：炭水化物・脂質
  const ref = {};
  if (nut && wRef && nutFinal) {
    if (nut.c != null) ref.carbs = { value: nut.c, low: nut.c < wRef * 3, min: r0(wRef * 3) };
    if (nut.f != null) ref.fat = { value: nut.f, out: nut.f < wRef * 0.5 || nut.f > wRef * 1.5, low: nut.f < wRef * 0.5, min: r0(wRef * 0.5), max: r0(wRef * 1.5) };
    ref.rice = { go: r1(nut.riceGo), min: ctx.habits.riceMin, max: ctx.habits.riceMax };
    ref.shake = { times: nut.proteinTimes, target: ctx.habits.proteinTimes };
  }

  const training = trainingOfDay(ctx, date, ts);
  const safety = safetyRules(ctx, date, ts);

  // 総合評価（基本4項目）
  const basic = ['kcal', 'protein', 'sleep', 'weight'].map((k) => items[k].status);
  const none = basic.filter((s) => s === 'none').length, pend = basic.filter((s) => s === 'pending').length;
  const shorts = basic.filter((s) => s === 'short').length, mins = basic.filter((s) => s === 'min').length;
  let grade;
  if (pend) grade = 'pending';
  else if (none >= 2) grade = 'na';
  else if (shorts >= 2) grade = 'fail';
  else if (shorts === 1) grade = 'improve';
  else if (mins) grade = 'good';
  else grade = 'excellent';

  const res = { date, grade, items, ref, training, safety, nut, weightRef: wRef, settings: ts, final: !pend };
  res.text = dayText(ctx, res);
  return res;
}
export const GRADE_LABEL = { excellent: '優', good: '良', improve: '要改善', fail: '不合格', na: '判定不可', pending: '集計中' };

// 不足を埋める候補（お気に入り・よく食べるメニューの登録値から）
function fillCandidates(ctx, needP, needKcal) {
  const list = ctx.templates.map((t) => ({ t, n: mealNut(t.mode ? t : { ...t, mode: t.items ? 'detail' : 'simple' }) })).filter((x) => x.n.p != null || x.n.kcal != null);
  if (!list.length) return [];
  const score = (x) => (needP > 0 ? Math.min(x.n.p || 0, needP) / Math.max(needP, 1) : 0) + (needKcal > 0 ? Math.min(x.n.kcal || 0, needKcal) / Math.max(needKcal, 1) : 0);
  return list.sort((a, b) => score(b) - score(a) || (b.t.useCount || 0) - (a.t.useCount || 0)).slice(0, 2)
    .map((x) => `${x.t.name || 'メニュー'}（${x.n.kcal != null ? r0(x.n.kcal) + 'kcal' : 'kcal未記録'}・P${x.n.p != null ? r0(x.n.p) + 'g' : '未記録'}${x.n.estimated ? '・推定' : ''}）`);
}

// ---------- 文面（テンプレート＋数値） ----------
const ONE_LINERS = {
  excellent: ['昨日より成長。これを積み重ねる。', '結果で証明できている。この水準を続けよう。', '圧がなければ、ダイヤは生まれない。今日の積み上げは本物だ。'],
  good: ['悪くない。あと一歩を明日で詰める。', '形はできている。最低ラインで満足するな。', '昨日より成長。足りない1項目を明日埋める。'],
  improve: ['足りないのは1つだけだ。言い訳より行動。', 'できている部分はある。あとは中身だ。', '数字は正直だ。明日、その差を埋める。'],
  fail: ['今日の数字が今の現実だ。明日で取り返す。', '言い訳より行動。まず食べる、寝る、記録する。', '圧がなければ、ダイヤは生まれない。圧をかけるのは明日の自分だ。'],
  na: ['記録がなければ評価できない。まず記録する。', '測らないものは管理できない。記録から始めよう。'],
  pending: ['今日はまだ終わっていない。残りで差を埋めよう。', '集計中だ。寝る前に食事の記録を完了させよう。'],
  done: ['記録が残った。これを積み重ねる。', '圧がなければ、ダイヤは生まれない。今日の積み上げは本物だ。'],
  next: ['言い訳より行動。次の予定を予定どおりやる。', '昨日より成長。次の1回で前回を超える。'],
  safety: ['休むのもトレーニングの一部だ。', '無理をしない判断も、結果を出すための行動だ。', '今日は回復を優先する。それが一番の近道だ。'],
};

function dayText(ctx, r) {
  const { items: it, ref, training: tr, safety } = r;
  const good = [], short = [], actions = [], tomorrow = [];
  const topic = {}; // 文 → 'meal' | 'sleep'（ホームで食事・睡眠を出さない設定の時に外すため）
  const add = (arr, k, s) => { arr.push(s); topic[s] = k; };
  const est = (x) => (x?.estimated ? '（推定を含む）' : '');
  // 良かった点
  if (it.kcal.status === 'ok') add(good, 'meal', `カロリー ${r0(it.kcal.value).toLocaleString()}kcal で目標（${r0(it.kcal.target).toLocaleString()}kcal）を達成${est(it.kcal)}。`);
  if (it.protein.status === 'ok') add(good, 'meal', `タンパク質 ${r0(it.protein.value)}g で目標（${it.protein.target}g）を達成${est(it.protein)}。`);
  if (it.sleep.status === 'ok') add(good, 'sleep', `夜の睡眠 ${hm(it.sleep.value)}。`);
  if (it.weight.status === 'ok') good.push(`体重を記録（${it.weight.value.toFixed(1)}kg）。`);
  for (const e of tr.entries) {
    if (e.status === 'pr') good.push(`${e.name} ${e.cur.topW ? `${e.cur.topW}kg × ${e.cur.maxReps}回` : `${e.cur.maxReps}回`} で自己ベスト更新。`);
    else if (e.status === 'up') good.push(`${e.name}：前回 ${e.prev.topW}kg 合計${e.prev.reps}回 → ${e.cur.topW}kg 合計${e.cur.reps}回。前進。`);
  }
  // 不足
  if (it.kcal.status === 'short' || it.kcal.status === 'min') short.push(`カロリー ${r0(it.kcal.value).toLocaleString()}kcal。目標まで ${r0(-it.kcal.diff).toLocaleString()}kcal 足りない（${r0(it.kcal.pct)}%）${est(it.kcal)}。`);
  if (it.protein.status === 'short' || it.protein.status === 'min') short.push(`タンパク質 ${r0(it.protein.value)}g（${it.protein.perKg.toFixed(1)}g/kg）。目標 ${it.protein.target}g に ${r0(-it.protein.diff)}g 足りない${it.protein.status === 'short' ? `。最低ライン ${it.protein.min}g も割っている` : ''}。`);
  if (it.sleep.status === 'short' || it.sleep.status === 'min') short.push(`夜の睡眠 ${hm(it.sleep.value)}。目標 ${settingsH(r.settings.sleepTargetH)} に届いていない${it.sleep.napMin ? `（仮眠${it.sleep.napMin}分を足すと合計${hm(it.sleep.total)}・参考）` : ''}。`);
  if (it.weight.status === 'short') short.push('体重が未記録。記録がないとペースを判定できない。');
  const nones = [['kcal', '食事'], ['sleep', '睡眠']].filter(([k]) => it[k].status === 'none').map(([, l]) => l);
  if (it.protein.status === 'none' && it.kcal.status !== 'none') nones.push('タンパク質');
  if (nones.length) short.push(`${nones.join('・')}が未記録。判定から外している。`);
  const pd = planDayOf(ctx, r.date);
  if (pd && !tr.trained && r.final && !safety.length && !menuMoved(ctx, r.date)) short.push(`今日は計画上「${pd.title}」の日だが未実施。翌日に詰め込まず、次の予定日に予定どおりやる。`);
  if (!tr.trained && tr.gap !== null && tr.gap >= r.settings.freqGapDays) short.push(`最後の筋トレから${tr.gap}日空いている（${jpShort(tr.lastBefore)}）。${ctx.plan ? `計画は週${ctx.plan.weeklyTarget}回（最低${ctx.plan.weeklyMin}回）。` : '週2〜3回が最低ライン。'}`);
  if (!tr.trained && tr.gap === null && !ctx.sessions.length) short.push('筋トレの記録がまだない。最初の1回で基準を作る。');
  const smap = ctx.recoveryBy[r.date]?.soreMap;
  if (smap) { const hit = [...new Set(tr.entries.map((e) => e.part).filter((pt) => smap[pt] === 3))]; if (hit.length) short.push(`筋肉痛が「強い」部位（${hit.join('・')}）を鍛えた。回復が追いつかないと伸びが止まる。次は別メニューに入れ替える。`); }
  for (const e of tr.entries) if (e.stall) short.push(`${e.name}が${r.settings.stallCount}回連続で伸びていない（停滞）。`);
  for (const e of tr.entries) if (e.status === 'down') short.push(`${e.name}が前回より後退（${e.prev.topW}kg 合計${e.prev.reps}回 → ${e.cur.topW}kg 合計${e.cur.reps}回）。`);
  if (ref.fat?.low) short.push(`脂質 ${r0(ref.fat.value)}g は下限 ${ref.fat.min}g 未満（参考）。肉・卵・ナッツで足そう。`);
  if (ref.carbs?.low) short.push(`炭水化物 ${r0(ref.carbs.value)}g は目安 ${ref.carbs.min}g 未満（参考）。`);

  // 改善すべき行動
  const needP = it.protein.diff < 0 && it.protein.status !== 'pending' ? r0(-it.protein.diff) : 0;
  const needK = it.kcal.diff < 0 && it.kcal.status !== 'pending' ? r0(-it.kcal.diff) : 0;
  if (it.kcal.status === 'pending' || it.protein.status === 'pending') {
    const lp = it.protein.diff < 0 ? r0(-it.protein.diff) : 0, lk = it.kcal.diff < 0 ? r0(-it.kcal.diff) : 0;
    if (lk || lp) add(actions, 'meal', `今日の残り：${lk ? `${lk.toLocaleString()}kcal` : ''}${lk && lp ? '・' : ''}${lp ? `タンパク質${lp}g` : ''}。寝る前までに埋めて、食事の「記録完了」を押そう。`);
    else add(actions, 'meal', '今日の栄養目標は届いている。食事の「記録完了」を押して確定しよう。');
    if (ref.shake == null && ctx.habits) {
      const n = r.nut; if (n) { const rest = Math.max(0, ctx.habits.proteinTimes - n.proteinTimes); if (rest) add(actions, 'meal', `プロテインはあと${rest}回（目安${ctx.habits.proteinTimes}回）。ご飯は今${r1(n.riceGo)}合（目安${ctx.habits.riceMin}〜${ctx.habits.riceMax}合）。`); }
    }
  }
  if (needP || needK) {
    const c = fillCandidates(ctx, needP, needK);
    if (needP && it.protein.meals20 != null) add(actions, 'meal', `タンパク質20g以上の食事は${it.protein.meals20}回（目安4回）。${it.protein.meals20 < 4 ? '1食ごとに20g以上を入れる。' : ''}`);
    if (ref.shake && ref.shake.times < ref.shake.target) add(actions, 'meal', `プロテインは${ref.shake.times}回（目安${ref.shake.target}回）。回数を守ればタンパク質の差はほぼ埋まる。`);
    if (ref.rice && ref.rice.go < ref.rice.min) add(actions, 'meal', `ご飯は${ref.rice.go}合（目安${ref.rice.min}〜${ref.rice.max}合）。カロリー不足の一番の原因だ。`);
    if (c.length) add(actions, 'meal', `差を埋める候補：${c.join('、')}`);
  }
  if (it.sleep.status === 'short' || it.sleep.status === 'min') add(actions, 'sleep', '就寝時刻を固定する。仕事後は食事→シャワー→すぐ寝る、の順で時間を作る。');
  if (it.weight.status === 'short') actions.push('明日の朝、起床後・トイレ後に体重を測って記録する。');
  if (!tr.trained && tr.gap !== null && tr.gap >= r.settings.freqGapDays && !safety.length) actions.push('体調に問題がなければ、明日は筋トレをする。');
  for (const e of tr.entries.filter((x) => x.stall).slice(0, 1)) actions.push(`${e.name}：食事と睡眠が足りているなら、セット数を+1するか、重量を約10%下げて作り直す。`);

  // 明日の目標
  if (safety.length) tomorrow.push(...safety.slice(0, 2).map((s) => s.text));
  if (tg(ctx)?.kcal) tomorrow.push(`カロリー ${r0(tg(ctx).kcal).toLocaleString()}kcal${needK ? `（今日より+${needK.toLocaleString()}kcal）` : ''}`);
  if (it.protein.target) tomorrow.push(`タンパク質 ${it.protein.target}g${needP ? `（今日より+${needP}g）` : ''}`);
  if (ctx.habits) tomorrow.push(`ご飯 ${ctx.habits.riceMin}〜${ctx.habits.riceMax}合・プロテイン ${ctx.habits.proteinTimes}回`);
  if ((it.sleep.status === 'short' || it.sleep.status === 'min') && it.sleep.wake) {
    const bed = toMin(it.sleep.wake) - r.settings.sleepTargetH * 60, bedN = ((bed % 1440) + 1440) % 1440;
    const workEnd = r.settings.evalHour * 60; // 仕事終わりの想定時刻（評価確定時刻と同じ値を使う）
    if (bedN >= 12 * 60 && bedN < workEnd + 30) tomorrow.push(`起床${it.sleep.wake}から逆算すると就寝${dayClock(fromMin(bed), true)}だが、仕事終わり（${r.settings.evalHour}時想定）より前で現実的でない。帰宅後すぐ寝る・起床を遅らせる・休憩の仮眠を確保する、で夜の睡眠を延ばす`);
    else tomorrow.push(`就寝 ${dayClock(fromMin(bed), true)} まで（起床${it.sleep.wake}から${r.settings.sleepTargetH}時間を逆算）`);
  }
  if (r.grade === 'excellent') tomorrow.push('今日と同じ水準を維持する。無理な上積みはしない。');

  const key = safety.length ? 'safety' : r.grade;
  const one = pick(ONE_LINERS[key] || ONE_LINERS.na, r.date + key);
  return { good, short, actions, tomorrow, one, topic };
}
// ホーム用：食事・睡眠を出さない設定の時は、体重と筋トレの記録だけで文面を作る（判定そのものと保存する評価は変えない）
export function textWithout(r, hide) {
  const keep = (x) => !hide[r.text.topic[x]];
  const safety = r.safety.filter((s) => !(hide.meal && s.byMeal));
  const key = safety.length ? 'safety' : r.items.weight.missing ? 'na' : r.training.trained ? 'done' : 'next';
  return { good: r.text.good.filter(keep), actions: r.text.actions.filter(keep), safety, one: pick(ONE_LINERS[key], r.date + key) };
}
const tg = (ctx) => ctx.targets;
// 計画上の筋トレ日（休息日・計画なし・計画採用前は null）
function planDayOf(ctx, date) {
  const P = ctx.plan; if (!P || date < (P.scheduleSince || P.adoptedAt || date)) return null;
  const d = P.days?.[parseDate(date).getDay()];
  return d && !d.rest && (d.items || []).length ? d : null;
}
// その曜日のメニューを同じ週の別の日に実施済み（予定の入れ替え）
function menuMoved(ctx, date) {
  const dow = parseDate(date).getDay(), ws = weekStart(date), we = addDays(ws, 6);
  return ctx.sessions.some((s) => s.planDow === dow && s.date >= ws && s.date <= we && (s.entries || []).length);
}
const settingsH = (h) => `${h}時間`;
const jpShort = (s) => { const d = parseDate(s); return `${d.getMonth() + 1}/${d.getDate()}`; };

// ---------- 週次の判定（月曜〜日曜） ----------
export function evaluateWeek(ctx, wkStart) {
  const ts = settingsFor(ctx, addDays(wkStart, 6));
  const days = Array.from({ length: 7 }, (_, i) => addDays(wkStart, i));
  const todayStr = dayOf(ctx.now);
  const elapsed = days.filter((d) => d <= todayStr);
  const wVals = (ds) => ds.map((d) => (ctx.weightsBy[d] || [])[0]?.weight).filter((x) => x != null);
  const thisW = wVals(days), prevW = wVals(days.map((d) => addDays(d, -7))), prev2W = wVals(days.map((d) => addDays(d, -14)));
  const wAvg = thisW.length >= 4 ? avg(thisW) : null, pAvg = prevW.length >= 4 ? avg(prevW) : null, p2Avg = prev2W.length >= 4 ? avg(prev2W) : null;
  const diff = wAvg != null && pAvg != null ? wAvg - pAvg : null, prevDiff = pAvg != null && p2Avg != null ? pAvg - p2Avg : null;

  // 判定ペース：次の目標までの必要ペース（7日平均基準）。上限 paceCapKg。
  const base = wAvg ?? latestWeightOn(ctx, days[6])?.weight ?? null;
  const goal = base != null ? ctx.goals.find((g) => g.weight > base && g.date && g.date > days[6]) || null : null;
  let need = null, capped = false;
  if (goal && base != null) { const wk = daysBetween(days[6], goal.date) / 7; if (wk > 0) need = (goal.weight - base) / wk; }
  let judgePace = need; if (need != null && need > ts.paceCapKg) { judgePace = ts.paceCapKg; capped = true; }
  const lo = judgePace != null ? judgePace * ts.paceMinPct / 100 : null, hi = judgePace != null ? judgePace * ts.paceMaxPct / 100 : null;
  const evid = base != null ? [base * 0.0025, base * 0.005] : null;

  // 栄養（食事を記録した日の平均。今日で未完了の日は除く）
  const nd = elapsed.map((d) => ({ d, n: dayNutrition(ctx.mealsBy[d] || []) })).filter((x) => x.n && (x.d !== todayStr || ctx.complete[x.d]));
  const kcalAvg = avg(nd.map((x) => x.n.kcal)), pAvgN = avg(nd.map((x) => x.n.p));
  const K = ctx.targets?.kcal || null;
  const kcalOkDays = K ? nd.filter((x) => x.n.kcal != null && x.n.kcal >= K * ts.kcalAchievePct / 100).length : null;
  const kcalAch = K && nd.length ? avg(nd.map((x) => (x.n.kcal || 0) / K * 100)) : null;
  const wRef = wAvg ?? base;
  const pTarget = ctx.targets?.p || (wRef ? r0(wRef * ts.proteinTargetGPerKg) : null);
  const pOkDays = pTarget ? nd.filter((x) => x.n.p != null && x.n.p >= pTarget).length : null;

  // 筋トレ
  const ss = ctx.sessions.filter((s) => s.date >= wkStart && s.date <= days[6]);
  const trainDays = new Set(ss.map((s) => s.date)).size;
  const parts = {};
  for (const s of ss) new Set((s.entries || []).map((e) => ctx.exMap[e.exerciseId]?.part).filter(Boolean)).forEach((p) => { parts[p] = (parts[p] || 0) + 1; });
  let prs = 0; const stalled = new Set();
  for (const d of new Set(ss.map((s) => s.date))) for (const e of trainingOfDay(ctx, d, ts).entries) { if (e.status === 'pr') prs++; if (e.stall) stalled.add(e.name); }

  // 睡眠・体調
  const recs = elapsed.map((d) => ctx.recoveryBy[d]).filter(Boolean);
  const sl = recs.filter((r) => r.sleepMin != null);
  const sleepAvg = sl.length ? avg(sl.map((r) => r.sleepMin)) : null;
  const sleepShort = sl.filter((r) => r.sleepMin < ts.sleepMinH * 60).length;
  const fatigueAvg = avg(recs.map((r) => r.fatigue).filter((x) => x != null)), soreAvg = avg(recs.map((r) => r.soreness).filter((x) => x != null));

  // 身体サイズ（この週の測定と、その前の測定）
  const ms = ctx.measurements.slice().sort((a, b) => a.date.localeCompare(b.date));
  const inWeek = ms.filter((m) => m.date >= wkStart && m.date <= days[6]).pop() || null;
  const before = inWeek ? ms.filter((m) => m.date < inWeek.date).pop() || null : null;

  // 体重ペースの判定と提案
  let pace = null, proposal = null;
  if (diff == null) pace = { code: 'na', label: '分析不可' };
  else if (judgePace == null) pace = { code: 'nogoal', label: '目標なし' };
  else {
    const code = diff < 0 ? 'down' : diff < lo ? 'slow' : diff <= hi ? 'ok' : 'fast';
    pace = { code, label: { down: '減少', slow: '遅い', ok: '適正', fast: '速い' }[code] };
    const prevCode = prevDiff == null ? null : prevDiff < 0 ? 'down' : prevDiff < lo ? 'slow' : prevDiff <= hi ? 'ok' : 'fast';
    if (diff >= 1.0) proposal = { kcal: 0, text: `1週間で${diff.toFixed(1)}kg増。水分や食事量の一時的な変動の可能性があるため、1週だけでは目標を変えない。` };
    else if (code === 'down') proposal = { kcal: 250, text: 'まず食事の記録漏れがないか確認。記録が正しければ、カロリー目標を+250kcal。' };
    else if (code === 'slow') {
      if (prevCode === 'slow' || prevCode === 'down') proposal = kcalAch != null && kcalAch >= 90 ? { kcal: 175, text: '2週続けてペース不足、かつ目標の90%以上は食べている。カロリー目標を+175kcal（+150〜200の中央）。' } : { kcal: 0, text: `目標は変えない。まず今の目標を食べ切る（今週の達成率 ${kcalAch != null ? r0(kcalAch) + '%' : '未記録'}）。` };
      else proposal = { kcal: 0, text: 'ペース不足は1週目。来週も続いたら目標の見直しを提案する。' };
    } else if (code === 'fast') proposal = prevCode === 'fast' ? { kcal: -125, text: '2週続けて上限超え。ウエストの変化も確認し、カロリー目標を−125kcal（−100〜150の中央）。' } : { kcal: 0, text: '上限超えは1週目。来週も続いたら調整を提案する。' };
    else proposal = { kcal: 0, text: '適正ペース。今の目標を維持。' };
  }

  // 良かった点・改善点・来週の目標
  const good = [], bad = [], next = [];
  if (pace.code === 'ok') good.push(`7日平均体重 ${sgn(diff, 'kg', 2)}。判定ペースの範囲内。`);
  if (prs) good.push(`自己ベスト更新 ${prs}回。`);
  if (K && nd.length && kcalOkDays >= 5) good.push(`カロリー達成 ${kcalOkDays}/${nd.length}日。`);
  if (pTarget && nd.length && pOkDays >= 5) good.push(`タンパク質達成 ${pOkDays}/${nd.length}日。`);
  const P = ctx.plan && wkStart >= (ctx.plan.scheduleSince || ctx.plan.adoptedAt || wkStart) ? ctx.plan : null; // 計画の採用週（途中から開始）は従来の判定
  const pTarget5 = P?.weeklyTarget || null, pMin = P?.weeklyMin || 2;
  // 計画あり：今日以降に残っている予定日（未実施）を足しても最低ラインに届かなければ指摘
  const remainPlanned = P ? days.filter((d) => d >= todayStr && !ctx.sessionsBy[d]?.length && planDayOf(ctx, d) && !planDayOf(ctx, d).optional && !menuMoved(ctx, d)).length : 0;
  if (P && trainDays >= pTarget5) good.push(`筋トレ ${trainDays}回。計画の週${pTarget5}回を達成。`);
  else if (P && trainDays >= pMin) good.push(`筋トレ ${trainDays}回（最低ライン週${pMin}回はクリア）。`);
  else if (!P && trainDays >= 2) good.push(`筋トレ ${trainDays}回。`);
  if (sleepAvg != null && sleepAvg >= ts.sleepTargetH * 60) good.push(`平均睡眠 ${hm(r0(sleepAvg))}。`);
  const issues = [];
  if (pace.code === 'down' || pace.code === 'slow') issues.push({ w: 3, t: `7日平均体重 ${sgn(diff, 'kg', 2)}。判定ペース ${lo.toFixed(2)}〜${hi.toFixed(2)}kg/週 に届いていない。`, n: kcalOkDays != null && nd.length ? `カロリー目標を7日中6日以上食べ切る（今週 ${kcalOkDays}/${nd.length}日）。` : '毎日の食事を記録し、目標を食べ切る。' });
  if (K && nd.length && kcalOkDays < nd.length - 1) issues.push({ w: nd.length - kcalOkDays, t: `カロリー達成は ${kcalOkDays}/${nd.length}日（平均 ${r0(kcalAvg).toLocaleString()}kcal、目標 ${K.toLocaleString()}kcal）。`, n: `1日あと${Math.max(0, r0(K - kcalAvg)).toLocaleString()}kcal。ご飯${ctx.habits.riceMin}合以上を毎日守る。` });
  if (pTarget && nd.length && pOkDays < nd.length - 1) issues.push({ w: nd.length - pOkDays, t: `タンパク質達成は ${pOkDays}/${nd.length}日（平均 ${r0(pAvgN)}g、目標 ${pTarget}g）。`, n: `プロテイン${ctx.habits.proteinTimes}回を毎日。1食20g以上。` });
  if (P) { if (trainDays < pMin && trainDays + remainPlanned < pMin) issues.push({ w: 3, t: `筋トレ ${trainDays}回。計画は週${pTarget5}回、最低${pMin}回。`, n: `${[6, 0, 1, 2, 3, 4, 5].filter((d) => P.days?.[d] && !P.days[d].rest && !P.days[d].optional && (P.days[d].items || []).length).map((d) => '日月火水木金土'[d]).join('・')}の${pMin}日を最優先で確保する。休んだ分は詰め込まない。` }); }
  else if (trainDays < 2 && elapsed.length >= 5) issues.push({ w: 3, t: `筋トレ ${trainDays}回。週2〜3回が最低ライン。`, n: '来週は筋トレ日を先に2〜3日決めておく。' });
  if (sleepShort >= 2) issues.push({ w: sleepShort, t: `睡眠${ts.sleepMinH}時間未満が${sleepShort}日。`, n: `就寝時刻を固定し、夜の睡眠${ts.sleepTargetH}時間を目指す。` });
  if (thisW.length < 4) issues.push({ w: 2, t: `体重の記録が${thisW.length}日分。4日未満だと週平均を出せない。`, n: '毎朝、体重を記録する（7日中6日以上）。' });
  issues.sort((a, b) => b.w - a.w).slice(0, 2).forEach((x) => { bad.push(x.t); next.push(x.n); });
  if (!next.length) next.push('今週の水準を維持する。');

  // 到達予測（直近4週の7日平均の傾き・最小二乗法。3週未満は出さない）
  const forecast = forecastMilestones(ctx, days[6]);

  return {
    wkStart, wkEnd: days[6], inProgress: days[6] >= todayStr, elapsed: elapsed.length, settings: ts,
    weight: { avg: wAvg, n: thisW.length, prevAvg: pAvg, diff, diffPct: diff != null && pAvg ? diff / pAvg * 100 : null, goal, need, judgePace, capped, lo, hi, evid, pace, proposal },
    nutrition: { days: nd.length, kcalAvg, pAvg: pAvgN, pPerKg: pAvgN != null && wRef ? pAvgN / wRef : null, K, kcalOkDays, pTarget, pOkDays, kcalAch, estimated: !!ctx.targets?.estimated },
    training: { days: trainDays, parts, prs, stalled: [...stalled] },
    recovery: { n: recs.length, sleepAvg, sleepShort, sleepN: sl.length, fatigueAvg, soreAvg },
    body: inWeek ? { cur: inWeek, prev: before } : null,
    good: good.slice(0, 3), bad, next, forecast,
  };
}

export function forecastMilestones(ctx, endDate) {
  const pts = [];
  for (let i = 3; i >= 0; i--) { const d = addDays(endDate, -7 * i); const a = weightAvg7(ctx, d).avg; if (a != null) pts.push({ x: -7 * i, y: a }); }
  if (pts.length < 3) return { ok: false, weeks: pts.length };
  const n = pts.length, sx = pts.reduce((a, p) => a + p.x, 0), sy = pts.reduce((a, p) => a + p.y, 0);
  const sxx = pts.reduce((a, p) => a + p.x * p.x, 0), sxy = pts.reduce((a, p) => a + p.x * p.y, 0);
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx), icpt = (sy - slope * sx) / n;
  const out = [];
  for (const m of [55, 60, 65, 70]) {
    if (icpt >= m) continue;
    if (slope <= 0) { out.push({ m, date: null }); continue; }
    out.push({ m, date: addDays(endDate, Math.ceil((m - icpt) / slope)) });
  }
  return { ok: true, perWeek: slope * 7, current: icpt, list: out };
}

// 根拠ペース（週0.5%）で目標に届く予測日（参考）
export function evidenceDate(current, target, fromDate, pct = 0.005) {
  if (current == null || target <= current) return null;
  const weeks = Math.log(target / current) / Math.log(1 + pct);
  return addDays(fromDate, Math.ceil(weeks * 7));
}
export { weekStart };
