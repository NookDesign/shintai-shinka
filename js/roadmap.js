// 成長ロードマップ — 計画データと、実記録からの進捗判定
// 保存先は settings ストアのみ（roadmap / roadmapLog / roadmapPhotos）。他の記録は読むだけで変更しない。
import * as db from './db.js';
import { getProfile, getGoals, personalBest } from './data.js';
import { today, addDays, daysBetween, parseDate } from './util.js';

export const RM_KEY = 'roadmap';
export const LOG_KEY = 'roadmapLog';
export const PHOTO_KEY = 'roadmapPhotos';

// 判定条件の種類（すべて実記録から数える）
export const CRITERIA = {
  weight: { label: '体重', unit: 'kg', desc: '最新の実測体重がこの値以上' },
  trainDays: { label: 'トレーニング実施日数', unit: '日', desc: '段階開始日以降に筋トレを記録した日数' },
  weighDays: { label: '体重の記録日数', unit: '日', desc: '段階開始日以降に体重を記録した日数' },
  mealDays: { label: '食事の記録日数', unit: '日', desc: '段階開始日以降に食事を記録した日数' },
  prCount: { label: '重量・回数の自己ベスト更新', unit: '種目', desc: '段階開始日以降に、それ以前の最高記録（重量、同重量での回数）を超えた種目数' },
  measureDays: { label: '身体サイズの測定', unit: '回', desc: '段階開始日以降に身体サイズを記録した日数' },
};

const TEXT = {
  p1: { name: '基礎づくり', goals: ['トレーニング習慣の定着', '食事管理の習慣化', '基礎体力の向上', '継続できる生活リズムの確立'],
    actions: ['週間メニュー バルクアップ70（土・日・火・水の週4回、脚は週1回）を実施する', '体重を毎朝同じ条件で測って記録する', '1日3食＋プロテインを記録し、摂取量を把握する', '就寝・起床時刻をそろえる'] },
  p2: { name: '筋肥大', goals: ['筋肉量の増加', '肩・腕・胸を中心とした筋肥大', '継続的な体重増加', 'トレーニング強度の向上'],
    actions: ['肩・腕・胸を週2回ずつ刺激する', '8〜12回で限界近くまで追い込み、回数を毎回1回でも伸ばす', '体重が週0.5kg以上増えなければ食事量を増やす', '週単位で体重の平均を確認する'] },
  p3: { name: '筋力向上', goals: ['扱える重量の向上', 'トレーニングの質の改善', '筋力と筋肉量のさらなる向上'],
    actions: ['主要種目は5〜8回の範囲で重量を上げる', '前回記録を確認し、重量か回数のどちらかを必ず更新する', 'フォームが崩れる重量は使わない', '疲労が強い日は回復・体調の記録を見て調整する'] },
  p4: { name: '仕上げ', goals: ['身体全体の成長確認', 'トレーニングと栄養管理の最適化', '目標達成に向けた最終調整'],
    actions: ['身体サイズを測り、開始時と比べる', '食事の記録を続け、増量ペースを目標日に合わせて調整する', '弱い部位のトレーニング頻度を上げる', '写真で変化を記録する'] },
  p5: { name: '最終目標', goals: ['体重70kgへの到達', '身体の変化を振り返る', 'これまでの成長を記録する'],
    actions: ['70kgに到達したら身体サイズと写真を記録する', '成長分析で開始時からの変化を確認する', '次の目標（筋力・ボディメイク等）を設定する'] },
};

// 計画体重（開始体重→各目標を直線で結んだ値）。予測ではなく「計画」として扱う
export function planWeightAt(date, profile, goals) {
  const pts = [{ date: profile.startDate || '2026-12-06', weight: profile.startWeight }, ...goals.filter((g) => g.date && Number.isFinite(g.weight))]
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!pts.length || !Number.isFinite(pts[0].weight)) return null;
  if (date <= pts[0].date) return pts[0].weight;
  for (let i = 1; i < pts.length; i++) {
    if (date <= pts[i].date) {
      const a = pts[i - 1], b = pts[i];
      const t = daysBetween(a.date, date) / Math.max(1, daysBetween(a.date, b.date));
      return Math.round((a.weight + (b.weight - a.weight) * t) * 10) / 10;
    }
  }
  return pts[pts.length - 1].weight;
}

