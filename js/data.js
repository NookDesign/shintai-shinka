// ドメインロジック（目標・体重統計・筋トレ集計）
import * as db from './db.js';
import { today, addDays, daysBetween, monthKey, avg, parseDate, weekStart } from './util.js';

// ---- 初期設定値（ユーザー提供。実測記録ではない） ----
export const DEFAULT_PROFILE = { heightCm: 177, startWeight: 52.1, startDate: '2026-12-06' };
export const DEFAULT_GOALS = [
  { id: 'goal-60', weight: 60, date: '2027-01-31', label: '中間目標' },
  { id: 'goal-65', weight: 65, date: '2027-02-28', label: '中間目標' },
  { id: 'goal-70', weight: 70, date: '2027-03-31', label: '第1目標' },
];
export const BODY_PARTS = ['胸', '背中', '肩', '二頭筋', '三頭筋', '前腕', '脚', 'ふくらはぎ', '腹', '全身'];
export const EQUIPMENT = ['バーベル', 'ダンベル', 'マシン', 'ケーブル', '自重', 'その他'];
const SEED_EXERCISES = [
  ['ベンチプレス', '胸', 'バーベル'], ['ダンベルプレス', '胸', 'ダンベル'], ['インクラインダンベルプレス', '胸', 'ダンベル'], ['腕立て伏せ', '胸', '自重'], ['チェストプレス', '胸', 'マシン'],
  ['懸垂', '背中', '自重'], ['ラットプルダウン', '背中', 'マシン'], ['ベントオーバーロウ', '背中', 'バーベル'], ['ワンハンドロウ', '背中', 'ダンベル'], ['デッドリフト', '背中', 'バーベル'],
  ['ショルダープレス', '肩', 'ダンベル'], ['サイドレイズ', '肩', 'ダンベル'], ['リアレイズ', '肩', 'ダンベル'],
  ['アームカール', '二頭筋', 'ダンベル'], ['ハンマーカール', '二頭筋', 'ダンベル'], ['バーベルカール', '二頭筋', 'バーベル'],
  ['フレンチプレス', '三頭筋', 'ダンベル'], ['ディップス', '三頭筋', '自重'], ['プレスダウン', '三頭筋', 'ケーブル'],
  ['スクワット', '脚', 'バーベル'], ['ブルガリアンスクワット', '脚', 'ダンベル'], ['レッグプレス', '脚', 'マシン'], ['ルーマニアンデッドリフト', '脚', 'バーベル'], ['レッグカール', '脚', 'マシン'], ['レッグエクステンション', '脚', 'マシン'],
  ['カーフレイズ', 'ふくらはぎ', '自重'], ['クランチ', '腹', '自重'], ['プランク', '腹', '自重'],
];

export async function initDefaults() {
  if ((await db.get('settings', 'profile')) == null) await db.setSetting('profile', { ...DEFAULT_PROFILE });
  if ((await db.get('settings', 'goals')) == null) await db.setSetting('goals', DEFAULT_GOALS.map((g) => ({ ...g })));
  if ((await db.get('settings', 'trainingTimeGoalMin')) == null) await db.setSetting('trainingTimeGoalMin', null); // 未設定
  if ((await db.get('settings', 'seeded')) == null) {
    for (const [name, part, equipment] of SEED_EXERCISES) await db.put('exercises', { name, part, equipment, builtin: true });
    await db.setSetting('seeded', true);
  }
  // 本人報告の実測値（2026/12/11 測定 53.6kg）を1度だけ登録。削除・編集された場合は再登録しない。
  if ((await db.get('settings', 'seededReportedWeights')) == null) {
    if (!(await db.getByDate('weights', '2026-12-11')).length) await db.put('weights', { date: '2026-12-11', weight: 53.6, note: '本人報告の実測値', source: 'measured' });
    await db.setSetting('seededReportedWeights', true);
  }
  // 本人報告の実測値（2026/12/6〜12/11）。同じ日付の記録が既にあれば追加しない。1度だけ実行。
  if ((await db.get('settings', 'seededReportedWeights2')) == null) {
    const reported = [['2026-12-06', 52.1], ['2026-12-07', 53.0], ['2026-12-08', 52.9], ['2026-12-09', 53.3], ['2026-12-10', 52.6], ['2026-12-11', 53.6]];
    for (const [date, weight] of reported) {
      if (!(await db.getByDate('weights', date)).length) await db.put('weights', { date, weight, note: '本人報告の実測値', source: 'measured' });
    }
    // 開始体重を本人報告の 52.1kg（12/6）へ。手動で変更済みなら触らない。
    const pf = await db.getSetting('profile', null);
    if (pf && pf.startWeight === 53 && !pf.startDate) await db.setSetting('profile', { ...pf, startWeight: 52.1, startDate: '2026-12-06' });
    await db.setSetting('seededReportedWeights2', true);
  }
}

