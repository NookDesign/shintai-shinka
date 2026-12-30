// コーチ相談で本人が書いた内容から「記録の候補」を作る（v0.7.1）
// ・本人が書いた数値・事実だけを候補にする。書かれていない値は補わない（未記録のまま）。
// ・候補は必ず本人の確認（「登録する」ボタン）を経てから保存する。自動では保存しない。
// ・既に記録がある項目は上書きしない（「既に記録あり」と伝えるだけ）。
// ・推定値（ご飯の栄養・量の書かれていないプロテイン1杯）は source: 'estimate' で保存し、表示でも「推定」と明記する。
import * as db from './db.js';
import { exerciseMap } from './data.js';
import { today, addDays, dayHour, dayClock } from './util.js';
import { getPlan, isTrainingDay, itemName, dowOf } from './plan.js';
import { getTodayMenu } from './todayMenu.js';
import { deriveSoreness, MAP_PARTS } from './soremap.js';

const r1 = (n) => Math.round(n * 10) / 10;
// ご飯1合（食事画面と同じ推定値：八訂 精白米めし 100gあたり156kcal・P2.5g・F0.3g・C37.1g、1合≈330g）
const RICE_G_PER_GO = 330;
const RICE_PER_100 = { kcal: 156, p: 2.5, f: 0.3, c: 37.1 };
const riceFor = (go) => Object.fromEntries(Object.entries(RICE_PER_100).map(([k, v]) => [k, r1(v * RICE_G_PER_GO * go / 100)]));
// プロテイン1杯（量が書かれていないときの推定）
const SHAKE_EST = { p: 20, kcal: 110 };
const FATIGUE_LBL = ['', 'なし', '少し', 'ふつう', '強い', '非常に強い'];
const COND_LBL = ['', '悪い', 'やや悪い', 'ふつう', '良い', 'とても良い'];
const SORE_LBL = ['なし', '軽い', '中', '強い'];

function guessMealType() {
  const h = dayHour();
  if (h < 10) return '朝食';
  if (h < 15) return '昼食';
  if (h < 17) return '間食';
  return '夕食';
}
// 全角数字・記号を半角に
const half = (s) => String(s || '').replace(/[０-９．＋－×ｘＸ：]/g, (c) => ({ '．': '.', '＋': '+', '－': '-', '×': '×', 'ｘ': 'x', 'Ｘ': 'x', '：': ':' }[c] ?? String.fromCharCode(c.charCodeAt(0) - 0xFEE0)));
const KANJI_NUM = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const kanji = (s) => s.replace(/[一二三四五六七八九十](?=[杯回合セット時間])/g, (c) => String(KANJI_NUM[c]));
const pad = (n) => String(n).padStart(2, '0');
// 質問（「〜でいい？」「〜すべき？」）の中の数字は記録にしない。報告の言い方（〜た・〜てる）があれば記録の候補にする。
const REPORT = /(やった|やりました|やってきた|した|しました|できた|食べた|たべた|食った|食べました|飲んだ|のんだ|飲みました|寝た|ねた|眠った|起きた|測った|計った|だった|でした|あった|ある|てる|ている|痛い|いたい|だるい|しんどい|疲れ|つかれ|完了|終わった|おわった|済|kg$|回$|セット$)/;
const QUESTION = /([?？]|方がいい|ほうがいい|べき|には|ればいい|たらいい|ますか|かな|でいい|てもいい|どう)/;
function sentenceAt(raw, idx) {
  const st = Math.max(raw.lastIndexOf('。', idx), raw.lastIndexOf('\n', idx), raw.lastIndexOf('？', idx - 1), raw.lastIndexOf('?', idx - 1)) + 1;
  const ends = ['。', '\n', '？', '?', '！', '!'].map((c) => raw.indexOf(c, idx)).filter((x) => x >= 0);
  const en = ends.length ? Math.min(...ends) + 1 : raw.length;
  return raw.slice(st, en);
}
const isReport = (sent) => REPORT.test(sent.replace(/[?？!！。\s]+$/, '')) || !QUESTION.test(sent);