// 期間の初期案。mode: 'goal'＝目標日（70kg）に合わせる / 'w12'＝12週
export function buildPhaseDates(mode, startDate, finalDate) {
  if (mode === 'w12') {
    const spans = [[0, 27], [28, 55], [56, 69], [70, 83]];
    const d = spans.map(([a, b]) => ({ start: addDays(startDate, a), end: addDays(startDate, b) }));
    return [...d, { start: addDays(startDate, 84), end: finalDate && finalDate > addDays(startDate, 84) ? finalDate : addDays(startDate, 97) }];
  }
  // 目標日に合わせる：全期間を 4:4:2:2 ではなく、60kg目標日を筋肥大の終わりに置いた配分
  const total = Math.max(84, daysBetween(startDate, finalDate) + 1);
  const r = [4, 4, 4, 4.6];
  const sum = r.reduce((a, b) => a + b, 0);
  const out = []; let cur = 0;
  r.forEach((x, i) => {
    const len = i === r.length - 1 ? total - cur : Math.round((total * x) / sum);
    out.push({ start: addDays(startDate, cur), end: addDays(startDate, cur + len - 1) }); cur += len;
  });
  out.push({ start: out[3].start, end: out[3].end, final: true });
  return out;
}

export async function defaultRoadmap(mode = 'goal') {
  const profile = await getProfile();
  const goals = await getGoals();
  const startDate = profile.startDate || today();
  const finalGoal = goals.length ? goals.reduce((a, b) => (b.weight > a.weight ? b : a)) : { weight: 70, date: addDays(startDate, 111) };
  const mid = goals.find((g) => g.weight < finalGoal.weight && g.date);
  let dates = buildPhaseDates(mode, startDate, finalGoal.date);
  // 目標日モード：中間目標日（60kg）を筋肥大の終わりに合わせる
  if (mode === 'goal' && mid && mid.date > addDays(startDate, 30) && mid.date < finalGoal.date) {
    // 基礎づくり＝最初の4週、筋肥大＝60kg目標日の週まで、筋力向上＝その後4週、仕上げ＝最終目標日まで（週の区切りにそろえる）
    const p1End = addDays(startDate, 27);
    const w2 = Math.max(5, Math.round(daysBetween(startDate, mid.date) / 7));
    const p2End = addDays(startDate, w2 * 7 - 1);
    const p3End = daysBetween(p2End, finalGoal.date) > 42 ? addDays(p2End, 28) : addDays(p2End, Math.floor(daysBetween(p2End, finalGoal.date) / 2));
    dates = [
      { start: startDate, end: p1End }, { start: addDays(p1End, 1), end: p2End },
      { start: addDays(p2End, 1), end: p3End }, { start: addDays(p3End, 1), end: finalGoal.date },
      { start: addDays(p3End, 1), end: finalGoal.date },
    ];
  }
  const tw = (d) => planWeightAt(d, profile, goals);
  const weeks = (s, e) => Math.max(1, Math.round((daysBetween(s, e) + 1) / 7));
  const crit = [
    (d) => ({ weight: tw(d.end), trainDays: Math.round(weeks(d.start, d.end) * 2.5), weighDays: Math.round(weeks(d.start, d.end) * 5), mealDays: Math.round(weeks(d.start, d.end) * 4) }),
    (d) => ({ weight: tw(d.end), trainDays: weeks(d.start, d.end) * 3, weighDays: Math.round(weeks(d.start, d.end) * 5) }),
    (d) => ({ weight: tw(d.end), trainDays: weeks(d.start, d.end) * 3, prCount: 3 }),
    (d) => ({ weight: Math.round((finalGoal.weight - 1.5) * 10) / 10, trainDays: weeks(d.start, d.end) * 3, mealDays: Math.round(weeks(d.start, d.end) * 5), measureDays: 1 }),
    () => ({ weight: finalGoal.weight }),
  ];
  const ids = ['p1', 'p2', 'p3', 'p4', 'p5'];
  return {
    version: 1, title: 'バルクアップ70', startDate, mode, manualFrom: null,
    phases: ids.map((id, i) => ({ id, ...TEXT[id], name: id === 'p5' ? `${finalGoal.weight}kg達成` : TEXT[id].name,
      goals: id === 'p5' ? [`体重${finalGoal.weight}kgへの到達`, ...TEXT.p5.goals.slice(1)] : TEXT[id].goals,
      start: dates[i].start, end: dates[i].end, criteria: crit[i](dates[i]), final: id === 'p5' })),
  };
}

