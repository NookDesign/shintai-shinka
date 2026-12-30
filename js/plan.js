// 筋トレプログラム「バルクアップ70」（2026-12-30 本人の再設計指示書で第3版。以前の計画は trainingPlanHistory に保存）
// ・計画は settings ストアのキー trainingPlan に保存（DBスキーマ変更なし）。本人が後から編集できる。
// ・既存の種目・記録は変更しない。計画にある種目で未登録のものだけ新規作成する（同名の種目は既存を使う）。
// ・週4回（土 下半身・日 上半身A・火 上半身B・水 上半身C）。曜日の変更は本人の指示があった場合のみ。脚は週1回。
import * as db from './db.js';
import { today, addDays, weekStart, parseDate, avg } from './util.js';

export const PLAN_KEY = 'trainingPlan';
export const PLAN_LOG_KEY = 'trainingPlanLog';
export const DOW_JP = ['日', '月', '火', '水', '木', '金', '土'];
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 月→日
export const FOCUS_PARTS = ['胸', '背中', '肩', '二頭筋', '三頭筋', '脚'];
export const REST_TEXT = { big: '休憩 2〜3分', small: '休憩 60〜120秒' };
// 種目ごとの休憩（v6から秒で保存。秒がない以前の計画・記録は big/small の幅で表示）
export const restText = (i) => (i?.restSec > 0 ? `休憩 ${i.restSec}秒` : REST_TEXT[i?.rest] || '');
export const restMin = (i) => (i?.restSec > 0 ? i.restSec / 60 : i?.rest === 'big' ? 2.5 : 1.5);
// 目標の余力（RIR）。種目ごとに変えられる。基本は1〜2回
export const DEFAULT_RIR = [1, 2];
export const RIR_CHOICES = [[0, 1], [1, 2], [2, 3]];
export const itemRir = (i) => (Array.isArray(i?.rir) && i.rir.length === 2 ? i.rir : DEFAULT_RIR);

const it = (name, part, equipment, sets, repLo, repHi, rest, extra = {}) => ({ name, part, equipment, sets, repLo, repHi, rest, ...extra });