// 種目名の照合用：正式名と、よく使う略し方
const SHORT = { 'ベンチ': 'ベンチプレス', 'ラットプル': 'ラットプルダウン', 'チェスト': 'チェストプレス', 'インクラインチェスト': 'インクラインチェストプレス', 'インクライン': 'アイソラテラルインクラインプレス', 'インクラインダンベル': 'インクラインダンベルプレス', 'ペックフライ': 'ペクトラルフライ', 'ペック': 'ペクトラルフライ', 'フライ': 'ペクトラルフライ', 'プレスダウン': 'ケーブルプレスダウン', 'ショルダー': 'ショルダープレス', 'リアデルト': 'リアデルトフライ', 'リアレイズ': 'リアデルトフライ', 'ロー': 'ローマシン', 'シーテッドロウ': 'ローマシン', 'tバー': 'Tバーロウ', 'Tバー': 'Tバーロウ', 'ハンマー': 'ハンマーカール', 'ez': 'EZバーカール', 'EZ': 'EZバーカール', 'サイドレイズ': 'ダンベルサイドレイズ', 'カール': 'ダンベルカール', 'オーバーヘッド': 'オーバーヘッドエクステンション' };

export function findExercise(seg, exList, menuNames) {
  const s = seg.toLowerCase();
  let best = null;
  const consider = (name, key, ex) => {
    if (!s.includes(key.toLowerCase())) return;
    const score = key.length * 10 + (menuNames.includes(name) ? 5 : 0);
    if (!best || score > best.score) best = { ex, score };
  };
  for (const ex of exList) consider(ex.name, ex.name, ex);
  for (const [k, full] of Object.entries(SHORT)) {
    // 略称は今日のメニューにある種目を優先（例：「サイドレイズ」→今日がケーブルの日ならケーブルサイドレイズ）
    const inMenu = menuNames.find((n) => n.includes(k) || n === full);
    const ex = exList.find((e) => e.name === (inMenu || full));
    if (ex) consider(ex.name, k, ex);
  }
  return best?.ex || null;
}

function parseSets(seg) {
  const s = seg.replace(/\s+/g, '');
  const bw = /自重/.test(s);
  let m = s.match(/(\d+(?:\.\d+)?)(?:kg|キロ)?[×x*](\d+)(?:回)?(?:[×x*](\d+)(?:セット|set)?)?/i);
  if (m && (/kg|キロ/i.test(s) || m[3])) return { weight: Number(m[1]), reps: Number(m[2]), sets: m[3] ? Number(m[3]) : 1 };
  const w = s.match(/(\d+(?:\.\d+)?)(?:kg|キロ)/i);
  const r = s.match(/(\d+)回/);
  const st = s.match(/(\d+)(?:セット|set)/i);
  if (!r) return { weight: w ? Number(w[1]) : bw ? 0 : null, reps: null, sets: st ? Number(st[1]) : null };
  return { weight: w ? Number(w[1]) : bw ? 0 : null, reps: Number(r[1]), sets: st ? Number(st[1]) : 1 };
}