export async function getRoadmap() {
  let rm = await db.getSetting(RM_KEY, null);
  if (!rm) { rm = await defaultRoadmap('goal'); await db.setSetting(RM_KEY, rm); await addLog({ type: 'create', text: '成長ロードマップを作成（期間は目標日に合わせた初期案）' }); }
  // 2026-12-13 正式トレーニング計画の採用に合わせ、基礎づくりの行動目標の文言だけ更新（期間・達成条件は変えない）
  // 2026-12-15 バルクアップ70（週4回・脚は週1回）の採用に合わせて同じく文言だけ更新
  const OLDS = ['週3回以上、全身の基本種目（スクワット・プレス・ロウ系）を行う', '週間メニュー（上半身・週5回、最低4回）を実施する。70kgまで脚トレは入れない',
    '週間メニュー BULK UP 70（土・日・火・水の週4回、脚は週1回）を実施する'];
  const p1 = rm.phases?.find((p) => p.id === 'p1');
  if (p1?.actions?.some((x) => OLDS.includes(x))) { p1.actions = p1.actions.map((x) => (OLDS.includes(x) ? TEXT.p1.actions[0] : x)); await db.setSetting(RM_KEY, rm); }
  // 2026-12-21 表示の日本語化：見出しが初期値の英語のままなら1度だけ日本語に（本人が変えた見出しは変えない）
  if (rm.title === 'BULK UP 70') { rm.title = 'バルクアップ70'; await db.setSetting(RM_KEY, rm); }
  return rm;
}
export async function saveRoadmap(rm, logText) {
  await db.setSetting(RM_KEY, rm);
  if (logText) await addLog({ type: 'edit', text: logText });
}
export async function getLog() { return db.getSetting(LOG_KEY, []); }
export async function addLog(entry) {
  const log = await getLog();
  log.push({ at: new Date().toISOString(), date: today(), ...entry });
  await db.setSetting(LOG_KEY, log);
}
export async function getPhotos() { return db.getSetting(PHOTO_KEY, {}); }
export async function setPhoto(id, dataUrl) {
  const p = await getPhotos();
  if (dataUrl) p[id] = { src: dataUrl, date: today() }; else delete p[id];
  await db.setSetting(PHOTO_KEY, p);
}

// 段階の週番号（ロードマップ開始日基準）
export function weekRange(rm, ph) {
  const a = Math.floor(daysBetween(rm.startDate, ph.start) / 7) + 1;
  const b = Math.ceil((daysBetween(rm.startDate, ph.end) + 1) / 7);
  return a === b ? `${a}週目` : `${a}〜${b}週目`;
}

// ---- 進捗判定 ----
function prImproved(sessions, from) {
  const before = sessions.filter((s) => s.date < from);
  const within = sessions.filter((s) => s.date >= from);
  const ids = new Set(within.flatMap((s) => (s.entries || []).map((e) => e.exerciseId)));
  let n = 0;
  for (const id of ids) {
    const b = personalBest(before, id); const w = personalBest(within, id);
    if (!b || !w) continue; // 比較対象が無い種目は数えない
    if (w.maxWeight > b.maxWeight || (w.maxWeight === b.maxWeight && w.repsAtMax > b.repsAtMax)) n++;
  }
  return n;
}

