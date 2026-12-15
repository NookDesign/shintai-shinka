// 筋トレプログラム「BULK UP 70」（2026-12-15 本人の最終指示書で正式採用。以前の計画は trainingPlanHistory に保存）
// ・計画は settings ストアのキー trainingPlan に保存（DBスキーマ変更なし）。本人が後から編集できる。
// ・既存の種目・記録は変更しない。計画にある種目で未登録のものだけ新規作成する（同名の種目は既存を使う）。
// ・週4回（土 LOWER・日 UPPER A・火 UPPER B・水 UPPER C）。曜日の変更は本人の指示があった場合のみ。脚は週1回。
import * as db from './db.js';
import { today, addDays, weekStart, parseDate, avg } from './util.js';

export const PLAN_KEY = 'trainingPlan';
export const PLAN_LOG_KEY = 'trainingPlanLog';
export const DOW_JP = ['日', '月', '火', '水', '木', '金', '土'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月→日
export const FOCUS_PARTS = ['胸', '背中', '肩', '二頭筋', '三頭筋', '脚'];
export const REST_TEXT = { big: '休憩 2〜3分', small: '休憩 60〜120秒' };

const it = (name, part, equipment, sets, repLo, repHi, rest, extra = {}) => ({ name, part, equipment, sets, repLo, repHi, rest, ...extra });

// 以前の計画（v1：自宅、v2/v3：ジム用 上半身のみ週4〜5回）は settings.trainingPlanHistory に保存して残す。
// aliases：同じマシンの旧名。旧名の種目に記録があればその種目を引き継ぐ（記録を分断しない）。
// v4（2026-12-15 BULK UP 70 最終指示書）：トレーニング45分（ウォームアップセット込み）。移動 往復10・準備5・片付け5。
// 設備は本人が示した店舗の公式掲載設備から選定（ベンチ台・アタッチメントは現地確認）。
const T = () => ({ move: 10, warmup: 5, main: 45, cleanup: 5 });
export const DEFAULT_PLAN = {
  version: 4,
  kind: 'gym',
  name: 'BULK UP 70（エニタイム松山大街道店・週4回）',
  gym: 'エニタイムフィットネス松山大街道店',
  adoptedAt: '2026-12-15',
  focus: ['上半身全体', '胸（厚み）', '背中（広がり）', '肩（横幅）', '腕（太さ）', '脚（週1回・全身のバランス）'],
  weeklyTarget: 4, weeklyMin: 4, // 必ず土・日・火・水の週4回
  plannedMin: 45, // トレーニング時間の予定（45〜60分の範囲で最大60分）。超えても切り上げさせない
  reviewWeeks: [4, 6], // 4〜6週間ごとにプログラム全体を評価
  intensity: 'rir',
  days: {
    6: { title: 'LOWER（脚・体幹）', short: 'LOWER', purpose: '脚全体・お尻・ふくらはぎ・体幹。週1回の脚の日', time: T(), items: [
      it('シーテッドレッグプレス', '脚', 'マシン', 4, 8, 12, 'big', { warmup: '軽い重量で2セット（10回・6回）', note: '膝とつま先の向きをそろえ、腰がシートから浮かない深さまで。' }),
      it('レッグカール', '脚', 'マシン', 3, 10, 15, 'small'),
      it('レッグエクステンション', '脚', 'マシン', 2, 12, 15, 'small'),
      it('スミスマシン カーフレイズ', 'ふくらはぎ', 'スミスマシン', 2, 10, 15, 'small', { note: '下で1秒止めて反動を使わない。' }),
      it('ケーブルクランチ', '腹', 'ケーブル', 2, 10, 15, 'small'),
    ] },
    0: { title: 'UPPER A（胸・背中）', short: 'UPPER A', purpose: '胸・背中を中心に上半身の基本的な筋力と筋肉量を伸ばす', time: T(), items: [
      it('ベンチプレス', '胸', 'バーベル', 3, 6, 10, 'big', { startWeight: 20, warmup: 'バーのみ10回＋本番の約60%で5回', note: 'パワーラックでセーフティバーを必ず使う。フォーム優先。' }),
      it('ラットプルダウン', '背中', 'マシン', 3, 8, 12, 'big', { note: 'アイソラテラル・フロントラットプルダウンを使用。' }),
      it('インクラインチェストプレス', '胸', 'マシン', 3, 8, 12, 'big', { note: 'アイソラテラル・インクラインプレスを使用。' }),
      it('Tバーロウ', '背中', 'マシン', 3, 8, 12, 'big'),
      it('ペクトラルフライ', '胸', 'マシン', 2, 10, 15, 'small', { aliases: ['ペックデック'] }),
    ] },
    1: { rest: true, title: '休息', purpose: '筋肉の回復を優先する', items: [] },
    2: { title: 'UPPER B（肩・腕）', short: 'UPPER B', purpose: '三角筋の前部・中部・後部をバランスよく、腕を重点的に', time: T(), items: [
      it('ショルダープレス', '肩', 'マシン', 3, 8, 12, 'big', { warmup: '軽い重量で1〜2セット' }),
      it('ダンベルサイドレイズ', '肩', 'ダンベル', 3, 12, 20, 'small', { aliases: ['サイドレイズ'] }),
      it('リアデルトフライ', '肩', 'マシン', 2, 12, 15, 'small', { note: 'ペクトラルフライ/リアデルトのマシンを逆向きで使用。' }),
      it('ダンベルカール', '二頭筋', 'ダンベル', 3, 10, 15, 'small', { aliases: ['アームカール'] }),
      it('ケーブルプレスダウン', '三頭筋', 'ケーブル', 3, 10, 15, 'small', { aliases: ['プレスダウン'] }),
    ] },
    3: { title: 'UPPER C（上半身全体）', short: 'UPPER C', purpose: '上半身全体。日・火の疲労を考え、背中と胸に2回目の刺激、腕は少なめ', time: T(), items: [
      it('ワンハンドダンベルロウ', '背中', 'ダンベル', 3, 8, 12, 'big', { note: 'ベンチに手と膝をついて。ベンチ台は現地確認。' }),
      it('インクラインダンベルプレス', '胸', 'ダンベル', 3, 8, 12, 'big', { note: '前日に肩・三頭筋を使うので、重量は無理に上げない。' }),
      it('ラットプルダウン', '背中', 'マシン', 2, 10, 12, 'big'),
      it('ケーブルサイドレイズ', '肩', 'ケーブル', 2, 12, 20, 'small'),
      it('ハンマーカール', '二頭筋', 'ダンベル', 2, 10, 15, 'small'),
      it('ケーブルオーバーヘッドエクステンション', '三頭筋', 'ケーブル', 2, 10, 15, 'small', { note: 'ロープのアタッチメントは現地確認。なければケーブルプレスダウンで代用。' }),
    ] },
    4: { rest: true, title: '休息', purpose: '筋肉の回復を優先する', items: [] },
    5: { rest: true, title: '休息', purpose: '筋肉の回復を優先する（翌日は脚の日）', items: [] },
  },
};
export const PLAN_HISTORY_KEY = 'trainingPlanHistory';
export const plannedMinutes = (d) => (d?.time ? (d.time.move || 0) + d.time.warmup + d.time.main + d.time.cleanup : null);
// 記録する「トレーニング時間」（開始〜終了）の予定＝準備（ウォームアップ）＋筋トレ。移動・片付けは含めない
export const trainingMinutes = (d) => (d?.time ? d.time.warmup + d.time.main : null);
export const timeText = (d) => (d?.time ? `トレーニング 約${trainingMinutes(d)}分・ジム合計 約${plannedMinutes(d)}分（${d.time.move ? `移動 往復${d.time.move}・` : ''}準備${d.time.warmup}・筋トレ${d.time.main}・片付け${d.time.cleanup}）` : '');

export const INTENSITY = {
  failure: { label: '全セット限界まで', text: '全セット限界まで追い込む（本人方針）。ただし限界＝正しいフォームで挙げられなくなった所。フォームが崩れた回は数えない。ベンチプレスなどフリーウェイトの複合種目はセーフティバーか補助者を必ず使う。' },
  lastSet: { label: '最終セットだけ限界まで', text: '最終セットは限界まで、それ以外は限界の0〜1回手前で止める。' },
  rir: { label: '限界の1〜2回手前（RIR1〜2）', text: '基本は限界の1〜2回手前（RIR1〜2＝あと1〜2回できる所で止める）。フォームを最優先し、崩れた回は数えない。ベンチプレスはセーフティバーを必ず使う。' },
};
export function planRules(plan) {
  return [
    '同じ重量で目標回数の上限を全セットで安定して達成できたら、次回に小さく重量を上げる（ダンベル1〜2kg・マシン1目盛り）。無計画に重量を増やさない。',
    (INTENSITY[plan?.intensity] || INTENSITY.rir).text,
    '休憩：大きな種目（ベンチプレス・レッグプレス・ロウ・プルダウン・プレス系）は2〜3分、補助種目（レイズ・カール・プレスダウン等）は60〜120秒。',
    'ウォームアップセットは本番のセット数に数えない（各日の最初の種目に軽い重量で1〜2セット）。',
    'トレーニングは45分が目安（最大60分）。時間内に終わらない時はフォームや休憩を削らず、最後の補助種目を減らして調整する。',
    '週4回（土 LOWER・日 UPPER A・火 UPPER B・水 UPPER C）。曜日の変更は本人の指示がある時だけ。休んだ種目を翌日に詰め込まない。',
    '関節の痛み・違和感がある種目は中止・変更する。疲労・筋肉痛・睡眠不足が残る日はセット数を減らして軽減する。',
    '毎回、重量・回数・セット・RIR・時間・疲労度・違和感を記録する。4〜6週間ごとにプログラム全体（部位別セット数・重量と回数の伸び・体重・睡眠・食事・回復）を評価して見直す。',
  ];
}

const clone = (o) => JSON.parse(JSON.stringify(o));

// 計画の種目を種目データに結び付ける（未登録だけ作成。既存の種目は変更しない）
async function attachExercises(plan) {
  const all = await db.getAll('exercises');
  const byName = Object.fromEntries(all.map((e) => [e.name, e]));
  for (const d of Object.values(plan.days)) for (const item of d.items || []) {
    if (item.exerciseId && all.some((e) => e.id === item.exerciseId)) continue;
    let ex = byName[item.name];
    if (!ex && item.aliases) {
      // 旧名の種目に記録があれば引き継ぐ（記録を分断しない）
      const used = new Set((await db.getAll('sessions')).flatMap((x) => (x.entries || []).map((e) => e.exerciseId)));
      ex = item.aliases.map((n) => byName[n]).find((x) => x && used.has(x.id)) || null;
    }
    if (!ex) {
      ex = await db.put('exercises', { name: item.name, part: item.part, equipment: item.equipment, builtin: true, repLo: item.repLo, repHi: item.repHi, source: 'plan' });
      byName[item.name] = ex;
      all.push(ex);
    }
    item.exerciseId = ex.id;
  }
  return plan;
}

export async function getPlan() {
  let plan = await db.getSetting(PLAN_KEY, null);
  if (!plan) {
    plan = await attachExercises(clone(DEFAULT_PLAN));
    await db.setSetting(PLAN_KEY, plan);
    await addPlanLog('BULK UP 70（週4回）を正式採用');
  } else if ((plan.version || 1) < 4 && plan.version >= 2) {
    // v2/v3 → v4：BULK UP 70（2026-12-15 本人の最終指示書）。旧計画は履歴へ保存。記録・種目は消さない
    const hist = await db.getSetting(PLAN_HISTORY_KEY, []);
    hist.push({ ...clone(plan), archivedAt: new Date().toISOString(), archivedDate: today() });
    await db.setSetting(PLAN_HISTORY_KEY, hist);
    const next = await attachExercises({ ...clone(DEFAULT_PLAN), adoptedAt: today() > DEFAULT_PLAN.adoptedAt ? today() : DEFAULT_PLAN.adoptedAt });
    await db.setSetting(PLAN_KEY, next);
    await addPlanLog(`BULK UP 70（土 LOWER・日 UPPER A・火 UPPER B・水 UPPER C、週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
    plan = next;
  } else if (plan.version === 2) {
    // v2→v3：メニュー・種目・本人設定はそのまま、時間配分だけ新しい値（筋トレ40分・合計60分）に更新
    const hist = await db.getSetting(PLAN_HISTORY_KEY, []);
    hist.push({ ...clone(plan), archivedAt: new Date().toISOString(), archivedDate: today() });
    await db.setSetting(PLAN_HISTORY_KEY, hist);
    for (const d of Object.values(plan.days)) if (d.time) d.time = T();
    plan.version = 3; plan.plannedMin = 60;
    await db.setSetting(PLAN_KEY, plan);
    await addPlanLog('時間配分を更新（移動 往復10・準備5・筋トレ40・片付け5＝約60分）。メニューと記録は変更なし');
  } else if ((plan.version || 1) < 2) {
    // 旧メニューを履歴へ保存し、ジム用メニューに切り替える（強度などの本人設定は引き継ぐ）
    const hist = await db.getSetting(PLAN_HISTORY_KEY, []);
    hist.push({ ...plan, archivedAt: new Date().toISOString(), archivedDate: today() });
    await db.setSetting(PLAN_HISTORY_KEY, hist);
    const next = await attachExercises({ ...clone(DEFAULT_PLAN), adoptedAt: today() > DEFAULT_PLAN.adoptedAt ? today() : DEFAULT_PLAN.adoptedAt });
    await db.setSetting(PLAN_KEY, next);
    await addPlanLog(`BULK UP 70（週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
    plan = next;
  }
  return plan;
}
export async function getPlanHistory() { return db.getSetting(PLAN_HISTORY_KEY, []);
}
export async function savePlan(plan, logText) {
  await attachExercises(plan);
  plan.updatedAt = new Date().toISOString();
  await db.setSetting(PLAN_KEY, plan);
  if (logText) await addPlanLog(logText);
}
export async function resetPlan() {
  const plan = await attachExercises(clone(DEFAULT_PLAN));
  plan.adoptedAt = (await db.getSetting(PLAN_KEY, null))?.adoptedAt || DEFAULT_PLAN.adoptedAt;
  await db.setSetting(PLAN_KEY, plan);
  await addPlanLog('メニューを初期の正式計画に戻した');
  return plan;
}
export async function getPlanLog() { return db.getSetting(PLAN_LOG_KEY, []); }
async function addPlanLog(text) { const l = await getPlanLog(); l.push({ at: new Date().toISOString(), date: today(), text }); await db.setSetting(PLAN_LOG_KEY, l); }

export const dowOf = (date) => parseDate(date).getDay();
export const planDay = (plan, date) => plan?.days?.[dowOf(date)] || { rest: true, title: '休息', items: [] };
export const isTrainingDay = (d) => !d.rest && (d.items || []).length > 0;
// 選べるメニュー（休息日以外。月→日の順）
export const menuChoices = (plan) => WEEK_ORDER.filter((d) => isTrainingDay(plan.days[d] || {})).map((d) => ({ dow: d, ...plan.days[d] }));
// その週のうちに、そのメニュー（曜日）が別の日に実施済みか
export const menuDoneInWeek = (sessions, date, dow) => { const ws = weekStart(date), we = addDays(ws, 6); return sessions.some((s) => s.planDow === dow && s.date >= ws && s.date <= we && (s.entries || []).length); };
export const itemName = (item, exMap) => item.name || exMap?.[item.exerciseId]?.name || '種目';

// ---- 部位別セット数（直接＝1、複合種目による間接刺激＝0.5で換算） ----
export function secondaryParts(ex) {
  if (!ex) return [];
  if (Array.isArray(ex.secondary)) return ex.secondary;
  const n = ex.name || '';
  if (ex.part === '胸' && /プレス|腕立て|ディップス/.test(n)) return ['肩', '三頭筋'];
  if (ex.part === '背中' && /ロウ|プルダウン|懸垂|チンニング|プルアップ/.test(n)) return ['二頭筋'];
  if (ex.part === '肩' && /プレス/.test(n)) return ['三頭筋'];
  return [];
}
const emptySets = () => Object.fromEntries(FOCUS_PARTS.map((p) => [p, { direct: 0, indirect: 0 }]));
export function setsByPart(sessions, exMap) {
  const out = emptySets();
  for (const s of sessions) for (const e of s.entries || []) {
    const ex = exMap[e.exerciseId]; if (!ex) continue;
    const n = (e.sets || []).filter((x) => Number(x.reps) > 0).length; if (!n) continue;
    (out[ex.part] = out[ex.part] || { direct: 0, indirect: 0 }).direct += n;
    for (const p of secondaryParts(ex)) (out[p] = out[p] || { direct: 0, indirect: 0 }).indirect += n * 0.5;
  }
  return out;
}
export function plannedSetsByPart(plan, exMap, { includeOptional = true } = {}) {
  const out = emptySets();
  for (const d of Object.values(plan.days)) {
    if (d.rest || (d.optional && !includeOptional)) continue;
    for (const item of d.items || []) {
      const ex = exMap[item.exerciseId] || { name: item.name, part: item.part };
      (out[ex.part] = out[ex.part] || { direct: 0, indirect: 0 }).direct += Number(item.sets) || 0;
      for (const p of secondaryParts(ex)) (out[p] = out[p] || { direct: 0, indirect: 0 }).indirect += (Number(item.sets) || 0) * 0.5;
    }
  }
  return out;
}

// ---- 週のまとめ（月曜始まり） ----
export function weekReport(plan, sessions, exMap, wkStart, t = today()) {
  const dates = Array.from({ length: 7 }, (_, i) => addDays(wkStart, i));
  const inWeek = sessions.filter((s) => s.date >= dates[0] && s.date <= dates[6] && (s.entries || []).length);
  const days = dates.map((date) => {
    const p = planDay(plan, date);
    const ss = inWeek.filter((s) => s.date === date);
    const trained = ss.length > 0;
    const menu = ss.find((s) => s.planTitle)?.planTitle || null;
    const moved = !trained && isTrainingDay(p) && menuDoneInWeek(sessions, date, dowOf(date));
    const status = trained ? 'done' : date < (plan.adoptedAt || date) ? 'pre' : moved ? 'moved' : date > t ? 'future' : date === t ? (isTrainingDay(p) ? 'today' : 'rest') : !isTrainingDay(p) ? 'rest' : p.optional ? 'skipOpt' : 'missed';
    return { date, plan: p, trained, status, menu };
  });
  const count = days.filter((d) => d.trained).length;
  const vol = inWeek.reduce((a, s) => a + (s.entries || []).reduce((b, e) => b + (e.sets || []).reduce((c2, x) => c2 + (Number(x.weight) || 0) * (Number(x.reps) || 0), 0), 0), 0);
  const startsMid = plan.adoptedAt > dates[0] && plan.adoptedAt <= dates[6];
  const remaining = days.filter((d) => d.date >= t && !d.trained && isTrainingDay(d.plan) && d.status !== 'moved').length;
  return { wkStart, dates, days, count, sets: setsByPart(inWeek, exMap), volume: vol, remaining, startsMid, done: dates[6] < t };
}

// 週4回・週5回の実績比較（計画採用週以降の、終わった週）
export function frequencyComparison(plan, sessions, exMap, weights, t = today()) {
  const first = weekStart(plan.adoptedAt || t);
  const cur = weekStart(t);
  const wAvg = (ws) => avg(weights.filter((w) => w.date >= ws && w.date <= addDays(ws, 6)).map((w) => w.weight));
  const weeks = [];
  for (let ws = first; ws < cur; ws = addDays(ws, 7)) {
    const r = weekReport(plan, sessions, exMap, ws, t);
    const a = wAvg(ws), b = wAvg(addDays(ws, -7));
    const direct = Object.values(r.sets).reduce((s, x) => s + x.direct, 0);
    weeks.push({ ws, count: r.count, direct, volume: r.volume, wDiff: a != null && b != null ? a - b : null });
  }
  const group = (f) => { const g = weeks.filter(f); return { n: g.length, direct: avg(g.map((x) => x.direct)), volume: avg(g.map((x) => x.volume)), wDiff: avg(g.map((x) => x.wDiff).filter((x) => x != null)) }; };
  return { weeks, g5: group((x) => x.count >= 5), g4: group((x) => x.count === 4), g3: group((x) => x.count <= 3) };
}

// ---- 今日の判断（休息・疲労管理） ----
// rec: 今日の回復記録、recPrev: 前日の回復記録、yesterdayReport: 昨日の状態
export function todayAdvice(plan, date, { rec = null, sessions = [], exMap = {}, latestWeight = null, menuDow = null } = {}) {
  const scheduled = planDay(plan, date);
  const p = menuDow != null && plan.days[menuDow] ? plan.days[menuDow] : scheduled;
  const notes = [];
  const parts = [...new Set((p.items || []).map((i) => exMap[i.exerciseId]?.part || i.part))];
  let level = 'go'; // go / lighten / rest
  if (p !== scheduled && isTrainingDay(p)) notes.push(`今日の予定「${scheduled.title}」を「${p.title}」に変更。同じ部位を連日やっていないか、部位別の最終トレーニングを確認。`);
  if (!isTrainingDay(p)) { level = 'rest'; notes.push(`今日は休息日（${p.purpose || '回復を優先'}）。休むのも計画のうち。`); }
  if (rec) {
    if (rec.sick || rec.condition === 1) { level = 'rest'; notes.push('体調不良の記録あり。今日は休む。'); }
    const pain = (rec.painParts || []).filter((x) => parts.includes(x));
    if (rec.pain) notes.push(pain.length ? `痛みのある部位（${pain.join('・')}）の種目は中止・変更する。` : `痛みの記録あり（${(rec.painParts || []).join('・') || '部位未入力'}）。痛む動きの種目は中止・変更する。`);
    const sm = rec.soreMap && Object.keys(rec.soreMap).length ? rec.soreMap : null;
    if (sm && isTrainingDay(p)) {
      const at = (lv) => parts.filter((x) => sm[x] === lv);
      const strong = at(3), mid = at(2), light = at(1);
      if (strong.length && level !== 'rest') {
        level = 'lighten';
        const alt = menuChoices(plan).filter((m) => m.title !== p.title && [...new Set(m.items.map((i) => exMap[i.exerciseId]?.part || i.part))].every((x) => (sm[x] ?? 0) <= 1)).map((m) => m.title);
        notes.push(`筋肉痛が強い部位（${strong.join('・')}）がメニューに入っている。その部位は今日は休む。${alt.length ? `おすすめ：「${alt.join('」「')}」に変更。` : '筋肉痛の少ないメニューがないので、今日は休息にする。'}`);
      }
      if (mid.length && level !== 'rest') { if (level === 'go') level = 'lighten'; notes.push(`筋肉痛が中程度（${mid.join('・')}）。重量は前回と同じまで、その部位の種目はセット数を1つ減らす。`); }
      if (light.length) notes.push(`軽い筋肉痛（${light.join('・')}）。ウォームアップを丁寧にすれば予定どおりでいい。`);
    } else {
      const sore = rec.soreness >= 4 ? (rec.soreParts || []).filter((x) => parts.includes(x)) : [];
      if (sore.length && level !== 'rest') { level = 'lighten'; notes.push(`筋肉痛が強い部位（${sore.join('・')}）がメニューに入っている。各種目のセット数を1つ減らすか、今日は休息にする。`); }
    }
    if (rec.fatigue >= 4 && level !== 'rest') { level = 'lighten'; notes.push('疲労感が強い。重量は前回と同じまで、セット数を各1つ減らして軽減する。'); }
    else if (rec.fatigue === 3 && level !== 'rest') notes.push('疲労は中程度。無理に重量を上げず、フォームを崩さない範囲で限界まで。');
    if (rec.sleepMin != null && rec.sleepMin <= 330 && isTrainingDay(p)) { level = 'rest'; notes.push(`睡眠${Math.floor(rec.sleepMin / 60)}時間${rec.sleepMin % 60 ? `${rec.sleepMin % 60}分` : ''}（5時間30分以下）。朝の筋トレは原則休養。睡眠を削ってまでトレーニングしない。`); }
    else if (rec.sleepMin != null && rec.sleepMin < 360 && level !== 'rest') { level = 'lighten'; notes.push('睡眠6時間未満。自己ベストや重量アップには挑まない。'); }
  }
  // 昨日が予定日で未実施でも、今日に詰め込まない
  const y = addDays(date, -1), yp = planDay(plan, y);
  if (y >= (plan.adoptedAt || y) && isTrainingDay(yp) && !yp.optional && !sessions.some((s) => s.date === y && (s.entries || []).length) && !menuDoneInWeek(sessions, y, dowOf(y))) {
    notes.push(`昨日（${DOW_JP[dowOf(y)]}）の「${yp.title}」は未実施。今日に詰め込まない。${isTrainingDay(p) ? `今日は予定どおり「${p.title}」。` : ''}`);
  }
  if (p.optional && isTrainingDay(p)) notes.push('この日は追加メニュー。余裕がない週は休養でいい。');
  if (latestWeight != null && plan.noLegsUntilKg && latestWeight >= plan.noLegsUntilKg) notes.push(`${plan.noLegsUntilKg}kgに到達。脚トレ・ランニング・HYROX対策の追加を相談しよう（自動では追加しない）。`);
  if (dowOf(date) === 3 && isTrainingDay(p) && sessions.some((s) => s.date === addDays(date, -1) && (s.entries || []).length)) notes.push('昨日は肩・腕。今日の腕と押す種目は重量を無理に上げず、RIR2で止める。');
  return { plan: p, level, notes, parts, recorded: !!rec };
}