// 本文 → 候補の配列 [{ kind, label, data, note?, blocked? }]
export async function extractRecords(text) {
  const raw = kanji(half(text));
  const t = today();
  const out = [];
  const notes = []; // 記録できなかった理由（返答で伝える）

  // --- 体重 ---
  const wm = raw.match(/体重[^\d]{0,4}(\d{2,3}(?:\.\d)?)/) || raw.match(/^\s*(\d{2,3}\.\d)\s*(?:kg|キロ)\s*(?:だった|でした)?\s*[。!！]?\s*$/i);
  if (wm && isReport(sentenceAt(raw, wm.index)) && !/(目標|まで|なるには|なったら|なれる)/.test(sentenceAt(raw, wm.index))) {
    const v = Number(wm[1]);
    if (v >= 20 && v <= 300) {
      const ex = (await db.getByDate('weights', t))[0];
      out.push(ex ? { kind: 'weight', blocked: true, label: `体重 ${v.toFixed(1)}kg`, note: `今日は既に${ex.weight.toFixed(1)}kgで記録済み。上書きはしない（直すなら身体管理の履歴から）` }
        : { kind: 'weight', label: `体重 ${v.toFixed(1)}kg（今日・実測）`, data: { date: t, weight: r1(v), note: 'コーチ相談から登録', source: 'measured' } });
    }
  }

  // --- ご飯（合） ---
  const rm = raw.match(/(?:ご飯|ごはん|米|白米|飯)[^\d。、]{0,6}(\d+(?:\.\d+)?)\s*合/) || raw.match(/(\d+(?:\.\d+)?)\s*合[^。、]{0,6}(?:食べ|食っ|たべ)/);
  if (rm && isReport(sentenceAt(raw, rm.index))) {
    const go = Number(rm[1]);
    if (go > 0 && go <= 5) out.push({ kind: 'meal', label: `食事：ご飯${go}合（約${Math.round(riceFor(go).kcal)}kcal・P${riceFor(go).p}g・推定）`,
      data: { date: t, mealType: guessMealType(), mode: 'simple', name: 'ご飯', amount: `${go}合（約${Math.round(RICE_G_PER_GO * go)}g）`, ...riceFor(go), source: 'estimate', riceGo: go, proteinShake: false, proteinGrams: null, items: [], note: 'コーチ相談から登録' } });
  }

  // --- プロテイン ---
  const pi = raw.search(/プロテイン/);
  if (pi >= 0 && /(飲んだ|のんだ|飲みました|飲んで|摂った|とった|取った)/.test(sentenceAt(raw, pi)) && !/(飲んでない|飲めてない|飲んでいない|飲んでなかった|忘れ|まだ飲)/.test(raw)) {
    const n = Number((raw.match(/プロテイン[^\d。、]{0,6}(\d)\s*(?:杯|回|本)/) || [])[1] || 1);
    const g = (raw.match(/プロテイン[^。、]{0,12}?(\d{1,3})\s*g/i) || [])[1];
    for (let i = 0; i < Math.min(n, 5); i++) {
      const pg = g ? Number(g) : SHAKE_EST.p;
      out.push({ kind: 'meal', label: `食事：プロテイン1杯（P${pg}g${g ? '' : '・推定'}${n > 1 ? `・${i + 1}/${n}` : ''}）`,
        data: { date: t, mealType: guessMealType(), mode: 'simple', name: 'プロテイン', amount: '1杯', kcal: g ? null : SHAKE_EST.kcal, p: pg, f: null, c: null, source: g ? 'label' : 'estimate', riceGo: 0, proteinShake: true, proteinGrams: pg, items: [], note: g ? 'コーチ相談から登録' : 'コーチ相談から登録（量は推定）' } });
    }
  }

  // --- 睡眠 ---
  const rec = (await db.getByDate('recovery', t))[0] || null;
  const recPatch = {}; const recLabels = [];
  const sl = raw.match(/(\d{1,2})(?::(\d{2})|時(半)?)\s*(?:に|ごろ|頃)?\s*寝[^\d]{0,12}(\d{1,2})(?::(\d{2})|時(半)?)\s*(?:に|ごろ|頃)?\s*起き/);
  const sh = raw.match(/(\d{1,2}(?:\.\d)?)\s*時間\s*(?:(\d{1,2})\s*分)?\s*(?:しか)?\s*(?:寝|睡眠|眠)/) || raw.match(/(?:睡眠|寝たの)[^\d]{0,4}(\d{1,2}(?:\.\d)?)\s*時間\s*(?:(\d{1,2})\s*分)?/);
  if (sl && isReport(sentenceAt(raw, sl.index))) {
    const bh = Number(sl[1]) % 24, bm = sl[2] ? Number(sl[2]) : sl[3] ? 30 : 0, wh = Number(sl[4]) % 24, wmn = sl[5] ? Number(sl[5]) : sl[6] ? 30 : 0;
    let min = (wh * 60 + wmn) - (bh * 60 + bm); if (min <= 0) min += 1440;
    if (min <= 16 * 60) { recPatch.bedTime = `${pad(bh)}:${pad(bm)}`; recPatch.wakeTime = `${pad(wh)}:${pad(wmn)}`; recPatch.sleepMin = min; recLabels.push(`睡眠 ${dayClock(recPatch.bedTime)}〜${dayClock(recPatch.wakeTime)}（${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}）`); }
  } else if (sh && isReport(sentenceAt(raw, sh.index)) && !/仮眠/.test(raw.slice(Math.max(0, sh.index - 4), sh.index + sh[0].length))) {
    const min = Math.round(Number(sh[1]) * 60 + (sh[2] ? Number(sh[2]) : 0));
    if (min > 0 && min <= 16 * 60) { recPatch.sleepMin = min; recLabels.push(`夜の睡眠 ${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}（就寝・起床の時刻は未記録）`); }
  }
  const nap = raw.match(/仮眠[^\d]{0,4}(\d{1,3})\s*分/) || raw.match(/仮眠[^\d]{0,4}(\d(?:\.\d)?)\s*時間/);
  if (nap) { const v = /時間/.test(nap[0]) ? Math.round(Number(nap[1]) * 60) : Number(nap[1]); if (v > 0 && v <= 300) { recPatch.napMin = v; recLabels.push(`仮眠 ${v}分`); } }

  // --- 疲労・体調 ---
  if (/(疲れてない|疲れていない|疲労なし|元気)/.test(raw)) { recPatch.fatigue = 1; recLabels.push(`疲労：${FATIGUE_LBL[1]}`); }
  else if (/(ヘトヘト|へとへと|疲労困憊|死ぬほど疲|ボロボロ|動けない)/.test(raw)) { recPatch.fatigue = 5; recLabels.push(`疲労：${FATIGUE_LBL[5]}`); }
  else if (/(めちゃくちゃ|めっちゃ|すごく|かなり|クタクタ|くたくた|超)(疲|つかれ|だる|しんど)/.test(raw)) { recPatch.fatigue = 4; recLabels.push(`疲労：${FATIGUE_LBL[4]}`); }
  else if (/(少し|ちょっと|やや)(疲|つかれ|だる|しんど)/.test(raw)) { recPatch.fatigue = 2; recLabels.push(`疲労：${FATIGUE_LBL[2]}`); }
  else if (/(疲れ|つかれ|疲労|だるい|しんどい)/.test(raw)) { recPatch.fatigue = 3; recLabels.push(`疲労：${FATIGUE_LBL[3]}`); }
  if (/(熱がある|熱っぽい|発熱|風邪|体調不良|吐き気|下痢)/.test(raw)) { recPatch.sick = true; recLabels.push('体調不良あり'); }
  else if (/体調[^。、]{0,3}(最悪)/.test(raw)) { recPatch.condition = 1; recLabels.push(`体調：${COND_LBL[1]}`); }
  else if (/体調[^。、]{0,3}(悪い|よくない|良くない|微妙)/.test(raw)) { recPatch.condition = 2; recLabels.push(`体調：${COND_LBL[2]}`); }
  else if (/体調[^。、]{0,3}(いい|良い|よい|万全|最高)/.test(raw)) { recPatch.condition = 4; recLabels.push(`体調：${COND_LBL[4]}`); }

  // --- 筋肉痛（部位別）・痛み ---
  const PART_WORDS = { 胸: '胸', 大胸筋: '胸', 肩: '肩', 三角筋: '肩', 背中: '背中', 広背筋: '背中', 二頭: '二頭筋', 力こぶ: '二頭筋', 三頭: '三頭筋', 二の腕: '三頭筋', 前腕: '前腕', 腹: '腹', 脚: '脚', 足: '脚', 太もも: '脚', ふくらはぎ: 'ふくらはぎ' };
  const sore = {};
  for (const seg of raw.split(/[。、,\n！!？?]/)) {
    if (!/筋肉痛|張って|はって|張り/.test(seg)) continue;
    const lv = /(ひどい|強い|激しい|かなり|めっちゃ|すごい|動けない)/.test(seg) ? 3 : /(少し|ちょっと|軽い|軽く)/.test(seg) ? 1 : /(ない|なし)/.test(seg) ? 0 : 2;
    for (const [w, p] of Object.entries(PART_WORDS)) if (seg.includes(w) && MAP_PARTS.includes(p)) sore[p] = lv;
  }
  const soreParts = Object.keys(sore);
  if (soreParts.length) recLabels.push(`筋肉痛：${soreParts.map((p) => `${p} ${SORE_LBL[sore[p]]}`).join('・')}`);
  const painSeg = raw.split(/[。、,\n！!？?]/).find((seg) => /(痛い|痛む|痛み|いたい)/.test(seg) && !/筋肉痛/.test(seg) && !/(痛くない|痛みはない|痛みなし)/.test(seg));
  let pain = null;
  if (painSeg) {
    const parts = ['肩', '胸', '背中', '前腕', '腹', '脚'].filter((p) => painSeg.includes(p));
    pain = { parts, note: painSeg.trim().slice(0, 60) };
    recLabels.push(`痛み：${parts.length ? parts.join('・') : '部位は未入力'}（${pain.note}）`);
  }
  if (recLabels.length) {
    // 既に入っている項目は上書きしない
    const kept = [], skipped = [];
    const has = (k) => rec && rec[k] != null && rec[k] !== '' && !(Array.isArray(rec[k]) && !rec[k].length);
    for (const k of Object.keys(recPatch)) if (has(k) && !(k === 'sick' && rec.sick === false)) { skipped.push(k); delete recPatch[k]; }
    if (skipped.length) notes.push(`睡眠・体調のうち既に記録済みの項目（${skipped.map((k) => ({ sleepMin: '睡眠', bedTime: '就寝', wakeTime: '起床', napMin: '仮眠', fatigue: '疲労', condition: '体調', sick: '体調不良' }[k])).filter(Boolean).join('・')}）は上書きしない`);
    const soreNew = Object.fromEntries(Object.entries(sore).filter(([p]) => rec?.soreMap?.[p] == null));
    if (Object.keys(soreNew).length < soreParts.length) notes.push('既に身体マップに記録済みの部位の筋肉痛は上書きしない');
    const labels = recLabels.filter((l) => !(skipped.some((k) => ({ sleepMin: /睡眠/, bedTime: /睡眠/, napMin: /仮眠/, fatigue: /疲労/, condition: /体調：/, sick: /体調不良/ }[k] || /$^/).test(l))))
      .map((l) => (l.startsWith('筋肉痛：') ? (Object.keys(soreNew).length ? `筋肉痛：${Object.keys(soreNew).map((p) => `${p} ${SORE_LBL[soreNew[p]]}`).join('・')}` : null) : l)).filter(Boolean);
    if (labels.length) out.push({ kind: 'recovery', label: `睡眠・体調：${labels.join('／')}`, data: { patch: recPatch, sore: soreNew, pain } });
  }

  // --- 筋トレ（種目名＋回数がある部分だけ） ---
  const plan = await getPlan();
  const exMap = await exerciseMap();
  const exList = Object.values(exMap);
  const menuDow = (await getTodayMenu(plan)) ?? dowOf(today());
  const menuItems = (plan.days[menuDow]?.items) || [];
  const menuNames = menuItems.map((i) => itemName(i, exMap));
  const sets = [];
  for (const seg of raw.split(/[。、,\n]|(?:それと|あと|と)(?=[^\d\s回セットkgキロ])/)) {
    if (!/\d/.test(seg) && !/自重/.test(seg)) continue;
    if (!isReport(sentenceAt(raw, Math.max(0, raw.indexOf(seg))))) continue;
    const ex = findExercise(seg, exList, menuNames);
    if (!ex) continue;
    const p = parseSets(seg);
    if (p.reps == null) { notes.push(`${ex.name}は回数が書かれていないので登録できない（例：「${ex.name} 20kg 10回 3セット」）`); continue; }
    if (p.weight == null) { notes.push(`${ex.name}は重量が書かれていないので登録できない（自重なら「自重」と書け）`); continue; }
    if (p.reps > 100 || p.sets > 10 || p.weight > 500) continue;
    sets.push({ ex, ...p });
  }
  if (sets.length) out.push({ kind: 'training', label: `筋トレ：${sets.map((x) => `${x.ex.name} ${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}回×${x.sets}セット`).join('／')}`, data: { sets: sets.map((x) => ({ exerciseId: x.ex.id, weight: x.weight, reps: x.reps, sets: x.sets })), menuDow } });

  return { items: out, notes, domain: out[0]?.kind || null };
}

