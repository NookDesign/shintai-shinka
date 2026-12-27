// 生活スケジュール（4/30までの本業・事業・筋トレ・睡眠の一元管理）— 判定・集計ロジック
// 保存はすべて settings ストア（DBスキーマ変更なし・既存データに触れない）:
//   lifePlan   … 基本設定（起床・本業・事業目標・就寝目安など）。本人が変更可
//                時間管理「習慣」の「毎日の流れ」で変更（v0.23.0）。追加キー（未設定なら自動）：gymStart, bizAmStart, bizAmEnd, prepMin, bizPmStart, bizPmEnd, flowLabels{項目:名前}, flowHidden[項目]
//   weekModes  … { 週の月曜: 4|5 }（未設定の週は lifePlan.defaultWeekMode）
//   dayPlans   … { 日付: { trainRest, trainOn, workOff, workOn, bizTargetMin, bedPlan, note } }（その日だけの変更）
//   bizLogs    … 事業作業の実績 [{ id, date, min, slot: 'morning'|'night'|'other', memo, createdAt }]
//   bizTimer   … 計測中の事業作業 { startedAt, date, slot } | null
//   meetings   … 面談・打ち合わせ [{ id, date, start, end, with, title, memo }]
// 予定（計画から作った値）と実績（本人が記録した値）は常に分けて扱う。実績を自動で作らない。
import * as db from './db.js';
import { today, addDays, weekStart, parseDate, dayMin, dayClock, dayHour } from './util.js';
import { planDay, isTrainingDay, dowOf } from './plan.js';

export const LIFE_KEY = 'lifePlan';
export const DEFAULT_LIFE = {
  version: 1,
  adoptedAt: '2026-12-13',
  until: '2027-04-30', // 退職日（生活スケジュールの期間）
  wake: '07:00',
  workDays: [1, 2, 3, 4, 5, 6], // 月〜土（日曜休み）
  workStart: '09:00', workEnd: '23:00',
  bizDayMin: 180, bizWeekMin: 1260, // 1日平均3時間・週21時間（毎日のノルマではない）
  bedFrom: '00:00', bedTo: '01:00',
  gymMin: 60, trainMin: 40,
  defaultWeekMode: 4, // 週4回が基本。余裕がある週は土曜を足して週5回
  shortSleepMin: 330, // これ以下の睡眠（1:30就寝→7:00起床＝5時間30分）なら翌朝の筋トレは原則休養
  people: ['山下さん', '永侍さん', '辻さん'],
};

// 毎日の流れ（起床〜就寝）の項目。fields は lifePlan のうち、その項目で変えられる値
export const FLOW_ITEMS = {
  wake: { label: '起床', kind: 'wake', fields: ['wake'] },
  gym: { label: 'ジム・筋トレ', kind: 'gym', fields: ['gymStart', 'gymMin'], canHide: true },
  bizAm: { label: '事業作業', kind: 'biz', fields: ['bizAmStart', 'bizAmEnd', 'bizDayMin', 'bizWeekMin'], canHide: true },
  prep: { label: '出発準備', kind: 'prep', fields: ['prepMin'], canHide: true },
  work: { label: '本業（休憩は食事と休息）', kind: 'work', fields: ['workStart', 'workEnd', 'workDays'] },
  bizPm: { label: '事業作業・翌日の準備', kind: 'biz', fields: ['bizPmStart', 'bizPmEnd', 'bizDayMin', 'bizWeekMin'], canHide: true },
  bed: { label: '就寝目安', kind: 'bed', fields: ['bedFrom', 'bedTo'] },
};
export const flowLabel = (L, k) => L.flowLabels?.[k] || FLOW_ITEMS[k].label;
export const flowHidden = (L, k) => (L.flowHidden || []).includes(k);
// 1日の流れの時刻。本人が時刻を決めていない項目は、前後の予定から自動で決める（v0.22 までと同じ計算）
export function flowTimes(L, { train = true, work = true, bed = null } = {}) {
  const W = dayMin(L.wake), ws = dayMin(L.workStart), prep = ws - (L.prepMin ?? 5);
  const gs = dayMin(L.gymStart) ?? W + 5, ge = gs + L.gymMin;
  const cur = train && !(L.gymStart && gs >= ws) ? ge : W + 5; // 筋トレを本業より後にした日は、起床後すぐ事業作業
  const as = dayMin(L.bizAmStart) ?? cur, ae = dayMin(L.bizAmEnd, true) ?? prep;
  return {
    wake: { t: L.wake }, gym: { t: fromMin(gs), e: fromMin(ge) },
    bizAm: { t: fromMin(as), e: work ? fromMin(ae) : null, min: ae - as },
    prep: { t: fromMin(prep), e: L.workStart }, work: { t: L.workStart, e: L.workEnd },
    bizPm: { t: L.bizPmStart || L.workEnd, e: L.bizPmEnd || bed || L.bedTo }, bed: { t: bed || L.bedTo },
  };
}
// その項目だけを初期設定に戻す／変更を保存する（ほかの設定には触れない）
export async function saveFlowItem(key, patch) {
  const L = await getLife();
  const next = { ...L, ...patch.values };
  for (const k of Object.keys(next)) if (next[k] === null || next[k] === undefined) delete next[k];
  next.flowLabels = { ...(L.flowLabels || {}) };
  if (patch.label && patch.label !== FLOW_ITEMS[key].label) next.flowLabels[key] = patch.label; else delete next.flowLabels[key];
  next.flowHidden = (L.flowHidden || []).filter((x) => x !== key);
  if (patch.hidden) next.flowHidden.push(key);
  await saveLife(next);
}
export const resetFlowItem = (key) => saveFlowItem(key, { values: Object.fromEntries(FLOW_ITEMS[key].fields.map((f) => [f, DEFAULT_LIFE[f] ?? null])) });