// 2026-12-13 本人確認：「肩周り」に入れていた値は実際には肩幅だった → 肩幅へ移す（肩幅が空の記録だけ。1度だけ）
export async function migrateShoulderWidth() {
  if ((await db.get('settings', 'migratedShoulderWidth')) != null) return;
  for (const m of await db.getAll('measurements')) {
    if (m.shoulder != null && m.shoulderWidth == null) { const { shoulder, ...rest } = m; await db.put('measurements', { ...rest, shoulderWidth: shoulder, note: m.note || '' }); }
  }
  await db.setSetting('migratedShoulderWidth', true);
}

// 本人の実測値（2026-12-13 のバックアップに残っていた身体サイズ）を1度だけ登録（2026-12-27 本人指示）。同じ日の記録があれば何もしない。削除・編集後も再登録しない。
// id は元の記録と同じにして、バックアップの復元や端末の同期で二重にならないようにする。未測定の部位（太もも・ふくらはぎ）は空のまま。
export async function seedReportedSizes() {
  if ((await db.get('settings', 'seededReportedSizes')) != null) return;
  const id = 'mxlb3vcfh0mfvi', date = '2026-12-13';
  if (!(await db.get('measurements', id)) && !(await db.getByDate('measurements', date)).length) {
    await db.put('measurements', { id, date, chest: 77, shoulderWidth: 45, armL: 23, armR: 23, forearmL: 22, forearmR: 22, waist: 71, thighL: null, thighR: null, calfL: null, calfR: null, note: '', source: 'measured' });
  }
  await db.setSetting('seededReportedSizes', true);
}

// 本人指定の月ごとの体重目標（2026-12-28：1月末60kg・2月末65kg・3月末70kg）を1度だけ反映。
// 同じ体重の目標は日付だけ合わせ、無ければ追加する。ほかの目標・名前は変えない。反映後に本人が編集・削除しても戻さない。
export async function applyMonthlyGoals() {
  if ((await db.get('settings', 'monthlyGoals20261228')) != null) return;
  const goals = (await db.getSetting('goals', [])).map((g) => ({ ...g }));
  for (const d of DEFAULT_GOALS) {
    const cur = goals.find((g) => g.weight === d.weight);
    if (cur) cur.date = d.date; else goals.push({ ...d });
  }
  await db.setSetting('goals', goals);
  await db.setSetting('monthlyGoals20261228', true);
}

// 本人提供の身体写真（公開を本人が承認、2026-12-12）。1度だけ端末内の写真に登録。同じ日付・向きが既にあれば追加しない。
const SEED_PHOTOS = [['2026-12-06', 'front', 'images/body/2026-12-06-front.jpg'], ['2026-12-10', 'front', 'images/body/2026-12-10-front.jpg']];
export async function seedPhotos() {
  if ((await db.get('settings', 'seededBodyPhotos')) != null) return;
  const existing = await db.getAll('photos');
  for (const [date, pose, url] of SEED_PHOTOS) {
    if (existing.some((p) => p.date === date && p.pose === pose)) continue;
    const res = await fetch(url, { cache: 'no-cache' });
    if (!res.ok) throw new Error('写真を取得できません');
    const blob = await res.blob();
    const dataUrl = await new Promise((ok, ng) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = ng; r.readAsDataURL(blob); });
    await db.put('photos', { date, pose, dataUrl, note: '本人提供の写真', source: 'photo' });
  }
  await db.setSetting('seededBodyPhotos', true);
}

