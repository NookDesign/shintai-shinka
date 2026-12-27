// 筋トレプログラム「バルクアップ70」（2026-12-15 本人の最終指示書で正式採用。以前の計画は trainingPlanHistory に保存）
// ・計画は settings ストアのキー trainingPlan に保存（DBスキーマ変更なし）。本人が後から編集できる。
// ・既存の種目・記録は変更しない。計画にある種目で未登録のものだけ新規作成する（同名の種目は既存を使う）。
// ・週4回（土 下半身・日 上半身A・火 上半身B・水 上半身C）。曜日の変更は本人の指示があった場合のみ。脚は週1回。
import * as db from './db.js';
import { today, trainToday, addDays, weekStart, parseDate, avg } from './util.js';

export const PLAN_KEY = 'trainingPlan';
export const PLAN_LOG_KEY = 'trainingPlanLog';
export const DOW_JP = ['日', '月', '火', '水', '木', '金', '土'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月→日
export const FOCUS_PARTS = ['胸', '背中', '肩', '二頭筋', '三頭筋', '脚'];
export const REST_TEXT = { big: '休憩 2〜3分', small: '休憩 60〜120秒' };

const it = (name, part, equipment, sets, repLo, repHi, rest, extra = {}) => ({ name, part, equipment, sets, repLo, repHi, rest, ...extra });

// 以前の計画（v1：自宅、v2/v3：ジム用 上半身のみ、v4：バルクアップ70 初版）は settings.trainingPlanHistory に保存して残す。
// aliases：同じマシンの旧名。旧名の種目に記録があればその種目を引き継ぐ（記録を分断しない）。
// v5（2026-12-15 再設計指示書）：下半身・上半身・押す日・引く日。上半身の各部位を週2回、火（押す）と水（引く）で同じ筋肉を使わない。
// ジム利用は最大60分（準備5・本番48〜50・片付け3）。移動 往復10は別。設備は店舗の公式掲載設備から（ベンチ台・アタッチメントは現地確認）。
const T = (main = 48) => ({ move: 10, warmup: 5, main, cleanup: 3 });
const WU = '本番の約50%で10回、約75%で5回（本番のセットに数えない）';
export const DEFAULT_PLAN = {
  version: 5,
  kind: 'gym',
  name: 'バルクアップ70 第2版（下半身・上半身・押す日・引く日／週4回）',
  gym: 'エニタイムフィットネス松山大街道店',
  adoptedAt: '2026-12-15',
  focus: ['上半身全体', '胸（厚み）', '背中（広がりと厚み）', '肩（横幅）', '腕（太さ）', '脚（週1回・全身のバランス）'],
  weeklyTarget: 4, weeklyMin: 4, // 必ず土・日・火・水の週4回
  plannedMin: 60, // ジム利用の上限（移動を除く）。目標時間ではない
  reviewWeeks: [4], // 4週間ごとにプログラム全体を評価
  intensity: 'rir',
  days: {
    6: { title: '下半身の日（脚・体幹）', short: '下半身', purpose: '脚・お尻・ふくらはぎ・体幹。週1回の脚の日。翌日の上半身に疲れを残しにくいマシン中心', time: T(48), items: [
      it('レッグプレス', '脚', 'マシン', 4, 8, 12, 'big', { warmup: WU, note: '膝とつま先の向きをそろえ、腰がシートから浮かない深さまで。' }),
      it('レッグカール', '脚', 'マシン', 3, 10, 15, 'small'),
      it('レッグエクステンション', '脚', 'マシン', 3, 12, 15, 'small'),
      it('スミスマシン カーフレイズ', 'ふくらはぎ', 'スミスマシン', 3, 10, 15, 'small', { note: '下で1秒止めて反動を使わない。' }),
      it('ケーブルクランチ', '腹', 'ケーブル', 2, 10, 15, 'small'),
    ] },
    0: { title: '上半身の日（胸・背中）', short: '上半身', purpose: '胸と背中の基本種目。カールとプレスダウンは交互に行って時間を短縮', time: T(48), items: [
      it('ベンチプレス', '胸', 'バーベル', 3, 6, 10, 'big', { startWeight: 20, warmup: WU, note: 'パワーラックでセーフティバーを必ず使う。20kgはフォーム確認の重量。' }),
      it('ラットプルダウン', '背中', 'マシン', 3, 8, 12, 'big', { note: 'アイソラテラル・フロントラットプルダウンを使用。' }),
      it('インクラインチェストプレス', '胸', 'マシン', 2, 8, 12, 'big', { note: 'アイソラテラル・インクラインプレスを使用。' }),
      it('Tバーロウ', '背中', 'マシン', 2, 8, 12, 'big'),
      it('ダンベルカール', '二頭筋', 'ダンベル', 2, 10, 15, 'small', { aliases: ['アームカール'], note: '次のプレスダウンと交互に行う（種目間の休憩なし、1周ごとに60〜90秒）。' }),
      it('ケーブルプレスダウン', '三頭筋', 'ケーブル', 2, 10, 15, 'small', { aliases: ['プレスダウン'], note: 'ダンベルカールと交互に行う。' }),
    ] },
    1: { rest: true, title: '休息', purpose: '筋肉の回復を優先する', items: [] },
    2: { title: '押す日（胸・肩・三頭筋）', short: '押す日', purpose: '押す種目の日。胸の2回目、肩の前と横、三頭筋。翌日（水）は引く種目なので同じ筋肉を使わない', time: T(50), items: [
      it('インクラインチェストプレス', '胸', 'マシン', 3, 8, 12, 'big', { warmup: WU, note: 'アイソラテラル・インクラインプレスを使用。' }),
      it('ショルダープレス', '肩', 'マシン', 3, 8, 12, 'big'),
      it('ペクトラルフライ', '胸', 'マシン', 3, 10, 15, 'small', { aliases: ['ペックデック'] }),
      it('ダンベルサイドレイズ', '肩', 'ダンベル', 3, 12, 20, 'small', { aliases: ['サイドレイズ'] }),
      it('ケーブルプレスダウン', '三頭筋', 'ケーブル', 3, 10, 15, 'small', { aliases: ['プレスダウン'], note: '時間が足りない日はこの種目を2セットにする。' }),
    ] },
    3: { title: '引く日（背中・肩・二頭筋）', short: '引く日', purpose: '引く種目の日。背中の2回目、肩の後ろと横、二頭筋。前日（火）に使った胸・三頭筋は休める', time: T(49), items: [
      it('ラットプルダウン', '背中', 'マシン', 3, 8, 12, 'big', { warmup: WU, note: 'アイソラテラル・フロントラットプルダウンを使用。' }),
      it('ワンハンドダンベルロウ', '背中', 'ダンベル', 3, 8, 12, 'big', { note: '左右それぞれ。ベンチ台がなければケーブルの片手ロウに替える。' }),
      it('リアデルトフライ', '肩', 'マシン', 3, 12, 15, 'small', { note: 'ペクトラルフライ/リアデルトのマシンを逆向きで使用。' }),
      it('ケーブルサイドレイズ', '肩', 'ケーブル', 2, 12, 20, 'small', { note: '左右それぞれ。' }),
      it('ダンベルカール', '二頭筋', 'ダンベル', 3, 10, 15, 'small', { aliases: ['アームカール'] }),
    ] },
    4: { rest: true, title: '休息', purpose: '筋肉の回復を優先する', items: [] },
    5: { rest: true, title: '休息', purpose: '筋肉の回復を優先する（翌日は脚の日）', items: [] },
  },
};
export const PLAN_HISTORY_KEY = 'trainingPlanHistory';
export const plannedMinutes = (d) => (d?.time ? (d.time.move || 0) + d.time.warmup + d.time.main + d.time.cleanup : null);
// 記録する「トレーニング時間」（開始〜終了）の予定＝準備（ウォームアップ）＋筋トレ。移動・片付けは含めない
export const trainingMinutes = (d) => (d?.time ? d.time.warmup + d.time.main : null);
export const gymMinutes = (d) => (d?.time ? d.time.warmup + d.time.main + d.time.cleanup : null);
export const timeText = (d) => (d?.time ? `ジム利用 約${gymMinutes(d)}分（準備${d.time.warmup}・本番${d.time.main}・片付け${d.time.cleanup}）${d.time.move ? `＋移動 往復${d.time.move}分` : ''}` : '');

export const INTENSITY = {
  failure: { label: '全セット限界まで', text: '全セット限界まで追い込む（本人方針）。ただし限界＝正しいフォームで挙げられなくなった所。フォームが崩れた回は数えない。ベンチプレスなどフリーウェイトの複合種目はセーフティバーか補助者を必ず使う。' },
  lastSet: { label: '最終セットだけ限界まで', text: '最終セットは限界まで、それ以外は限界の0〜1回手前で止める。' },
  rir: { label: '限界の1〜2回手前（余力1〜2回）', text: '基本は限界の1〜2回手前（余力1〜2回＝あと1〜2回できる所で止める）。フォームを最優先し、崩れた回は数えない。ベンチプレスはセーフティバーを必ず使う。' },
};
export function planRules(plan) {
  return [
    '最初の2週間は重量を探す期間。余力2〜3回（あと2〜3回できる所）で止め、フォームを固める。',
    '全セットで回数の上限に届き、フォームが崩れていなければ、次回に重量を上げる（ダンベル1段階・マシン1段階・ベンチ2.5kg・レッグプレス5〜10kg）。上げた後に回数が下限を下回ったら前の重量に戻す。',
    (INTENSITY[plan?.intensity] || INTENSITY.rir).text + '補助種目の最終セットだけは余力0〜1回でもいい。',
    '同じ重量と回数が2回続いたら睡眠と食事を確認、3回続いたら回数の範囲か種目を見直す。セット数は増やさない。',
    '休憩：大きな種目（ベンチ・プレス系・プルダウン・ロウ・レッグプレス）は2〜3分、補助種目は60〜90秒。ウォームアップセットは本番に数えない。',
    'ジム利用は最大60分。時間内に終わらない時はフォームや休憩を削らず、最後の補助種目を1セット減らす。',
    '週4回（土 下半身・日 上半身・火 押す日・水 引く日）。曜日の変更は本人の指示がある時だけ。休んだメニューを翌日に詰め込まない。',
    'その日の部位の筋肉痛が強い・睡眠6時間未満・疲労度4以上の日は各種目を1セット減らす。痛みや違和感のある種目は中止して同じ部位の別の種目に替える。',
    '4週間ごとに評価：実施率（16回中15回・計画セットの90%）、筋力（7割の種目で前進）、体重（必要ペースの85%以上）、回復（平均睡眠6時間以上・疲労度4以上が4分の1以下・同じ関節の痛みが2回未満）、栄養（目標達成 週5日以上）、時間（4回中3回が60分以内）。',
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
    await addPlanLog('バルクアップ70 第2版（週4回）を正式採用');
  } else if ((plan.version || 1) < 5 && plan.version >= 2) {
    // v2〜v4 → v5：バルクアップ70 第2版（2026-12-15 再設計指示書）。旧計画は履歴へ保存。記録・種目は消さない
    const hist = await db.getSetting(PLAN_HISTORY_KEY, []);
    hist.push({ ...clone(plan), archivedAt: new Date().toISOString(), archivedDate: today() });
    await db.setSetting(PLAN_HISTORY_KEY, hist);
    const next = await attachExercises({ ...clone(DEFAULT_PLAN), adoptedAt: today() > DEFAULT_PLAN.adoptedAt ? today() : DEFAULT_PLAN.adoptedAt });
    await db.setSetting(PLAN_KEY, next);
    await addPlanLog(`バルクアップ70 第2版（土 下半身・日 上半身・火 押す日・水 引く日、週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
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
    await addPlanLog(`バルクアップ70 第2版（週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
    plan = next;
  }
  // 2026-12-20 本人指示：LOWER のシーテッドレッグプレスを通常のレッグプレスに変更（1度だけ）。
  // 種目データ「レッグプレス」（記録があればその記録）を使う。シーテッドレッグプレスの記録は消さずにその名前のまま残す。
  if (!plan.legPressSwitched) {
    let changed = false;
    for (const d of Object.values(plan.days || {})) for (const item of d.items || []) {
      if (item.name === 'シーテッドレッグプレス') { item.name = 'レッグプレス'; delete item.exerciseId; changed = true; }
    }
    plan.legPressSwitched = true;
    if (changed) await attachExercises(plan);
    await db.setSetting(PLAN_KEY, plan);
    if (changed) await addPlanLog('LOWER のシーテッドレッグプレスを通常のレッグプレスに変更（本人指示）。過去の記録は変更なし');
  }
  // 2026-12-21 本人指示（自己投資：表示は日本語に統一）：英語の見出しだけを1度だけ日本語に置き換える。
  // 種目・セット数・曜日・本人が編集した見出しは変更しない（下の決まった英語表記と完全に一致するものだけ）。
  if (!plan.jaLabels) {
    const TITLE = TITLE_JA;
    const SHORT = { LOWER: '下半身', UPPER: '上半身', PUSH: '押す日', PULL: '引く日' };
    const NAME = { 'BULK UP 70 v2（Lower / Upper / Push / Pull・週4回）': DEFAULT_PLAN.name };
    if (NAME[plan.name]) plan.name = NAME[plan.name];
    for (const d of Object.values(plan.days || {})) {
      if (TITLE[d.title]) d.title = TITLE[d.title];
      if (SHORT[d.short]) d.short = SHORT[d.short];
    }
    plan.jaLabels = true;
    await db.setSetting(PLAN_KEY, plan);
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
// 旧・英語のメニュー名 → 日本語（保存済みの記録は変えず、表示だけ置き換える時にも使う）
const TITLE_JA = { 'LOWER（脚・体幹）': '下半身の日（脚・体幹）', 'UPPER（胸・背中）': '上半身の日（胸・背中）', 'PUSH（胸・肩・三頭筋）': '押す日（胸・肩・三頭筋）', 'PULL（背中・肩・二頭筋）': '引く日（背中・肩・二頭筋）' };
// その週のうちに、そのメニュー（曜日）を実施した日（なければ null）
export const menuDoneDate = (sessions, date, dow) => { const ws = weekStart(date), we = addDays(ws, 6); return sessions.filter((s) => s.planDow === dow && s.date >= ws && s.date <= we && (s.entries || []).length).map((s) => s.date).sort().pop() || null; };
export const menuDoneInWeek = (sessions, date, dow) => !!menuDoneDate(sessions, date, dow);
// その日に実際にやったトレーニングの名前。メニューを選ばず記録した日は、記録した種目の部位で示す（予定の名前で埋めない）
export function trainedTitle(sessions, date, exMap = {}) {
  const ss = sessions.filter((s) => s.date === date && (s.entries || []).length);
  if (!ss.length) return null;
  const names = ss.map((s) => {
    if (s.planTitle) return TITLE_JA[s.planTitle] || s.planTitle;
    const parts = [...new Set(s.entries.map((e) => exMap[e.exerciseId]?.part).filter(Boolean))];
    return parts.length ? `自由メニュー（${parts.join('・')}）` : '自由メニュー';
  });
  return [...new Set(names)].join('＋');
}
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
export function weekReport(plan, sessions, exMap, wkStart, t = trainToday()) {
  const dates = Array.from({ length: 7 }, (_, i) => addDays(wkStart, i));
  const inWeek = sessions.filter((s) => s.date >= dates[0] && s.date <= dates[6] && (s.entries || []).length);
  const days = dates.map((date) => {
    const p = planDay(plan, date);
    const ss = inWeek.filter((s) => s.date === date);
    const trained = ss.length > 0;
    const menu = trainedTitle(ss, date, exMap);
    const movedTo = !trained && isTrainingDay(p) ? menuDoneDate(sessions, date, dowOf(date)) : null;
    const moved = !!movedTo;
    const status = trained ? 'done' : date < (plan.adoptedAt || date) ? 'pre' : moved ? 'moved' : date > t ? 'future' : date === t ? (isTrainingDay(p) ? 'today' : 'rest') : !isTrainingDay(p) ? 'rest' : p.optional ? 'skipOpt' : 'missed';
    return { date, plan: p, trained, status, menu, movedTo };
  });
  const count = days.filter((d) => d.trained).length;
  const vol = inWeek.reduce((a, s) => a + (s.entries || []).reduce((b, e) => b + (e.sets || []).reduce((c2, x) => c2 + (Number(x.weight) || 0) * (Number(x.reps) || 0), 0), 0), 0);
  const startsMid = plan.adoptedAt > dates[0] && plan.adoptedAt <= dates[6];
  const remaining = days.filter((d) => d.date >= t && !d.trained && isTrainingDay(d.plan) && d.status !== 'moved').length;
  return { wkStart, dates, days, count, sets: setsByPart(inWeek, exMap), volume: vol, remaining, startsMid, done: dates[6] < t };
}

// 週4回・週5回の実績比較（計画採用週以降の、終わった週）
export function frequencyComparison(plan, sessions, exMap, weights, t = trainToday()) {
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
  
  return { plan: p, level, notes, parts, recorded: !!rec };
}