// 実記録を読み込んで全段階の状態を返す（読み取りのみ）
export async function evaluate(rm) {
  const [weights, sessions, meals, meas, log, profile] = await Promise.all([
    db.getAll('weights'), db.getAll('sessions'), db.getAll('meals'), db.getAll('measurements'), getLog(), getProfile()]);
  const t = today();
  const latest = weights.filter((w) => Number.isFinite(w.weight)).slice(-1)[0] || null;
  const days = (list, from) => new Set(list.filter((x) => x.date >= from && x.date <= t).map((x) => x.date)).size;
  const completed = {};
  for (const e of log) if (e.type === 'complete') completed[e.phaseId] = e;
  const manualFrom = rm.manualFrom ?? 0;
  const res = [];
  let currentIdx = -1, prevDone = null;
  rm.phases.forEach((ph, i) => {
    // 数え始め：前の段階を完了した翌日（予定より早く進んだ場合も含む）。手動で移った段階は移行日から。
    let from = prevDone ? addDays(prevDone, 1) : ph.start;
    if (i === manualFrom && rm.manualAt) from = prevDone && addDays(prevDone, 1) > rm.manualAt ? addDays(prevDone, 1) : rm.manualAt;
    const items = Object.entries(ph.criteria || {}).filter(([k, v]) => CRITERIA[k] && Number.isFinite(v) && v > 0).map(([k, target]) => {
      let actual = null, ratio = 0;
      if (k === 'weight') {
        actual = latest ? latest.weight : null;
        const base = i === 0 ? profile.startWeight : (rm.phases[i - 1].criteria?.weight ?? profile.startWeight);
        ratio = actual == null ? 0 : actual >= target ? 1 : Math.max(0, Math.min(1, (actual - base) / Math.max(0.1, target - base)));
      } else {
        actual = k === 'trainDays' ? days(sessions, from) : k === 'weighDays' ? days(weights, from) : k === 'mealDays' ? days(meals, from)
          : k === 'measureDays' ? days(meas, from) : prImproved(sessions.filter((s) => s.date <= t), from);
        ratio = Math.min(1, actual / target);
      }
      return { key: k, ...CRITERIA[k], target, actual, met: actual != null && actual >= target, ratio };
    });
    const allMet = items.length > 0 && items.every((x) => x.met);
    const done = completed[ph.id] || null;
    let status;
    if (done) status = 'done';
    else if (i < manualFrom) status = 'skipped';
    else if (currentIdx === -1) { status = 'current'; currentIdx = i; }
    else status = 'locked';
    if (done) prevDone = done.date;
    const pct = done ? 100 : status === 'locked' || status === 'skipped' ? 0 : items.length ? Math.round((items.reduce((a, x) => a + x.ratio, 0) / items.length) * 100) : 0;
    res.push({ ph, i, status, items, allMet, done, pct, from,
      overdue: status === 'current' && t > ph.end ? daysBetween(ph.end, t) : 0,
      notStarted: status === 'current' && t < from });
  });
  return { phases: res, currentIdx, latest, today: t };
}

// 現在の段階が条件を満たしていれば、完了を履歴に記録（自動）。完了した段階は戻さない。
export async function syncCompletion(rm) {
  let ev = await evaluate(rm);
  const added = [];
  for (let guard = 0; guard < rm.phases.length; guard++) {
    const cur = ev.phases[ev.currentIdx];
    if (!cur || !cur.allMet || cur.notStarted) break;
    await addLog({ type: 'complete', phaseId: cur.ph.id, text: `「${cur.ph.name}」の達成条件をすべて満たし完了`,
      snapshot: cur.items.map((x) => `${x.label} ${x.actual}${x.unit}/${x.target}${x.unit}`).join('、') });
    added.push(cur.ph.name);
    ev = await evaluate(rm);
  }
  return { ev, added };
}

export const isValidDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !Number.isNaN(parseDate(s).getTime());