export const getProfile = async () => ({ ...DEFAULT_PROFILE, ...(await db.getSetting('profile', {})) });
export const getGoals = async () => (await db.getSetting('goals', [])).slice().sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999'));

// ---- 体重 ----
export async function weightStats() {
  const list = await db.getAll('weights');
  const profile = await getProfile();
  const goals = await getGoals();
  const latest = list[list.length - 1] || null;
  const prev = list.length > 1 ? list[list.length - 2] : null;
  let weekAgo = null;
  if (latest) { const limit = addDays(latest.date, -7); for (const w of list) if (w.date <= limit) weekAgo = w; }
  const t = today();
  const last7 = list.filter((w) => w.date > addDays(t, -7) && w.date <= t).map((w) => w.weight);
  const thisMonth = list.filter((w) => monthKey(w.date) === monthKey(t)).map((w) => w.weight);
  const finalGoal = goals.length ? goals.reduce((a, b) => (b.weight > a.weight ? b : a)) : null;
  const nextGoal = latest ? goals.find((g) => g.weight > latest.weight && (!g.date || g.date >= t)) || goals.find((g) => g.weight > latest.weight) || null
    : goals.find((g) => !g.date || g.date >= t) || null;
  const base = profile.startWeight;
  const progress = latest && finalGoal && Number.isFinite(base) && finalGoal.weight !== base
    ? Math.max(0, Math.min(100, ((latest.weight - base) / (finalGoal.weight - base)) * 100)) : null;
  return {
    list, latest, prev, weekAgo, profile, goals, finalGoal, nextGoal, progress,
    diffPrev: latest && prev ? latest.weight - prev.weight : null,
    diffWeek: latest && weekAgo ? latest.weight - weekAgo.weight : null,
    weekAvg: avg(last7), weekCount: last7.length,
    monthAvg: avg(thisMonth), monthCount: thisMonth.length,
    gain: latest && Number.isFinite(base) ? latest.weight - base : null,
    remaining: latest && finalGoal ? finalGoal.weight - latest.weight : null,
    bmi: latest && profile.heightCm ? latest.weight / ((profile.heightCm / 100) ** 2) : null,
  };
}

// 目標日までに必要なペース（kg/週）
export function requiredPace(current, goal, fromDate = today()) {
  if (!goal || !goal.date || current == null) return null;
  const days = (parseDate(goal.date) - parseDate(fromDate)) / 86400000;
  if (days <= 0) return null;
  return ((goal.weight - current) / days) * 7;
}

// 目標日の短い呼び方：月の最終日は「1月末」、それ以外は「1/24」
export const goalWhen = (date) => {
  if (!date) return '期限なし';
  const [, m, d] = date.split('-').map(Number);
  return addDays(date, 1).endsWith('-01') ? `${m}月末` : `${m}/${d}`;
};

// 目標を期限順に並べ、状態と必要ペース（計算値、kg/週）を付ける。
// 次の目標は今の体重（直近7日平均、3件未満なら最新の実測）から、その先は1つ前の目標を達成した前提で計算する
export function goalSteps(ws, t = today()) {
  const base = ws.weekCount >= 3 ? ws.weekAvg : ws.latest?.weight ?? null;
  let from = base == null ? null : { weight: base, date: t };
  return ws.goals.map((g) => {
    const reached = ws.list.some((w) => w.weight >= g.weight);
    const state = reached ? 'done' : g.date && g.date < t ? 'over' : 'todo';
    let pace = null;
    if (state === 'todo' && g.date && from) {
      const days = daysBetween(from.date, g.date);
      if (days > 0 && g.weight > from.weight) pace = ((g.weight - from.weight) / days) * 7;
      from = { weight: g.weight, date: g.date };
    }
    return { ...g, state, pace, left: ws.latest ? Math.max(0, g.weight - ws.latest.weight) : null };
  });
}