export const toMin = (s) => { if (!s || !/^\d{1,2}:\d{2}$/.test(s)) return null; const [h, m] = s.split(':').map(Number); return h * 60 + m; };
export const fromMin = (min) => { const m = ((min % 1440) + 1440) % 1440; return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
export const hm = (min) => (min == null ? '—' : `${Math.floor(min / 60)}時間${min % 60 ? `${String(min % 60).padStart(2, '0')}分` : ''}`.replace(/時間$/, '時間'));
export const hShort = (min) => (min == null ? '—' : min % 60 === 0 ? `${min / 60}h` : `${(min / 60).toFixed(1)}h`);
// 就寝時刻を「夜の何分目」に（18:00〜翌6:00を連続で比べるため、0:00以降は+1440）
export const bedOrder = (s) => { const m = toMin(s); return m == null ? null : m < 18 * 60 ? m + 1440 : m; };

export async function getLife() {
  const s = await db.getSetting(LIFE_KEY, null);
  if (!s) { await db.setSetting(LIFE_KEY, DEFAULT_LIFE); return { ...DEFAULT_LIFE }; }
  return { ...DEFAULT_LIFE, ...s };
}
export const saveLife = (v) => db.setSetting(LIFE_KEY, v);

export async function loadLifeData() {
  const [life, weekModes, dayPlans, bizLogs, meetings, bizTimer, recovery, sessions, weights] = await Promise.all([
    getLife(), db.getSetting('weekModes', {}), db.getSetting('dayPlans', {}), db.getSetting('bizLogs', []), db.getSetting('meetings', []),
    db.getSetting('bizTimer', null), db.getAll('recovery'), db.getAll('sessions'), db.getAll('weights'),
  ]);
  const recByDate = Object.fromEntries(recovery.map((r) => [r.date, r]));
  return { life, weekModes, dayPlans, bizLogs, meetings, bizTimer, recByDate, sessions, weights };
}

export const weekMode = (d, date) => d.weekModes[weekStart(date)] || d.life.defaultWeekMode || 4;
export const inPeriod = (life, date) => date >= (life.adoptedAt || date) && date <= life.until;
export const bizDone = (d, date) => d.bizLogs.filter((l) => l.date === date).reduce((a, l) => a + (Number(l.min) || 0), 0);
export const meetingsOn = (d, date) => d.meetings.filter((m) => m.date === date).sort((a, b) => (a.start || '').localeCompare(b.start || ''));
export const trainedOn = (d, date) => d.sessions.some((s) => s.date === date && (s.entries || []).length);

// 前の晩の就寝（実績があれば実績、なければその日の変更で入れた就寝予定）
function prevNight(d, date) {
  const rec = d.recByDate[date];
  if (rec && rec.sleepMin != null) return { kind: 'actual', bed: rec.bedTime || null, wake: rec.wakeTime || null, sleepMin: rec.sleepMin };
  const y = addDays(date, -1);
  const bedPlan = d.dayPlans[y]?.bedPlan || lateBedFromMeetings(d, y);
  if (bedPlan) {
    const wakeM = toMin(d.life.wake), bedM = toMin(bedPlan);
    let sl = wakeM - bedM; if (sl <= 0) sl += 1440;
    return { kind: 'plan', bed: bedPlan, wake: d.life.wake, sleepMin: sl };
  }
  return null;
}
// 面談が遅く終わる日は、終了30分後を就寝見込みにする（0:00〜1:00の目安より遅い時だけ）
function lateBedFromMeetings(d, date) {
  const late = meetingsOn(d, date).map((m) => bedOrder(m.end)).filter((x) => x != null && x >= 23 * 60);
  if (!late.length) return null;
  const b = Math.min(Math.max(...late) + 30, 29 * 60); // 1日は 29:00 まで
  return b > bedOrder(d.life.bedTo) ? `${Math.floor(b / 60)}:${String(b % 60).padStart(2, '0')}` : null; // 深夜は 25:30 のように表示
}

// 1日の予定（予定＝計画から作る値。実績は別に返す）
export function daySchedule(d, plan, date) {
  const L = d.life, dow = dowOf(date), o = d.dayPlans[date] || {};
  const mode = weekMode(d, date);
  const pd = planDay(plan, date);
  const notes = [];
  const work = o.workOff ? false : o.workOn ? true : L.workDays.includes(dow);
  // 筋トレ予定
  let train = isTrainingDay(pd) && !(pd.optional && mode === 4);
  let trainWhy = !isTrainingDay(pd) ? '休養日' : pd.optional && mode === 4 ? '週4回の週は休養' : '';
  const night = prevNight(d, date);
  const short = night && night.sleepMin != null && night.sleepMin <= L.shortSleepMin;
  if (train && short && !o.trainOn) {
    train = false; trainWhy = `睡眠${hm(night.sleepMin)}${night.kind === 'plan' ? '（予定）' : ''}のため休養`;
    notes.push(`前夜の睡眠が${hm(night.sleepMin)}${night.kind === 'plan' ? '（就寝予定から計算）' : ''}。朝の筋トレは原則休養。休んだメニューは翌日に詰め込まない。`);
  }
  if (o.trainRest && train) { train = false; trainWhy = '休養に変更'; }
  if (o.trainOn && !train && isTrainingDay(pd)) { train = true; trainWhy = ''; if (short) notes.push('睡眠不足の日に筋トレを入れています。重量アップ・自己ベスト挑戦はしない。'); }
  // 事業作業の目標（平均3時間。睡眠不足の日は2時間に減らす。本人が日ごとに変更可）
  let bizTarget = o.bizTargetMin != null ? o.bizTargetMin : L.bizDayMin;
  if (o.bizTargetMin == null && short) { bizTarget = Math.min(bizTarget, 120); notes.push('睡眠不足のため事業作業の目標を2時間に減らしています。早めに寝て回復を優先。'); }
  const mts = meetingsOn(d, date);
  const bed = o.bedPlan || lateBedFromMeetings(d, date) || null;
  if (bed && bedOrder(bed) > bedOrder(L.bedTo)) notes.push(`就寝予定 ${dayClock(bed, true)}。翌朝の起床 ${L.wake} だと睡眠が短くなる。翌朝の筋トレは原則休養。`);

  // タイムライン
  const blocks = [];
  const T = flowTimes(L, { train, work, bed });
  const put = (k, x = {}) => { if (!flowHidden(L, k)) blocks.push({ ...T[k], label: flowLabel(L, k), kind: FLOW_ITEMS[k].kind, key: k, ...x }); };
  put('wake');
  if (train) put('gym', { label: `${flowLabel(L, 'gym')}（${pd.title}）` });
  if (work) {
    if (T.bizAm.min > 0) put('bizAm');
    if (T.prep.t !== fromMin(toMin(T.prep.e))) put('prep');
    put('work');
    put('bizPm', { min: null });
  } else {
    put('bizAm', { label: `${flowLabel(L, 'bizAm')}（目標 ${hm(bizTarget)}・好きな時間に分けて良い）` });
  }
  for (const m of mts) blocks.push({ t: m.start || '', e: m.end || '', label: `面談：${m.with || ''}${m.title ? `（${m.title}）` : ''}`, kind: 'meet', id: m.id });
  blocks.push({ t: bed || (train || work ? L.bedTo : `${dayClock(L.bedFrom)}〜${dayClock(L.bedTo, true)}`), label: bed ? '就寝予定' : flowLabel(L, 'bed'), kind: 'bed', key: 'bed' });
  const order = (b) => (toMin(b.t) == null ? 99999 : dayMin(b.t, b.kind === 'bed'));
  blocks.sort((a, b) => order(a) - order(b));

  return {
    date, dow, mode, work, train, trainWhy, pd, bizTarget, meetings: mts, bed, notes, blocks, night, short,
    override: o, inPeriod: inPeriod(L, date),
    actual: { trained: trainedOn(d, date), bizMin: bizDone(d, date), rec: d.recByDate[date] || null },
  };
}

// 週のまとめ（月曜始まり）。予定と実績を分ける
export function weekSummary(d, plan, date, t = today()) {
  const ws = weekStart(date);
  const days = Array.from({ length: 7 }, (_, i) => daySchedule(d, plan, addDays(ws, i)));
  const L = d.life;
  const trainedCount = days.filter((x) => x.actual.trained).length;
  const trainPlanned = days.filter((x) => x.train).length;
  const bizMin = days.reduce((a, x) => a + x.actual.bizMin, 0);
  const wakeTarget = toMin(L.wake);
  const passed = days.filter((x) => x.date <= t);
  const wakeRec = passed.filter((x) => x.actual.rec?.wakeTime);
  const wakeOk = wakeRec.filter((x) => toMin(x.actual.rec.wakeTime) <= wakeTarget + 10).length;
  const sleepRec = passed.filter((x) => x.actual.rec?.sleepMin != null);
  const sleepAvg = sleepRec.length ? Math.round(sleepRec.reduce((a, x) => a + x.actual.rec.sleepMin, 0) / sleepRec.length) : null;
  const weightDays = new Set(d.weights.filter((w) => w.date >= ws && w.date <= addDays(ws, 6) && w.date <= t).map((w) => w.date)).size;
  const periodDays = days.filter((x) => x.inPeriod);
  const remainDays = periodDays.filter((x) => x.date >= t).length;
  // 期間の途中から始まる週・終わる週は、期間内の日数で按分（例：開始週が1日なら3時間）
  const bizTarget = Math.round((L.bizWeekMin * periodDays.length) / 7);
  const bizLeft = Math.max(0, bizTarget - bizMin);
  return {
    ws, days, mode: weekMode(d, ws), bizTarget, periodDays: periodDays.length, trainedCount, trainPlanned, bizMin, bizLeft, remainDays,
    bizPerDayNeeded: remainDays > 1 ? Math.ceil(bizLeft / remainDays) : null,
    wakeOk, wakeRecorded: wakeRec.length, passedDays: passed.length, sleepAvg, sleepRecorded: sleepRec.length, weightDays,
  };
}

export const daysUntil = (life, t = today()) => Math.round((parseDate(life.until) - parseDate(t)) / 86400000);

// 書き込み
export async function setDayPlan(date, patch) {
  const all = await db.getSetting('dayPlans', {});
  const next = { ...(all[date] || {}), ...patch };
  Object.keys(next).forEach((k) => (next[k] == null || next[k] === false || next[k] === '') && delete next[k]);
  if (Object.keys(next).length) all[date] = next; else delete all[date];
  await db.setSetting('dayPlans', all);
}
export async function setWeekMode(date, mode) { const all = await db.getSetting('weekModes', {}); all[weekStart(date)] = mode; await db.setSetting('weekModes', all); }
export async function addBizLog(log) {
  const all = await db.getSetting('bizLogs', []);
  all.push({ id: db.uid(), createdAt: new Date().toISOString(), ...log });
  await db.setSetting('bizLogs', all);
}
export async function updateBizLog(id, patch) { const all = await db.getSetting('bizLogs', []); const i = all.findIndex((l) => l.id === id); if (i >= 0) { all[i] = { ...all[i], ...patch }; await db.setSetting('bizLogs', all); } }
export async function deleteBizLog(id) { await db.setSetting('bizLogs', (await db.getSetting('bizLogs', [])).filter((l) => l.id !== id)); }
export async function saveMeeting(m) {
  const all = await db.getSetting('meetings', []);
  if (m.id) { const i = all.findIndex((x) => x.id === m.id); if (i >= 0) all[i] = { ...all[i], ...m }; else all.push(m); }
  else all.push({ ...m, id: db.uid(), createdAt: new Date().toISOString() });
  await db.setSetting('meetings', all);
}
export async function deleteMeeting(id) { await db.setSetting('meetings', (await db.getSetting('meetings', [])).filter((m) => m.id !== id)); }
export const slotOf = (date = new Date()) => { const x = dayHour(date); return x < 12 ? 'morning' : x >= 21 ? 'night' : 'other'; };
export const SLOT_JP = { morning: '朝', night: '夜', other: 'その他' };