// 以前の計画（v1：自宅、v2/v3：ジム用 上半身のみ、v4：バルクアップ70 初版）は settings.trainingPlanHistory に保存して残す。
// aliases：同じマシンの旧名。旧名の種目に記録があればその種目を引き継ぐ（記録を分断しない）。
// v5（2026-12-15）：下半身・上半身・押す日・引く日の第2版。
// v6（2026-12-30 本人の再設計指示書）：曜日はそのまま、種目・セット・回数・休憩（秒）を指示書どおりに変更。肩は前部・中部・後部を分け、中部と後部を重点にする。
// machine：店舗の公式設備ページの名称（2026-12-30 確認）。alts：その器具が使えない時の代替種目。uni：左右別に行う（時間の見積もり用）。step：重量の増加幅（kg）。
const r6 = (name, part, equipment, sets, repLo, repHi, restSec, machine, extra = {}) => it(name, part, equipment, sets, repLo, repHi, restSec >= 120 ? 'big' : 'small', { restSec, rir: [...DEFAULT_RIR], step: equipment === 'ダンベル' ? 1 : 2.5, machine, ...extra });
export const GYM_SOURCE = { url: 'https://www.anytimefitness.co.jp/okaido/facility/', checkedAt: '2026-12-30' };
// 2026-12-31 本人指示：アイソラテラル系は定番の基本種目に置き換える（マシンは代替として残す）
const LAT_ALTS = ['アイソラテラルフロントラットプルダウン', '懸垂'];
const INC = { alts: ['アイソラテラルインクラインプレス'], note: 'ベンチの角度は30度前後。重量はダンベル1個分で記録する。' };
const BASIC_SWAP = {
  アイソラテラルフロントラットプルダウン: { name: 'ラットプルダウン', part: '背中', equipment: 'マシン', machine: 'ラットプルダウン', alts: LAT_ALTS, step: 2.5 },
  アイソラテラルインクラインプレス: { name: 'インクラインダンベルプレス', part: '胸', equipment: 'ダンベル', machine: 'ダンベル＋アジャスタブルベンチ', step: 1, ...INC },
};
const WU = '本番の約50%で10回、約75%で5回';
// 本番の推定時間（分）：1セット45秒（左右別は90秒）＋休憩＋種目の移動・準備1.5分
export const estimateMain = (d) => Math.round((d.items || []).reduce((a, i) => a + (Number(i.sets) || 0) * ((i.uni ? 1.5 : 0.75) + restMin(i)) + 1.5, 0));
const day6 = (d) => ({ ...d, time: { move: 10, warmup: 5, main: estimateMain(d), cleanup: 3 } });
export const DEFAULT_PLAN = {
  version: 6,
  kind: 'gym',
  name: 'バルクアップ70 第3版（下半身・上半身・押す日・引く日／週4回）',
  gym: 'エニタイムフィットネス松山大街道店',
  adoptedAt: '2026-12-30',
  focus: ['肩幅（三角筋中部）', '胸の厚み', '背中の広がりと厚み', '腕の太さ', '下半身もバランスよく'],
  weeklyTarget: 4, weeklyMin: 4, // 土・日・火・水の週4回
  plannedMin: 60, // 1回45〜60分が目安
  reviewWeeks: [4], // 最初の4〜6週間は開始設定。4週間ごとに見直す
  intensity: 'rir',
  days: {
    6: day6({ title: '下半身の日（脚・体幹）', short: '下半身', purpose: '太ももの前と裏、ふくらはぎ、腹筋を発達させる', items: [
      r6('レッグプレス', '脚', 'マシン', 3, 8, 12, 120, 'リニアレッグプレス', { step: 5, warmup: WU, alts: ['シーテッドレッグプレス'], note: '膝とつま先の向きをそろえ、腰がシートから浮かない深さまで。' }),
      r6('シーテッドレッグカール', '脚', 'マシン', 3, 10, 15, 90, 'レッグカール', { aliases: ['レッグカール'], alts: ['ルーマニアンデッドリフト'] }),
      r6('レッグエクステンション', '脚', 'マシン', 2, 10, 15, 90, 'レッグエクステンション', { alts: ['ブルガリアンスクワット'] }),
      r6('スミスカーフレイズ', 'ふくらはぎ', 'スミスマシン', 2, 12, 20, 60, 'バーティカルスミスマシン', { aliases: ['スミスマシン カーフレイズ'], alts: ['レッグプレスでのカーフレイズ'], note: '下で1秒止めて反動を使わない。' }),
      r6('アブドミナル', '腹', 'マシン', 3, 10, 15, 60, 'アブドミナル', { alts: ['ケーブルクランチ', 'クランチ'] }),
    ] }),
    0: day6({ title: '上半身の日（胸・背中・肩）', short: '上半身', purpose: '胸の厚み、背中の広がり、肩幅の強化', items: [
      r6('ベンチプレス', '胸', 'バーベル', 3, 6, 10, 150, 'パワーラック＋アジャスタブルベンチ', { startWeight: 20, warmup: WU, alts: ['チェストプレス', 'ダンベルプレス'], note: 'セーフティバーを必ず使う。フォームが崩れる前に止める。' }),
      r6('ラットプルダウン', '背中', 'マシン', 3, 8, 12, 120, 'ラットプルダウン', { alts: LAT_ALTS }),
      r6('インクラインダンベルプレス', '胸', 'ダンベル', 2, 8, 12, 120, 'ダンベル＋アジャスタブルベンチ', INC),
      r6('Tバーロウ', '背中', 'マシン', 2, 8, 12, 120, 'Tバーロウ', { alts: ['ローマシン'] }),
      r6('ペクトラルフライ', '胸', 'マシン', 2, 10, 15, 90, 'ペクトラルフライ/リアデルト', { aliases: ['ペックデック'], alts: ['ケーブルフライ'] }),
      r6('ケーブルサイドレイズ', '肩', 'ケーブル', 2, 12, 20, 60, 'ケーブルクロスオーバー', { uni: true, alts: ['ダンベルサイドレイズ'], note: '左右それぞれ。' }),
    ] }),
    1: { rest: true, title: '休息', purpose: '筋肉の回復を優先する', items: [] },
    2: day6({ title: '押す日（胸・肩・三頭筋）', short: '押す日', purpose: '肩の中部の発達、胸の補強、三頭筋の強化。肩の前部はプレスで刺激する', items: [
      r6('ショルダープレス', '肩', 'マシン', 2, 8, 12, 120, 'ショルダープレス', { warmup: WU, alts: ['ダンベルショルダープレス'], note: 'フォームが崩れる前に止める。肩が痛む角度は避ける。' }),
      r6('ダンベルサイドレイズ', '肩', 'ダンベル', 3, 12, 20, 60, 'ダンベル（1〜50kg）', { aliases: ['サイドレイズ'], alts: ['ケーブルサイドレイズ'] }),
      r6('チェストプレス', '胸', 'マシン', 2, 8, 12, 120, 'チェストプレス', { alts: ['ダンベルプレス'] }),
      r6('ケーブルプレスダウン', '三頭筋', 'ケーブル', 3, 10, 15, 60, 'ケーブルクロスオーバー', { aliases: ['プレスダウン'], alts: ['ディップス'] }),
      r6('オーバーヘッドエクステンション', '三頭筋', 'ケーブル', 2, 10, 15, 60, 'ケーブルクロスオーバー', { alts: ['フレンチプレス'], note: 'ケーブルで行う想定。ダンベルなら「フレンチプレス」で記録する。' }),
    ] }),
    3: day6({ title: '引く日（背中・後ろ肩・二頭筋）', short: '引く日', purpose: '背中の厚み、肩の後部、二頭筋と腕橈骨筋（前腕の親指側）の強化', items: [
      r6('ワンハンドダンベルロウ', '背中', 'ダンベル', 3, 8, 12, 90, 'ダンベル＋アジャスタブルベンチ', { uni: true, warmup: WU, alts: ['ローマシン'], note: '左右それぞれ。' }),
      r6('ラットプルダウン', '背中', 'マシン', 2, 8, 12, 120, 'ラットプルダウン', { alts: LAT_ALTS }),
      r6('リアデルト（ペックデック）', '肩', 'マシン', 3, 12, 20, 60, 'ペクトラルフライ/リアデルト', { aliases: ['リアデルトフライ'], alts: ['リアレイズ'], note: 'ペクトラルフライのマシンを逆向きで使う。' }),
      r6('シーテッドアームカール', '二頭筋', 'マシン', 3, 8, 12, 60, 'シーテッドアームカール', { alts: ['ダンベルカール'] }),
      r6('ダンベルハンマーカール', '二頭筋', 'ダンベル', 2, 10, 15, 60, 'ダンベル（1〜50kg）', { aliases: ['ハンマーカール'], alts: ['ケーブルのロープハンマーカール'] }),
    ] }),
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
    (INTENSITY[plan?.intensity] || INTENSITY.rir).text + '種目ごとの目標余力は「メニューを編集」で変えられる。',
    'ダブルプログレッション：同じ重量で少しずつ回数を増やす。計画の全セットが回数の上限に届き、目標の余力を守れていたら、次回の重量アップを提案する。上げた後は回数の下限から再スタート。',
    '重量アップは提案だけ。記録画面のボタンを押すまで重量は変わらない。増加幅は器具の最小刻みに合わせる（種目ごとに編集できる）。上げた後に回数が下限に届かなければ、前の重量に戻す。',
    '同じ重量と回数が2回続いたら睡眠と食事を確認、3回続いたら回数の範囲か種目を見直す。',
    '初めての種目の1回目は重量を探す日。余力2〜3回で止めてフォームを固める。ウォームアップは本番のセットに数えない。',
    '1回45〜60分が目安。終わらない時は休憩やフォームを削らず、最後の補助種目を1セット減らす。表示の時間は推定なので、実測を見て調整する。',
    '週4回（土 下半身・日 上半身・火 押す日・水 引く日）、月・木・金は休み。休んだメニューを翌日に詰め込まない。',
    'その日の部位の筋肉痛が強い・睡眠6時間未満・疲労度4以上の日は各種目を1セット減らす。痛みや違和感のある種目は中止して代替種目に替える。',
    '最初の4〜6週間は開始設定。日曜と火曜の胸・肩の疲労、水曜の背中・二頭筋の回復、かかった時間、重量と回数の伸びを見て、セット数を見直す。',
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
    await addPlanLog('バルクアップ70 第3版（週4回）を正式採用');
  } else if ((plan.version || 1) < DEFAULT_PLAN.version && plan.version >= 2) {
    // v2〜v5 → v6：バルクアップ70 第3版（2026-12-30 再設計指示書）。旧計画は履歴へ保存。記録・種目は消さない
    const hist = await db.getSetting(PLAN_HISTORY_KEY, []);
    hist.push({ ...clone(plan), archivedAt: new Date().toISOString(), archivedDate: today() });
    await db.setSetting(PLAN_HISTORY_KEY, hist);
    const next = await attachExercises({ ...clone(DEFAULT_PLAN), adoptedAt: today() > DEFAULT_PLAN.adoptedAt ? today() : DEFAULT_PLAN.adoptedAt });
    // 筋トレの曜日が同じなら、週の回数の判定は前の計画から続ける
    if (trainDows(plan) === trainDows(next)) next.scheduleSince = scheduleSince(plan);
    await db.setSetting(PLAN_KEY, next);
    await addPlanLog(`バルクアップ70 第3版（土 下半身・日 上半身・火 押す日・水 引く日、週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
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
    await addPlanLog(`バルクアップ70 第3版（週4回）を正式採用。旧メニュー「${plan.name}」は履歴に保存`);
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
  // 2026-12-31 本人指示：アイソラテラル系2種目を定番の種目に置き換える（1度だけ）。本人が変えたセット数・回数・休憩・余力はそのまま。
  // 記録は変更しない。置き換え先の種目に記録があれば、それが「前回」になる
  if (plan.version >= 6 && !plan.basicSwapped) {
    const done = [];
    for (const d of Object.values(plan.days || {})) d.items = (d.items || []).map((i) => {
      if (/^水曜のアイソラテラルとは別のマシン/.test(i.note || '')) { const { note, ...rest } = i; return { ...rest, alts: LAT_ALTS }; }
      const to = BASIC_SWAP[i.name];
      if (!to || d.items.some((x) => x.name === to.name)) return i;
      done.push(`${i.name}→${to.name}`);
      const { exerciseId, aliases, note, ...rest } = i;
      return { ...rest, ...to };
    });
    plan.basicSwapped = true;
    if (done.length) await attachExercises(plan);
    await db.setSetting(PLAN_KEY, plan);
    if (done.length) await addPlanLog(`定番の種目に置き換え（本人指示）：${done.join('、')}。過去の記録は変更なし`);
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
// 旧計画の一覧。2台の端末がそれぞれ切り替えて同じ計画が2つ入ることがあるので、同じものは1つにして返す
export async function getPlanHistory() {
  const seen = new Set();
  return (await db.getSetting(PLAN_HISTORY_KEY, [])).filter((p) => { const k = `${p.version}|${p.adoptedAt}|${JSON.stringify(Object.values(p.days || {}).map((d) => (d.items || []).map((i) => [i.name, i.sets, i.repLo, i.repHi])))}`; return seen.has(k) ? false : seen.add(k); });
}
const trainDows = (plan) => WEEK_ORDER.filter((d) => isTrainingDay(plan.days?.[d] || {})).join();
// 週の回数を数え始める日（種目だけ変えた時は前の計画の開始日を引き継ぐ）
export const scheduleSince = (plan) => plan?.scheduleSince || plan?.adoptedAt;
// その日に有効だった計画（採用前の日は旧計画、なければ null）
export function planOn(date, plan, hist = []) {
  if (date >= (plan.adoptedAt || date)) return plan;
  return hist.filter((p) => p.adoptedAt <= date && date < p.archivedDate).pop() || null;
}
// 計画にある種目の設定（同じ種目が複数の曜日にある時は、曜日の指定を優先）
export const planItem = (plan, exerciseId, dow = null) => (dow != null && (plan?.days?.[dow]?.items || []).find((i) => i.exerciseId === exerciseId)) || Object.values(plan?.days || {}).flatMap((d) => (d.rest ? [] : d.items || [])).find((i) => i.exerciseId === exerciseId) || null;
export async function savePlan(plan, logText) {
  await attachExercises(plan);
  for (const d of Object.values(plan.days)) if (!d.rest && (d.items || []).length && plan.version >= 6) d.time = { move: 10, warmup: 5, cleanup: 3, ...(d.time || {}), main: estimateMain(d) }; // セット数・休憩を変えたら推定時間も直す
  plan.updatedAt = new Date().toISOString();
  await db.setSetting(PLAN_KEY, plan);
  if (logText) await addPlanLog(logText);
}
export async function resetPlan() {
  const plan = await attachExercises(clone(DEFAULT_PLAN));
  const cur = await db.getSetting(PLAN_KEY, null);
  plan.adoptedAt = cur?.adoptedAt || DEFAULT_PLAN.adoptedAt;
  if (cur?.scheduleSince) plan.scheduleSince = cur.scheduleSince;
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
// 三角筋の部位（前部 front・中部 mid・後部 rear）。種目管理で選んだものを優先し、なければ名前から判定。分からなければ null
export const DELTS = { front: '肩前部', mid: '肩中部', rear: '肩後部' };
export function deltOf(ex) {
  if (!ex || ex.part !== '肩') return null;
  if (DELTS[ex.delt]) return ex.delt;
  const n = ex.name || '';
  if (/リア|後部|フェイスプル/.test(n)) return 'rear';
  if (/プレス|フロント|前部/.test(n)) return 'front';
  if (/サイド|ラテラル|アップライト|中部/.test(n)) return 'mid';
  return null;
}
// 分析用の部位（肩は3つに分ける）。直接＝そのセットの主な部位（1セットは必ず1か所だけ）、間接＝補助で使う部位（別に数え、直接には足さない）
export const VOLUME_PARTS = ['胸', '背中', '肩前部', '肩中部', '肩後部', '二頭筋', '三頭筋', '脚', 'ふくらはぎ', '腹'];
export const VOLUME_LABEL = { 肩前部: '肩・前部', 肩中部: '肩・中部', 肩後部: '肩・後部', 腹: '体幹', 肩: '肩・未分類' };
export function volumeTargets(ex) {
  const d = deltOf(ex), n = ex.name || '';
  const press = ex.part === '肩' && d === 'front' && /プレス/.test(n); // 指示書の数え方：前部は直接0、プレス種目はすべて間接刺激
  const direct = press ? null : d ? DELTS[d] : ex.part;
  const indirect = secondaryParts(ex).map((p) => (p === '肩' ? '肩前部' : p));
  if (press) indirect.unshift('肩前部');
  if (ex.part === '背中' && /ロウ|ローマシン|ロー$/.test(n)) indirect.push('肩後部');
  return { direct, indirect: [...new Set(indirect)].filter((p) => p !== direct) };
}
function addVolume(out, ex, n) {
  if (!ex || !n) return;
  const { direct, indirect } = volumeTargets(ex);
  const at = (p) => (out.parts[p] = out.parts[p] || { direct: 0, indirect: 0 });
  out.total += n;
  if (direct) at(direct).direct += n; else out.pressOnly += n;
  for (const p of indirect) at(p).indirect += n;
}
const emptyVolume = () => ({ total: 0, pressOnly: 0, parts: Object.fromEntries(VOLUME_PARTS.map((p) => [p, { direct: 0, indirect: 0 }])) });
// 実績のセット数（回数の入ったセットだけ）。間接はセット数のまま返す（換算は表示側）
export function volumeByPart(sessions, exMap) {
  const out = emptyVolume();
  for (const s of sessions) for (const e of s.entries || []) addVolume(out, exMap[e.exerciseId], (e.sets || []).filter((x) => Number(x.reps) > 0).length);
  return out;
}
export function plannedVolume(plan, exMap) {
  const out = emptyVolume();
  for (const d of Object.values(plan.days)) if (!d.rest) for (const i of d.items || []) addVolume(out, exMap[i.exerciseId] || i, Number(i.sets) || 0);
  return out;
}
// 実施率：期間内の予定日（計画に入っている日。今日は実施済みの時だけ）のうち、その日か同じ週の別の日にやった割合
export function adherence(plan, hist, sessions, from, to, t = today()) {
  let planned = 0, done = 0;
  for (let d = from; d <= to && d <= t; d = addDays(d, 1)) {
    const p = planOn(d, plan, hist), day = p && p.days[dowOf(d)];
    if (!day || !isTrainingDay(day) || day.optional) continue;
    const ok = sessions.some((s) => s.date === d && (s.entries || []).length) || menuDoneInWeek(sessions, d, dowOf(d));
    if (d === t && !ok) continue;
    planned++; if (ok) done++;
  }
  return { planned, done, rate: planned ? done / planned : null };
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
    const menu = trainedTitle(ss, date, exMap);
    const movedTo = !trained && isTrainingDay(p) ? menuDoneDate(sessions, date, dowOf(date)) : null;
    const moved = !!movedTo;
    const status = trained ? 'done' : date < (scheduleSince(plan) || date) ? 'pre' : moved ? 'moved' : date > t ? 'future' : date === t ? (isTrainingDay(p) ? 'today' : 'rest') : !isTrainingDay(p) ? 'rest' : p.optional ? 'skipOpt' : 'missed';
    return { date, plan: p, trained, status, menu, movedTo, swapped: trained && !ss.some((s) => s.planDow === dowOf(date)) };
  });
  const count = days.filter((d) => d.trained).length;
  const vol = inWeek.reduce((a, s) => a + (s.entries || []).reduce((b, e) => b + (e.sets || []).reduce((c2, x) => c2 + (Number(x.weight) || 0) * (Number(x.reps) || 0), 0), 0), 0);
  const since = scheduleSince(plan), startsMid = since > dates[0] && since <= dates[6];
  const remaining = days.filter((d) => d.date >= t && !d.trained && isTrainingDay(d.plan) && d.status !== 'moved').length;
  return { wkStart, dates, days, count, sets: setsByPart(inWeek, exMap), volume: vol, remaining, startsMid, done: dates[6] < t };
}

// 週4回・週5回の実績比較（計画採用週以降の、終わった週）
export function frequencyComparison(plan, sessions, exMap, weights, t = today()) {
  const first = weekStart(scheduleSince(plan) || t);
  const cur = weekStart(t);
  const wAvg = (ws) => avg(weights.filter((w) => w.date >= ws && w.date <= addDays(ws, 6)).map((w) => w.weight));
  const weeks = [];
  for (let ws = first; ws < cur; ws = addDays(ws, 7)) {
    const r = weekReport(plan, sessions, exMap, ws, t);
    const a = wAvg(ws), b = wAvg(addDays(ws, -7));
    const direct = Object.values(r.sets).reduce((s, x) => s + x.direct, 0); // 肩は合計1つ（前中後には分けない）ので重複なし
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
    else if (rec.fatigue === 3 && level !== 'rest') notes.push('疲労は中程度。無理に重量を上げず、フォームを崩さない範囲で行う。');
    if (rec.sleepMin != null && rec.sleepMin <= 330 && isTrainingDay(p)) { level = 'rest'; notes.push(`睡眠${Math.floor(rec.sleepMin / 60)}時間${rec.sleepMin % 60 ? `${rec.sleepMin % 60}分` : ''}（5時間30分以下）。朝の筋トレは原則休養。睡眠を削ってまでトレーニングしない。`); }
    else if (rec.sleepMin != null && rec.sleepMin < 360 && level !== 'rest') { level = 'lighten'; notes.push('睡眠6時間未満。自己ベストや重量アップには挑まない。'); }
  }
  // 昨日が予定日で未実施でも、今日に詰め込まない
  const y = addDays(date, -1), yp = planDay(plan, y);
  if (y >= (scheduleSince(plan) || y) && isTrainingDay(yp) && !yp.optional && !sessions.some((s) => s.date === y && (s.entries || []).length) && !menuDoneInWeek(sessions, y, dowOf(y))) {
    notes.push(`昨日（${DOW_JP[dowOf(y)]}）の「${yp.title}」は未実施。今日に詰め込まない。${isTrainingDay(p) ? `今日は予定どおり「${p.title}」。` : ''}`);
  }
  if (p.optional && isTrainingDay(p)) notes.push('この日は追加メニュー。余裕がない週は休養でいい。');
  if (latestWeight != null && plan.noLegsUntilKg && latestWeight >= plan.noLegsUntilKg) notes.push(`${plan.noLegsUntilKg}kgに到達。脚トレ・ランニング・HYROX対策の追加を相談しよう（自動では追加しない）。`);
  
  return { plan: p, level, notes, parts, recorded: !!rec };
}