// ---- 筋トレ ----
export const setVolume = (s) => (Number(s.weight) || 0) * (Number(s.reps) || 0);
export const entryVolume = (e) => (e.sets || []).reduce((a, s) => a + setVolume(s), 0);
export const sessionVolume = (s) => (s.entries || []).reduce((a, e) => a + entryVolume(e), 0);
export const epley = (w, r) => (w > 0 && r > 0 ? w * (1 + r / 30) : null); // 推定1RM

export async function exerciseMap() {
  const list = await db.getAll('exercises');
  return Object.fromEntries(list.map((e) => [e.id, e]));
}

// 指定日より前（同日の別セッション含まず）の直近記録
export function lastRecord(sessions, exerciseId, { beforeDate = '9999-12-31', excludeId = null } = {}) {
  const sorted = sessions.filter((s) => s.id !== excludeId && s.date <= beforeDate).sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  for (const s of sorted) { const e = (s.entries || []).find((x) => x.exerciseId === exerciseId && x.sets && x.sets.length); if (e) return { date: s.date, sets: e.sets, sessionId: s.id }; }
  return null;
}

// 同じ部位で、名前が片方に含まれる別の種目（例：ラットプルとラットプルダウン）の直近記録。
// 別のマシンのこともあるので記録は統合せず、参考として名前付きで表示するために使う
export function similarRecords(sessions, exMap, exerciseId, opts = {}) {
  const key = (n) => String(n || '').normalize('NFKC').replace(/[\s・]/g, '');
  const me = exMap[exerciseId], a = key(me?.name);
  if (!a) return [];
  return Object.values(exMap)
    .filter((e) => { const b = key(e.name); return e.id !== exerciseId && e.part === me.part && b && (a.includes(b) || b.includes(a)); })
    .map((e) => ({ name: e.name, ...lastRecord(sessions, e.id, opts) })).filter((x) => x.date)
    .sort((x, y) => y.date.localeCompare(x.date)).slice(0, 2);
}

// 自己ベスト（重量・同重量での回数・推定1RM・1回のボリューム）
export function personalBest(sessions, exerciseId, { excludeId = null } = {}) {
  let best = null;
  for (const s of sessions) {
    if (s.id === excludeId) continue;
    for (const e of s.entries || []) {
      if (e.exerciseId !== exerciseId) continue;
      const vol = entryVolume(e);
      for (const st of e.sets || []) {
        const w = Number(st.weight) || 0, r = Number(st.reps) || 0;
        if (!r) continue;
        if (!best) best = { maxWeight: w, repsAtMax: r, maxWeightDate: s.date, maxReps: r, maxRepsDate: s.date, e1rm: null, e1rmDate: null, maxVol: 0, maxVolDate: null };
        if (w > best.maxWeight || (w === best.maxWeight && r > best.repsAtMax)) Object.assign(best, { maxWeight: w, repsAtMax: r, maxWeightDate: s.date });
        if (r > best.maxReps) Object.assign(best, { maxReps: r, maxRepsDate: s.date });
        const e1 = epley(w, r); if (e1 && (!best.e1rm || e1 > best.e1rm)) Object.assign(best, { e1rm: e1, e1rmDate: s.date });
      }
      if (best && vol > best.maxVol) Object.assign(best, { maxVol: vol, maxVolDate: s.date });
    }
  }
  return best;
}

// 新記録判定（保存しようとしているエントリが過去ベストを上回るか）
export function detectPR(sessions, entry, excludeId) {
  const prev = personalBest(sessions, entry.exerciseId, { excludeId });
  const out = [];
  if (!prev) return out; // 初回は比較対象なし
  let topW = 0, topR = 0, maxR = 0;
  for (const s of entry.sets || []) { const w = Number(s.weight) || 0, r = Number(s.reps) || 0; if (!r) continue; if (w > topW || (w === topW && r > topR)) { topW = w; topR = r; } if (r > maxR) maxR = r; }
  if (topW > prev.maxWeight) out.push(`最大重量 ${topW}kg`);
  else if (topW === prev.maxWeight && topR > prev.repsAtMax) out.push(`${topW}kg × ${topR}回`);
  if (topW === 0 && maxR > prev.maxReps) out.push(`最大回数 ${maxR}回`);
  if (entryVolume(entry) > prev.maxVol && prev.maxVol > 0) out.push('ボリューム');
  return out;
}