// 確認後の保存。戻り値：保存した内容の説明
export async function saveRecords(items) {
  const t = today();
  const done = [];
  for (const it of items) {
    if (it.blocked) continue;
    if (it.kind === 'weight') {
      if ((await db.getByDate('weights', it.data.date)).length) { done.push('体重：今日は既に記録があったので登録しなかった'); continue; }
      await db.put('weights', { ...it.data }); done.push(it.label);
    } else if (it.kind === 'meal') {
      await db.put('meals', { ...it.data }); done.push(it.label);
    } else if (it.kind === 'recovery') {
      const ex = (await db.getByDate('recovery', t))[0] || null;
      const rec = { ...(ex || { date: t, source: 'reported' }) };
      for (const [k, v] of Object.entries(it.data.patch)) if (rec[k] == null || rec[k] === '' || (k === 'sick' && !rec.sick)) rec[k] = v;
      if (Object.keys(it.data.sore || {}).length) { rec.soreMap = { ...(rec.soreMap || {}) }; for (const [p, v] of Object.entries(it.data.sore)) if (rec.soreMap[p] == null) rec.soreMap[p] = v; deriveSoreness(rec); }
      if (it.data.pain) { rec.pain = true; rec.painParts = [...new Set([...(rec.painParts || []), ...it.data.pain.parts])]; rec.painNote = [rec.painNote, it.data.pain.note].filter(Boolean).join('／'); }
      rec.note = [rec.note, 'コーチ相談から登録した項目あり'].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join('／');
      await db.put('recovery', rec); done.push(it.label);
    } else if (it.kind === 'training') {
      await addTraining(it.data); done.push(it.label);
    }
  }
  return done;
}