// 種目ごとの目標回数（未設定は8〜12回）
export const DEFAULT_REP_RANGE = [8, 12];
export function repRange(ex) {
  const lo = Number(ex?.repLo), hi = Number(ex?.repHi);
  return lo > 0 && hi >= lo ? [lo, hi] : DEFAULT_REP_RANGE;
}
// セットのRPE（主観的なきつさ 6〜10。未入力は null）
export const setRpe = (s) => { const v = Number(s?.rpe); return s?.rpe != null && s.rpe !== '' && v >= 1 && v <= 10 ? v : null; };

// 余力（RIR）の表示。保存は従来どおり rpe（＝10−余力）。4以上は rpe 6 で保存する
export const setRir = (s) => { const v = setRpe(s); return v == null ? null : 10 - v; };
export const rirText = (rir) => (rir == null ? '' : rir >= 4 ? '4以上' : `${rir}`);

// 次回の目安（ダブルプログレッション）。提案だけで、重量は本人がボタンを押すまで変えない。
// ex は種目オブジェクト（旧呼び出しの器具名文字列も受け付ける）。計画の種目は planSets（計画セット数）・rir（目標余力 [下,上]）・step（重量の増加幅）を足して渡す
// opts.failureOk: 限界まで追い込む方針（余力0を想定内として扱う）
// 戻り値：{ text, weight, reps, sets, repsBySet, up } up＝重量アップの提案
export function suggestNext(last, ex, opts = {}) {
  if (!last || !last.sets.length) return null;
  const o = typeof ex === 'string' ? { equipment: ex } : ex || {};
  const [lo, hi] = repRange(o);
  const [rirLo] = Array.isArray(o.rir) ? o.rir : [1, 2];
  const sets = last.sets.filter((s) => Number(s.reps) > 0);
  if (!sets.length) return null;
  const topW = Math.max(...sets.map((s) => Number(s.weight) || 0));
  const top = sets.filter((s) => (Number(s.weight) || 0) === topW);
  const n = Number(o.planSets) > 0 ? Number(o.planSets) : sets.length;
  const reps = top.map((s) => Number(s.reps));
  const minReps = Math.min(...reps);
  const rirs = top.map(setRir).filter((x) => x != null);
  const minRir = rirs.length ? Math.min(...rirs) : null;
  const tooHard = !opts.failureOk && minRir != null && minRir < rirLo;
  const easy = rirs.length === top.length && minRir >= 3;
  const note = minRir != null ? `（前回の余力 最小${rirText(minRir)}）` : '';
  const W = topW ? `${topW}kg` : '自重';
  const out = (text, weight, list, up = false) => ({ text, weight, reps: list[0], sets: n, repsBySet: list, up });
  // 計画セット分の前回の回数（足りない分は一番少ない回数、または下限で補う）
  const base = Array.from({ length: n }, (_, i) => reps[i] ?? Math.max(lo, minReps));
  if (topW > 0 && top.length >= n && minReps >= hi) {
    if (tooHard) return out(`全セット${hi}回達成。ただし余力${rirText(minRir)}だったので、${W}のまま${hi}回を余力${rirLo}回以上でこなす`, topW, base.map(() => hi));
    const step = Number(o.step) > 0 ? Number(o.step) : o.equipment === 'ダンベル' ? 1 : 2.5;
    const w = Math.round((topW + step) * 100) / 100;
    return out(`全セット${hi}回達成 → ${w}kg × ${lo}回 × ${n}セットに挑戦${minRir == null ? '（前回の余力が未記録。余裕がなかったなら据え置く）' : note}`, w, base.map(() => lo), true);
  }
  if (topW > 0 && minReps < lo) return out(`目標${lo}〜${hi}回の下限に届いていない → ${W}のまま各セット${lo}回を目指す。2回続けて届かなければ前の重量に戻す（5〜10%下げる）${note}`, topW, base.map((r) => Math.max(lo, r)));
  if (topW > 0 && tooHard) return out(`${W}のまま、前回と同じ回数（${base.join('・')}回）を余力${rirLo}回以上でこなす${note}`, topW, base);
  // 回数を増やす：余力3以上なら各セット2回、それ以外は少ないセットから1回ずつ（8・7・6 → 8・8・7 → 8・8・8 → 9・8・8）
  const cap = topW > 0 ? hi : Infinity;
  const mx = Math.max(...base);
  let list;
  if (easy) list = base.map((r) => Math.min(cap, r + 2));
  else if (base.every((r) => r >= mx || r >= cap)) { let used = false; list = base.map((r) => (!used && r < cap ? ((used = true), r + 1) : r)); }
  else list = base.map((r) => (r < mx ? r + 1 : r));
  const short = top.length < n && topW > 0 ? `前回は${W}が${top.length}セット。まず${n}セットそろえる：` : '';
  // plain：目標の欄を見れば分かる通常の目安（記録画面では文章を省く）
  return { ...out(`${short}${W}のまま ${list.join('・')}回を目指す（目標${lo}〜${hi}回・${n}セット）${note}`, topW, list), plain: !short };
}
// 計画の種目の設定を、次回の目安の計算に渡す形にする
export const withPlanItem = (ex, item) => (item ? { ...ex, equipment: item.equipment || ex?.equipment, repLo: item.repLo, repHi: item.repHi, planSets: item.sets, rir: item.rir, step: item.step } : ex);