// 筋トレ：記録途中（下書き）があればそこへ、なければ今日の記録（同じメニュー）へ追加。どちらもなければ新しく作る。
async function addTraining({ sets, menuDow }) {
  const t = today();
  const plan = await getPlan();
  const pd = plan.days[menuDow] || null;
  const targetOf = (exId) => { const i = (pd?.items || []).find((x) => x.exerciseId === exId); return i ? { sets: i.sets, repLo: i.repLo, repHi: i.repHi } : null; };
  const addTo = (entries) => {
    for (const s of sets) {
      let e = entries.find((x) => x.exerciseId === s.exerciseId);
      if (!e) { e = { exerciseId: s.exerciseId, ...(targetOf(s.exerciseId) ? { target: targetOf(s.exerciseId) } : {}), sets: [] }; entries.push(e); }
      // 下書きの空欄セット（回数未入力）を先に埋め、足りなければ追加
      for (let k = 0; k < s.sets; k++) {
        const blank = e.sets.find((x) => !(Number(x.reps) > 0));
        if (blank) { blank.weight = s.weight; blank.reps = s.reps; } else e.sets.push({ weight: s.weight, reps: s.reps });
      }
    }
  };
  const draft = await db.getSetting('trainingDraft', null);
  let id = null;
  if (draft?.state?.date === t && (draft.state.entries || []).length) {
    // 記録途中：入力画面（下書き）と記録の両方に足す。同じ番号なので二重にはならない
    id = draft.state.id || (draft.state.id = db.uid());
    addTo(draft.state.entries);
    await db.setSetting('trainingDraft', { ...draft, savedAt: new Date().toISOString() });
  }
  const sessions = (await db.getByDate('sessions', t)).filter((s) => (s.entries || []).length);
  let s = sessions.find((x) => (id ? x.id === id : x.planDow === menuDow)) || null;
  if (!s) s = { date: t, durationMin: null, startTime: null, endTime: null, note: 'コーチ相談から登録', entries: [], ...(pd && isTrainingDay(pd) ? { planDow: menuDow, planTitle: pd.title } : {}) };
  if (id) s.id = id;
  addTo(s.entries);
  s.entries.forEach((e) => { e.sets = e.sets.filter((x) => Number(x.reps) > 0).map((x) => ({ weight: Number(x.weight) || 0, reps: Number(x.reps), ...(x.rpe != null ? { rpe: x.rpe } : {}) })); });
  await db.put('sessions', s);
  return 'session';
}
export const _test = { half, parseSets, kanji, addDays };