export async function monthlyStats(ym = monthKey(today())) {
  const sessions = (await db.getAll('sessions')).filter((s) => monthKey(s.date) === ym);
  const days = new Set(sessions.map((s) => s.date));
  return { count: days.size, sessions, volume: sessions.reduce((a, s) => a + sessionVolume(s), 0) };
}

export async function partFrequency(sinceDate) {
  const exMap = await exerciseMap();
  const sessions = (await db.getAll('sessions')).filter((s) => !sinceDate || s.date >= sinceDate);
  const counts = {};
  for (const s of sessions) {
    const parts = new Set((s.entries || []).map((e) => exMap[e.exerciseId]?.part).filter(Boolean));
    parts.forEach((p) => { counts[p] = (counts[p] || 0) + 1; });
  }
  return Object.entries(counts).map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

// 部位ごとの最終トレーニング日
export async function lastTrainedByPart() {
  const exMap = await exerciseMap();
  const sessions = await db.getAll('sessions');
  const out = {};
  for (const s of sessions) for (const e of s.entries || []) { const p = exMap[e.exerciseId]?.part; if (p && (!out[p] || s.date > out[p])) out[p] = s.date; }
  return out;
}

export function weeklyGroups(list, valueFn) {
  const g = {};
  for (const x of list) { const k = weekStart(x.date); (g[k] = g[k] || []).push(valueFn(x)); }
  return Object.entries(g).sort((a, b) => a[0].localeCompare(b[0])).map(([week, vals]) => ({ week, avg: avg(vals), count: vals.length }));
}

// 食事（別モジュールが meals に保存。計算はフィールド名の揺れに耐える）
export async function nutritionForDate(date) {
  const meals = await db.getByDate('meals', date);
  if (!meals.length) return null;
  const sum = (k) => meals.reduce((a, m) => a + (m[k] == null ? 0 : Number(m[k]) || 0), 0);
  return { count: meals.length, kcal: sum('kcal'), protein: sum('p'), fat: sum('f'), carbs: sum('c') };
}

// 身体測定の間隔（本人指示 2026-12-30「一定の日数ごとに記録。期間内は済」）。最後の測定日から days 日たつまでは済。次の予定日になったら記録する
export const SIZE_INTERVAL = 14;
export const getSizeInterval = async () => Number(await db.getSetting('sizeIntervalDays', SIZE_INTERVAL)) || SIZE_INTERVAL;
export function sizeDue(list, days, t = today()) {
  const last = list.map((m) => m.date).filter((d) => d && d <= t).sort().pop() || null;
  const next = last ? addDays(last, days) : null;
  return { days, last, next, done: !!next && t < next, late: next && t > next ? daysBetween(next, t) : 0 };
}
