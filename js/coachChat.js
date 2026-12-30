// 専属コーチへの相談（チャット）— 回答エンジン
// ・AIではなくルールベース。本人の記録（今日のメニュー・実施状況・筋肉痛マップ・睡眠・食事・体重）と、Q&A集だけから答える。
// ・データにもQ&A集にもないことは「答えられない」と返す（それらしい答えを作らない）。
// ・数値の推定（ご飯1合・プロテイン1杯など）は「推定」と明記する。
// ・answer() が返すのは吹き出しの配列 [{ text, link?: { href, label } }]。会話の履歴は setting coachChat に保存。
import * as db from './db.js';
import { lastRecord, suggestNext, withPlanItem, getGoals, requiredPace } from './data.js';
import { today, addDays, weekStart, jpDate, avg, dayHour } from './util.js';
import { loadTrainerContext } from './trainerUI.js';
import { evaluateDay, dayNutrition } from './trainer.js';
import { getPlan, todayAdvice, isTrainingDay, itemName, weekReport, DOW_JP, restText, dowOf } from './plan.js';
import { getTodayMenu } from './todayMenu.js';
import { findExercise } from './chatRecords.js';
import * as adv from './coachAdvisor.js';
import { loadLifeData, daySchedule, weekSummary } from './life.js';

export const CHAT_KEY = 'coachChat';
export const CHAT_MAX = 300;

// 推定値（日本食品標準成分表2020年版（八訂）の「こめ［水稲めし］精白米」100gあたり156kcal・たんぱく質2.5g、1合炊くと約330gとして）
const RICE_GO = { kcal: 515, p: 8 };
// プロテイン1杯（製品で異なる。一般的な1食分の目安として）
const SHAKE = { kcal: 110, p: 20 };

// 質問の入口（カテゴリ別）。自由入力はいつでも使える
export const QUICK_GROUPS = [
  { label: '今日のトレーニング', qs: ['今日のメニューは？', '何を意識すればいい？', '重量を上げてもいい？', 'まだやった方がいい？', '60分以内に終わらせるには？', '今日は休んだ方がいい？'] },
  { label: '増量・体重', qs: ['60kgまで何kg？', '70kgまでの計画は？', '今の増量ペースは？', '最近体重が増えていないけどどうする？'] },
  { label: '食事・栄養', qs: ['今日何を食べればいい？', 'タンパク質は足りている？', '増量におすすめの食材は？', 'コンビニで買うなら？'] },
  { label: '身体づくり', qs: ['肩を大きくするには？', '胸を厚くするには？', '腕を太くするには？', '背中を広くするには？', '今の身体に足りないものは？'] },
  { label: '回復・生活', qs: ['昨日あまり寝ていないけど筋トレしていい？', '筋肉痛があるけど鍛えていい？', '面談で寝るのが遅くなった場合はどうする？', '今週の事業作業は？'] },
  { label: '総合相談', qs: ['今の自分に必要なことは？', '改善するべきことは？', '今週の課題は？', '今週の成長を教えて', '来週のトレーニングを調整して', '目標達成までの計画を見直して'] },
];
export const QUICK = [
  { q: 'まだやった方がいい？', label: 'まだやるべき？' },
  { q: '何がおすすめ？', label: 'おすすめは？' },
  { q: '今日の食事は足りてる？', label: '今日の食事' },
  { q: '次は何キロでやればいい？', label: '次の重量' },
  { q: '今日は休んでもいい？', label: '休んでいい？' },
  { q: '筋肉痛があるけどやるべき？', label: '筋肉痛' },
  { q: '体重のペースは順調？', label: '体重ペース' },
  { q: '今週の回数は足りてる？', label: '今週' },
  { q: '何が聞ける？', label: '質問一覧' },
];

// ---------- データ ----------
export async function loadChatData(now = new Date()) {
  const ctx = await loadTrainerContext();
  const plan = await getPlan();
  const t = today(), tt = t; // どちらも 5:00〜29:00 区切りの今日
  const rec = ctx.recoveryBy[t] || ctx.recoveryBy[tt] || null;
  const latestW = ctx.weights[ctx.weights.length - 1] || null;
  const draftRaw = await db.getSetting('trainingDraft', null);
  const draft = draftRaw?.state?.date === tt ? draftRaw.state : null;
  const todaySessions = (ctx.sessionsBy[tt] || []).filter((s) => (s.entries || []).length);
  // 今日のメニュー：ホームで選んだもの → 記録途中・保存済みの記録のメニュー → 曜日の予定
  const menuDow = (await getTodayMenu(plan, tt)) ?? draft?.planDow ?? todaySessions.find((s) => s.planDow != null)?.planDow ?? null;
  const adv = todayAdvice(plan, tt, { rec, sessions: ctx.sessions, exMap: ctx.exMap, latestWeight: latestW?.weight ?? null, menuDow });
  // 種目ごとの今日の実施セット数（保存済み＋記録途中）
  const doneSets = {}, doneFlag = {};
  // 種目IDに加えて種目名でも数える（同じ名前の種目が別IDで登録されていても漏らさない）
  const doneNames = {};
  const addE = (e) => {
    const n = (e.sets || []).filter((s) => Number(s.reps) > 0).length;
    doneSets[e.exerciseId] = (doneSets[e.exerciseId] || 0) + n;
    const nm = ctx.exMap[e.exerciseId]?.name; if (nm) doneNames[nm] = (doneNames[nm] || 0) + n;
  };
  // 「完了」で保存した記録と、その続きの下書きは同じ内容なので、下書きの方だけを数える
  const notInDraft = (s) => !draft?.id || s.id !== draft.id;
  todaySessions.filter(notInDraft).forEach((s) => s.entries.forEach(addE));
  (draft?.entries || []).forEach((e) => { addE(e); if (e.done) doneFlag[e.exerciseId] = true; });
  const items = (adv.plan.items || []).map((i) => {
    const names = [itemName(i, ctx.exMap), ...(i.aliases || [])];
    const done = Math.max(doneSets[i.exerciseId] || 0, ...names.map((n) => doneNames[n] || 0));
    const complete = !!doneFlag[i.exerciseId] || done >= i.sets;
    const ex = ctx.exMap[i.exerciseId];
    const sug = suggestNext(lastRecord(ctx.sessions, i.exerciseId, { beforeDate: addDays(tt, -1) }), withPlanItem(ex, i), { failureOk: plan.intensity !== 'rir' });
    return { ...i, name: itemName(i, ctx.exMap), done, left: complete ? 0 : Math.max(0, i.sets - done), complete, sug };
  });
  const day = evaluateDay(ctx, t, { final: false });
  const nut = dayNutrition(ctx.mealsBy[t] || []);
  const doneList = Object.entries(doneNames).filter(([, n]) => n > 0).map(([n, k]) => `${n} ${k}セット`);
  const life = await loadLifeData();
  const sched = daySchedule(life, plan, tt);
  const goals = await getGoals();
  return { ctx, plan, t, tt, now, menuDow, life, sched, goals, doneList, hour: dayHour(now), rec, adv, draft, todaySessions, items, day, nut, latestW,
    started: todaySessions.length > 0 || Object.values(doneSets).some((n) => n > 0),
    trainingDay: isTrainingDay(adv.plan) };
}

// ---------- 意図の判定 ----------
const norm = (s) => String(s || '').toLowerCase().replace(/[\s　、。,.!！?？「」]/g, '')
  .replace(/[ァ-ン]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60)); // カタカナ→ひらがな
const K = (...w) => w.map(norm);

// 上から順に照合。score が最も高い意図を採用（同点は先のもの）
const INTENTS = [
  { id: 'help', kw: K('何が聞ける', '何を聞け', '質問一覧', '使い方', 'ヘルプ', 'help', 'できること') },
  { id: 'more', kw: K('まだ', 'もっと', '追加', 'やるべき', 'やった方', 'やったほう', '足りない', '物足りない', '続け', 'もう少し', '終わり', '帰って', 'やりきった', 'もう1', 'もういっ') },
  { id: 'recommend', kw: K('おすすめ', 'オススメ', '何をすれば', '何すれば', 'なにすれば', '何したら', '何をしたら', '今から何', 'やること', '残り') },
  { id: 'menu', kw: K('今日のメニュー', 'メニュー', '何の日', '今日は何', '種目') },
  { id: 'weight', kw: K('何キロ', '何kg', '重量', '次回', '重さ', '上げて', '上げる', '回数') },
  { id: 'rest', kw: K('休んで', '休んだ方', '休むべき', '休み', '休む', 'サボ', 'さぼ', 'だるい', 'しんどい', '行きたくない', 'めんどう', '面倒', 'オフ', '疲れ', 'つかれ', '寝ていない', '寝てない', '寝不足') },
  { id: 'sore', kw: K('筋肉痛があ', '筋肉痛ある', '筋肉痛だけど', '筋肉痛', '張って', 'はって', '痛い', '痛み', 'いたい') },
  { id: 'food', kw: K('食事', '食べ', 'ご飯', 'ごはん', '米', 'カロリー', 'kcal', 'タンパク', 'たんぱく', 'プロテイン', '栄養', 'pfc', '何合') },
  { id: 'pace', kw: K('体重', 'ペース', '増えて', '増えない', '順調', '何kgまで', '目標まで', '間に合う') },
  { id: 'sleep', kw: K('睡眠', '寝', '眠', '仮眠') },
  { id: 'week', kw: K('今週', '週何回', '週の回数', '頻度') },
];

import { FAQ, CATEGORIES, similarFaq, closestFaq } from './coachFaq.js';
const FAQN = FAQ.map((f) => ({ ...f, kwn: [norm(f.t), ...(f.alt || []).map(norm), ...f.kw.map(norm)].filter((k) => k.length >= 2) }));

export function detect(text) {
  const n = norm(text);
  if (!n) return { type: 'none' };
  let best = null;
  INTENTS.forEach((it, idx) => { const s = it.kw.filter((k) => n.includes(k)).reduce((a, k) => a + k.length, 0); if (s > 0 && (!best || s > best.s)) best = { type: 'intent', id: it.id, s, idx }; });
  let faq = null;
  // Q&Aの言い回しは具体的なので少し優先（「プロテインはいつ飲む？」→ 食事の集計ではなくタイミングの回答）
  const exact = FAQN.find((f) => norm(f.t) === n);
  if (exact) return { type: 'faq', f: exact, s: 999 };
  FAQN.forEach((f) => { const m = f.kwn.filter((k) => n.includes(k)); const s = m.length ? m.reduce((a, k) => a + k.length, 0) + 3 : 0; if (s > 0 && (!faq || s > faq.s)) faq = { type: 'faq', f, s }; });
  // 一般的な質問の言い回し（「筋肉痛がない」など）が長く一致したらQ&Aを優先
  if (faq && (!best || faq.s >= best.s)) return faq;
  // 言い換え例と文として近い（似ている度合い0.6以上）なら、短い単語の一致よりそちらを優先
  const near = closestFaq(text, norm);
  if (near && near.s >= 0.6 && (!best || best.s < 6)) return { type: 'faq', f: FAQN.find((f) => f.t === near.f.t), s: near.s };
  return best || { type: 'none' };
}

// ---------- 回答の部品 ----------
const B = (text, link) => (link ? { text, link } : { text });
const r0 = (n) => Math.round(n);
const fmtKcal = (n) => `${r0(n).toLocaleString()}kcal`;

function safetyStop(d) {
  const r = d.rec;
  if (r && (r.sick || r.condition === 1)) return '体調不良の記録がある。今日はトレーニングしない。回復が最優先だ。';
  return null;
}

function trainingStatus(d) {
  const { adv, items } = d;
  const out = [];
  const stop = safetyStop(d);
  if (stop) { out.push(B(stop)); return { out, state: 'stop' }; }
  if (!d.trainingDay) {
    if (d.started) out.push(B('今日は休息日の予定だが、もうトレーニングを記録している。これ以上は追加しない。休息日は回復のためにある。'));
    else out.push(B(`今日は休息日（${DOW_JP[dowOf(d.tt)]}）。追加のトレーニングはしない。筋肉は休んでいる間に育つ。`));
    return { out, state: 'rest' };
  }
  const left = items.filter((i) => i.left > 0);
  const leftSets = left.reduce((a, i) => a + i.left, 0);
  const lighten = adv.level === 'lighten' ? adv.notes.filter((x) => !x.startsWith('今日の予定「')) : [];
  const recHref = `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.tt)}`;
  if (!d.started) {
    out.push(B(`やるべきだ。今日の「${adv.plan.title}」はまだ1セットも記録がない。${items.length}種目・${leftSets}セット、全部やる。`, { href: recHref, label: 'このメニューで記録する' }));
    if (lighten.length) out.push(B(`ただし今日は軽減する。\n${lighten.map((x) => '・' + x).join('\n')}`));
    return { out, state: 'todo', left };
  }
  const doneLine = d.doneList.length ? `\n今日の記録：${d.doneList.join('・')}${d.draft ? '（記録途中を含む）' : ''}` : '';
  if (left.length) {
    out.push(B(`まだ終わっていない。「${adv.plan.title}」の残りは${left.length}種目・${leftSets}セット。全部終わらせてから帰れ。${doneLine}`, { href: '#training', label: '今日の記録を開く' }));
    if (lighten.length) out.push(B(`今日の条件：\n${lighten.map((x) => '・' + x).join('\n')}`));
    return { out, state: 'partial', left };
  }
  out.push(B(`「${adv.plan.title}」は全${items.length}種目を完了している。追加のセットはやらなくていい。予定以上に積んでも回復が追いつかず、次回の記録が落ちるだけだ。${doneLine}`));
  return { out, state: 'done', left: [] };
}

function leftList(left) {
  return left.map((i) => `・${i.name}：残り${i.left}セット（${i.repLo}〜${i.repHi}回）${i.sug ? `\n　→ ${i.sug.text}` : i.startWeight ? `\n　→ 初回は${i.startWeight}kgから` : '\n　→ 初回。フォームを保って限界まで出せる重量を探す'}`).join('\n');
}

function nutritionStatus(d, { brief = false } = {}) {
  const it = d.day.items, nut = d.nut, hb = d.ctx.habits || {};
  if (!nut) {
    const tgt = it.kcal?.target || d.ctx.targets?.kcal;
    return [B(`今日の食事はまだ1件も記録がない。食べていないのか、記録していないのか、俺には分からない。${tgt ? `今日の目標は${fmtKcal(tgt)}。` : ''}食べたら記録しろ。`, { href: '#meals', label: '食事を記録する' })];
  }
  const lines = [];
  let needK = null, needP = null;
  if (it.kcal?.target) { needK = it.kcal.target - (nut.kcal || 0); lines.push(`カロリー ${fmtKcal(nut.kcal || 0)} ／ 目標 ${fmtKcal(it.kcal.target)}${needK > 0 ? ` → あと${fmtKcal(needK)}` : ' → 達成'}`); }
  else lines.push(`カロリー ${fmtKcal(nut.kcal || 0)}（目標未設定）`);
  if (it.protein?.target) { needP = it.protein.target - (nut.p || 0); lines.push(`タンパク質 ${r0(nut.p || 0)}g ／ 目標 ${r0(it.protein.target)}g${needP > 0 ? ` → あと${r0(needP)}g` : ' → 達成'}`); }
  else if (nut.p != null) lines.push(`タンパク質 ${r0(nut.p)}g（体重未記録のため目標を出せない）`);
  if (hb.riceMin) lines.push(`ご飯 ${nut.riceGo || 0}合 ／ ${hb.riceMin}〜${hb.riceMax}合`);
  if (hb.proteinTimes) lines.push(`プロテイン ${nut.proteinTimes || 0}回 ／ ${hb.proteinTimes}回`);
  const out = [B(`今日の食事（記録${nut.count}件${nut.estimated ? '・推定値を含む' : ''}）\n${lines.join('\n')}`)];
  if (brief) return out;
  const recs = [];
  const shakeLeft = hb.proteinTimes ? Math.max(0, hb.proteinTimes - (nut.proteinTimes || 0)) : 0;
  const riceLeft = hb.riceMin ? Math.max(0, hb.riceMin - (nut.riceGo || 0)) : 0;
  if (shakeLeft) recs.push(`プロテイン あと${shakeLeft}回（1杯 約${SHAKE.p}g・約${SHAKE.kcal}kcal・推定）`);
  if (riceLeft) recs.push(`ご飯 あと${riceLeft}合（1合 約${RICE_GO.kcal}kcal・P約${RICE_GO.p}g・推定）`);
  let k = needK, p = needP;
  if (k != null) k -= shakeLeft * SHAKE.kcal + riceLeft * RICE_GO.kcal;
  if (p != null) p -= shakeLeft * SHAKE.p + riceLeft * RICE_GO.p;
  if (k != null && k > 150) recs.push(`それでも約${fmtKcal(k)}足りない → ご飯をもう${Math.ceil(k / RICE_GO.kcal)}合、または間食（おにぎり・パン・牛乳）`);
  if (p != null && p > 10) recs.push(`タンパク質がまだ約${r0(p)}g足りない → 肉・魚・卵・納豆を1品足すか、プロテインをもう1杯`);
  if (recs.length) out.push(B(`寝るまでにやること：\n${recs.map((x) => '・' + x).join('\n')}`, { href: '#meals', label: '食事を記録する' }));
  else if ((needK == null || needK <= 0) && (needP == null || needP <= 0)) out.push(B('今日の食事は目標に届いている。この水準を毎日続けろ。'));
  if (!d.ctx.complete[d.t]) out.push(B('食べ終わったら食事画面で「記録完了」を押せ。押すまで今日の評価は確定しない。'));
  return out;
}

function recordGaps(d) {
  const miss = [];
  if (!(d.ctx.weightsBy[d.t] || []).length) miss.push('体重');
  if (!d.rec) miss.push('睡眠・体調');
  return miss.length ? B(`それと、今日の${miss.join('と')}が未記録だ。記録がなければ判断の精度が落ちる。`) : null;
}

// ---------- 意図ごとの回答 ----------
function ansMore(d) {
  const ts = trainingStatus(d);
  const out = [...ts.out];
  if (ts.state === 'todo' || ts.state === 'partial') out.push(B(`おすすめの順番（メニュー順）：\n${leftList(ts.left)}`));
  out.push(...nutritionStatus(d, { brief: ts.state === 'todo' || ts.state === 'partial' }));
  if (ts.state === 'done' || ts.state === 'rest' || ts.state === 'stop') out.push(B('ここからのトレーニングは、食べることと寝ることだ。夜の睡眠は7時間を目標にしろ。'));
  const g = recordGaps(d); if (g) out.push(g);
  return out;
}

function ansRecommend(d) {
  const ts = trainingStatus(d);
  if (ts.state === 'todo' || ts.state === 'partial') return [ts.out[0], B(`これをやれ：\n${leftList(ts.left)}`), B('あと1〜2回できる所で止める。フォームが崩れたらそのセットは終了。ベンチはセーフティを必ず使え。')];
  const out = [B(ts.state === 'done' ? '今日のトレーニングは終わっている。おすすめは「食う・寝る・記録する」の3つだ。' : ts.state === 'stop' ? '体調を戻すことが最優先。食べられる物を食べて、早く寝ろ。' : '今日は休息日。おすすめは「食う・寝る・記録する」の3つだ。')];
  out.push(...nutritionStatus(d));
  if (ts.state === 'rest') out.push(B('時間があるなら、散歩や軽いストレッチ程度はいい。筋トレの追加はしない。'));
  const g = recordGaps(d); if (g) out.push(g);
  return out;
}

function ansMenu(d) {
  const { adv, items } = d;
  if (!d.trainingDay) return [B(`今日は休息日（${adv.plan.purpose || '回復を優先'}）。メニューはない。`)];
  if (!d.sched.train && d.menuDow == null && !d.started) return [B(`【結論】今日（${DOW_JP[dowOf(d.tt)]}）の筋トレは${d.sched.trainWhy}。予定メニューは「${adv.plan.title}」だが、今日はやらない。`), B(d.sched.notes.join('\n') || (adv.plan.optional ? '今週は週4回の設定。余裕があれば「生活スケジュール」で週5回に切り替えれば土曜も予定に入る。' : '休んだ分は翌日に詰め込まない。'), { href: '#schedule', label: '生活スケジュール' })];
  const out = [B(`今日のメニューは「${adv.plan.title}」。\n${items.map((i) => `・${i.name} ${i.sets}セット×${i.repLo}〜${i.repHi}回${restText(i) ? `（${restText(i)}）` : ''}${i.done ? `　済${Math.min(i.done, i.sets)}/${i.sets}` : ''}`).join('\n')}`, { href: `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.tt)}`, label: '記録する' })];
  const notes = adv.notes.filter((x) => !x.startsWith('今日の予定「'));
  if (notes.length) out.push(B(notes.map((x) => '・' + x).join('\n')));
  return out;
}

function ansWeight(d) {
  if (!d.trainingDay) return [B('今日は休息日だ。次のトレーニング日の目安は、その日に聞け。前回の記録を見て出す。')];
  const withSug = d.items.filter((i) => i.sug);
  const out = [B(`今日の各種目の目安（前回の記録から計算）：\n${d.items.map((i) => `・${i.name}：${i.sug ? i.sug.text : i.startWeight ? `初回は${i.startWeight}kgから` : '前回の記録なし。限界まで出せる重量を探して記録しろ'}`).join('\n')}`)];
  out.push(B(withSug.length ? 'ルールは単純だ。全セットで回数の上限に届いたら重量を上げる。届かなければ同じ重量で回数を1回でも増やす。' : '記録がたまれば、次回から具体的な重量を出す。'));
  return out;
}

function ansRest(d) {
  const stop = safetyStop(d);
  if (stop) return [B(`休め。${stop}`)];
  if (!d.trainingDay) return [B('今日はもともと休息日だ。しっかり休め。ただし食事は休むな。')];
  if (d.adv.level === 'rest') return [B(`休んでいい。理由：\n${d.adv.notes.map((x) => '・' + x).join('\n')}`)];
  if (!d.sched.train && !d.started) return [B(`【結論】休んでいい。今日の筋トレは${d.sched.trainWhy}。`), B(`${d.sched.notes.join('\n') || '計画どおりの休養。'}\n休んだ分は翌日に詰め込まない。食事と睡眠は休まない。`)];
  if (d.adv.plan.optional && !d.started) return [B('今日は追加メニューの日だ。今週の4回をやり切っているなら休んでいい。')];
  const out = [];
  if (!d.rec) out.push(B('ダメだ。今日の体調が記録されていないから、休む根拠がない。「だるい」「面倒」は休む理由にならない。', { href: '#recovery', label: '睡眠・体調を記録する' }));
  else out.push(B('ダメだ。記録を見る限り、休むほどの理由はない。'));
  if (d.adv.level === 'lighten') out.push(B(`ただし今日は軽減していい：\n${d.adv.notes.filter((x) => !x.startsWith('今日の予定「')).map((x) => '・' + x).join('\n')}`));
  else out.push(B('疲労が「強い」以上、睡眠5時間30分以下、痛みがあるなら記録しろ。その時は休養か軽減の判断を出す。睡眠を削ってまでやらせることはしない。'));
  out.push(B('まずジムに行って、最初の1セットをやれ。言い訳より行動。'));
  return out;
}

function ansSore(d) {
  const r = d.rec;
  const out = [];
  const sm = r?.soreMap && Object.keys(r.soreMap).length ? r.soreMap : null;
  if (!sm && !r?.pain) {
    out.push(B('今日の筋肉痛がまだ記録されていない。ホームの身体マップで、痛む部位をタップして記録しろ。それで今日のメニューを判断する。', { href: '#home', label: '身体マップへ' }));
    out.push(B('目安：軽い筋肉痛ならウォームアップを丁寧にすれば予定どおりでいい。強い筋肉痛の部位はその日は休ませる。関節の痛みは筋肉痛とは別だ。痛む動きは中止しろ。'));
    return out;
  }
  const notes = d.adv.notes.filter((x) => /筋肉痛|痛み/.test(x));
  if (sm) out.push(B(`記録されている筋肉痛：${Object.entries(sm).filter(([, v]) => v > 0).map(([k, v]) => `${k}（${['', '軽い', '中程度', '強い'][v] || v}）`).join('・') || 'なし'}`));
  out.push(B(notes.length ? notes.join('\n') : '今日のメニューの部位に、休むほどの筋肉痛はない。予定どおりやれ。'));
  return out;
}

async function ansPace(d) {
  const ws = d.ctx.weights;
  if (!ws.length) return [B('体重の記録がない。まず測れ。')];
  const latest = ws[ws.length - 1];
  const last7 = ws.filter((w) => w.date > addDays(d.t, -7)).map((w) => w.weight);
  const prev7 = ws.filter((w) => w.date > addDays(d.t, -14) && w.date <= addDays(d.t, -7)).map((w) => w.weight);
  const a7 = last7.length >= 3 ? avg(last7) : null, p7 = prev7.length >= 3 ? avg(prev7) : null;
  const goals = await getGoals();
  const next = goals.find((g) => g.weight > latest.weight && g.date && g.date >= d.t) || null;
  const need = next ? requiredPace(a7 ?? latest.weight, next, d.t) : null;
  const out = [B(`最新 ${latest.weight.toFixed(1)}kg（${jpDate(latest.date)}）${a7 != null ? `\n直近7日平均 ${a7.toFixed(2)}kg（${last7.length}回）` : ''}${p7 != null ? `\nその前の7日平均 ${p7.toFixed(2)}kg` : ''}`)];
  if (next && need != null) out.push(B(`次の目標 ${next.weight}kg（${jpDate(next.date)}）まで、必要なペースは週${need.toFixed(2)}kg。`));
  if (a7 != null && p7 != null && need != null) {
    const wk = a7 - p7;
    const pct = need > 0 ? (wk / need) * 100 : null;
    const ts = d.ctx.ts;
    if (pct == null) out.push(B(`週の変化は${wk >= 0 ? '+' : ''}${wk.toFixed(2)}kg。`));
    else if (pct < ts.paceMinPct) out.push(B(`週の変化は${wk >= 0 ? '+' : ''}${wk.toFixed(2)}kg。必要ペースの${r0(pct)}%で遅れている。食べる量が足りていない。毎日の米を目標の上限まで増やせ。`));
    else if (pct > ts.paceMaxPct) out.push(B(`週の変化は+${wk.toFixed(2)}kg。必要ペースの${r0(pct)}%で速すぎる。ウエストも測って、脂肪ばかり増えていないか確認しろ。`));
    else out.push(B(`週の変化は+${wk.toFixed(2)}kg。必要ペースの${r0(pct)}%。順調だ。このまま続けろ。`));
  } else out.push(B('ペースの判定には、直近7日とその前の7日にそれぞれ3回以上の記録が要る。毎朝測れ。今は判定できない。'));
  return out;
}

function ansSleep(d) {
  const r = d.rec;
  if (!r || r.sleepMin == null) return [B('今日の睡眠が記録されていない。何時に寝て何時に起きたか、記録しろ。', { href: '#recovery', label: '睡眠を記録する' })];
  const h = r.sleepMin / 60, ts = d.ctx.ts;
  const out = [B(`昨夜の睡眠は${Math.floor(h)}時間${r0(r.sleepMin % 60)}分${r.napMin ? `（仮眠${r.napMin}分は別）` : ''}。`)];
  if (r.sleepMin <= 330) out.push(B(`5時間30分以下だ。${d.sched.pd && isTrainingDay(d.sched.pd) ? '今朝の筋トレは原則休養（翌日に詰め込まない）。' : ''}事業作業も減らしていい。今夜は早く寝て取り戻せ。`));
  else if (h < ts.sleepSafetyH) out.push(B('5時間未満だ。今日は自己ベストや重量アップに挑むな。今夜は早く寝ろ。'));
  else if (h < ts.sleepMinH) out.push(B(`最低ラインの${ts.sleepMinH}時間に届いていない。睡眠が足りないと筋肉は育たない。今夜は30分早く寝ろ。`));
  else if (h < ts.sleepTargetH) out.push(B(`最低ラインは超えた。目標は${ts.sleepTargetH}時間。あと少し。`));
  else out.push(B('十分だ。この睡眠を続けろ。'));
  return out;
}

function ansWeek(d) {
  const wk = weekReport(d.plan, d.ctx.sessions, d.ctx.exMap, weekStart(d.tt), d.tt);
  const ws2 = weekSummary(d.life, d.plan, d.tt, d.tt);
  const target = ws2.mode, min = 4;
  const remaining = ws2.days.filter((x) => x.date >= d.tt && x.train && !x.actual.trained).length;
  wk.remaining = remaining;
  const out = [B(`今週は${wk.count}回（目標 週${target}回）。残りの予定日は${remaining}日。`)];
  if (wk.startsMid) out.push(B('今週は計画の開始週だ。回数の判定は来週から。'));
  else if (wk.count >= target) out.push(B('今週の目標回数は達成。残りは回復と食事だ。'));
  else if (wk.count + wk.remaining >= target) out.push(B(`残りの予定日を全部やれば週${target}回に届く。ただし睡眠不足の朝は休養。詰め込まない。`));
  else if (wk.count + wk.remaining >= min) out.push(B(`週${target}回にはもう届かない。週4回は守れ。`));
  else out.push(B(`今週は最低${min}回にも届かない。休んだ分を詰め込まず、来週立て直せ。`));
  return out;
}

function ansHelp() {
  return [B('記録から答える相談：「今の自分に必要なことは？」「肩を大きくするには？」「70kgまでの計画は？」「60分以内に終わらせるには？」「ベンチの重量を上げてもいい？」「今週の成長は？」「来週の調整」「面談で寝るのが遅くなったら？」「コンビニで買うなら？」「今週の事業作業は？」'),
    B('聞けることはこれだ。\n・まだやるべき？（今日の残り・食事の残り）\n・おすすめは？（今やること）\n・今日の食事は足りてる？\n・次は何キロ？\n・休んでいい？\n・筋肉痛があるけどやるべき？\n・体重のペースは順調？\n・今週の回数は足りてる？\n・睡眠は足りてる？'),
    B(`一般的な質問のQ&Aは${FAQ.length}件：${CATEGORIES.filter((c) => FAQ.some((f) => f.c === c)).map((c) => `${c}（${FAQ.filter((f) => f.c === c).length}）`).join('・')}。言い回しが違っても、近い質問を探して出す。`),
    { text: '', suggest: ['全セット限界まで行ってもいい？', 'プロテインを飲むベストなタイミングは？', '食べても体重が増えない', '15:30〜16:30の休憩で何を食べる？', '温泉に入ると筋肉の回復は早くなる？', '筋力が伸びなくなった'] },
    B('報告もできる：「ベンチ20kg 10回 3セットやった」「ご飯2合食べた」「プロテイン飲んだ（25gなど量も書ける）」「体重54.2」「1時に寝て8時に起きた」「6時間寝た」「仮眠30分」「疲れてる」「体調悪い」「胸がひどい筋肉痛」「肘が痛い」。確認してから記録に登録し、判断に反映する。'),
    B('答えは全部、記録とルールから出している。記録がなければ答えられない。')];
}

const UNKNOWN = [
  B('その質問にはまだ答えを持っていない。記録にもルールにもないことを、適当に答えることはしない。'),
  B('「質問一覧」で聞けることを確認しろ。答えてほしい質問があれば、アプリの改善として答えを追加できる。'),
];

// ---------- 励まし（記録された実績からだけ作る。やっていないことは褒めない） ----------
function seedPick(list, seed) { let x = 0; for (const ch of seed) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return list[x % list.length]; }
export function cheer(d, kind = '', { resting = false } = {}) {
  const seed = d.t + kind + new Date().getHours();
  const prs = d.todaySessions.flatMap((s) => s.prs || []);
  const allDone = d.trainingDay && d.items.length && d.items.every((i) => i.left === 0);
  const start = d.ctx.profile?.startWeight, lw = d.latestW?.weight;
  const gain = start != null && lw != null ? lw - start : null;
  const lines = [];
  if (prs.length) lines.push(`今日は自己ベストを更新した（${prs[0]}）。結果で証明した。誇っていい。`);
  if (allDone) lines.push(seedPick(['今日のメニューをやり切った。この1日が積み上がって身体が変わる。よくやった。', '完遂だ。やると決めたことをやった。それが一番強い。', 'メニュー完了。昨日の自分より確実に前にいる。'], seed));
  else if (d.started && d.trainingDay && !resting) lines.push(seedPick(['もう始めている。ここで止めるな。最後のセットが一番効く。', 'ここまでは合格だ。残りをやり切れば今日は勝ちだ。', '始めた時点で半分勝っている。あと少し、押し切れ。'], seed));
  if (gain != null && gain >= 0.5) lines.push(`開始から${gain >= 0 ? '+' : ''}${gain.toFixed(1)}kg。数字は確実に動いている。続けている証拠だ。`);
  if (!lines.length) lines.push(seedPick(['70kgは遠くない。今日の1食、1セットが全部そこにつながっている。', 'できる。そのために記録している。やることをやれば身体は必ず応える。', '言い訳より行動。それができる人間だから、ここで聞いている。', '圧がなければ、ダイヤは生まれない。圧に耐えた分だけ身体は変わる。'], seed));
  return B(`💎 ${lines.slice(0, 2).join('\n')}`);
}

// 「〜やった」（数字なしの実施報告）
const EX_WORDS = /(ベンチ|プレス|ラットプル|ロー|カール|レイズ|フライ|プレスダウン|スクワット|デッド|懸垂|腕立て|胸|背中|肩|腕|二頭|三頭|筋トレ|トレーニング|ジム)/;
const DID = /(やった|やってきた|やりました|終わった|おわった|終えた|行ってきた|いってきた|完了|済んだ|すんだ|できた)/;
// 今日の記録（保存済み＋記録途中）を種目名ごとにまとめる
function todayByName(d) {
  const by = new Map();
  const add = (e) => { const ex = d.ctx.exMap[e.exerciseId]; if (!ex) return; const sets = (e.sets || []).filter((x) => Number(x.reps) > 0); if (!sets.length) return;
    const g = by.get(ex.name) || { ex, sets: [] }; g.sets.push(...sets.map((x) => ({ weight: Number(x.weight) || 0, reps: Number(x.reps), ...(x.rpe != null ? { rpe: x.rpe } : {}) }))); by.set(ex.name, g); };
  d.todaySessions.filter((s) => !d.draft?.id || s.id !== d.draft.id).forEach((s) => s.entries.forEach(add));
  (d.draft?.entries || []).forEach(add);
  return by;
}
const setsText = (sets) => sets.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ');
// 1種目の今日の記録を、前回と比べて評価する（記録された数字だけで）
function judgeExercise(d, g) {
  const prev = lastRecord(d.ctx.sessions, g.ex.id, { beforeDate: addDays(d.tt, -1) });
  const topW = Math.max(...g.sets.map((x) => x.weight));
  const reps = g.sets.reduce((a, x) => a + x.reps, 0);
  const item = d.items.find((i) => i.name === g.ex.name);
  const exR = withPlanItem(g.ex, item);
  const sug = suggestNext({ date: d.tt, sets: g.sets }, exR, { failureOk: d.plan.intensity !== 'rir' });
  let verdict;
  if (!prev) verdict = '初回の記録だ。これが基準になる。次からはこの数字を超えにいく。';
  else {
    const pSets = prev.sets.filter((x) => Number(x.reps) > 0);
    const pW = Math.max(...pSets.map((x) => Number(x.weight) || 0));
    const pReps = pSets.reduce((a, x) => a + Number(x.reps), 0);
    const pTopReps = pSets.filter((x) => (Number(x.weight) || 0) === pW).reduce((a, x) => a + Number(x.reps), 0);
    const tTopReps = g.sets.filter((x) => x.weight === topW).reduce((a, x) => a + x.reps, 0);
    const pTxt = `前回（${jpDate(prev.date)}）${setsText(pSets.map((x) => ({ weight: Number(x.weight) || 0, reps: Number(x.reps) })))}`;
    if (topW > pW) verdict = `${pTxt}\n重量が${pW}kg→${topW}kgに上がった。伸びている。`;
    else if (topW === pW && tTopReps > pTopReps) verdict = `${pTxt}\n同じ${topW}kgで回数が${pTopReps}回→${tTopReps}回に増えた。これも立派な成長だ。`;
    else if (topW === pW && reps >= pReps) verdict = `${pTxt}\n前回と同じ水準。維持はできている。次は1回でも多く。`;
    else verdict = `${pTxt}\n前回より下がっている。食事・睡眠・疲労を確認しろ。1回の後退で焦る必要はない、次で取り返す。`;
  }
  const left = item ? Math.max(0, item.sets - g.sets.length) : 0;
  return B(`${g.ex.name}：今日 ${setsText(g.sets)}（${g.sets.length}セット${item ? `／予定${item.sets}セット` : ''}）\n${verdict}${left ? `\nまだ${left}セット残っている。` : ''}${sug ? `\n次回の目安：${sug.text}` : ''}`);
}

function ansDid(d, text) {
  const out = [B('やったな。それでいい。')];
  const by = todayByName(d);
  const ex = findExercise(text, Object.values(d.ctx.exMap), d.items.map((i) => i.name));
  if (ex) {
    const g = by.get(ex.name);
    if (g) out.push(judgeExercise(d, g));
    else out.push(B(`ただ、${ex.name}の数字が今日の記録にない。何kgで何回、何セットやった？「${ex.name} 20kg 10回 3セット」のように書けば、ここで登録する。`, { href: '#training', label: '今日の記録を開く' }));
  } else if (by.size) {
    for (const g of by.values()) out.push(judgeExercise(d, g));
  }
  const ts = trainingStatus(d);
  if (ts.state === 'partial') out.push(B(`記録上の残り：\n${leftList(ts.left)}`));
  else if (ts.state === 'todo' && d.trainingDay) out.push(B('記録上はまだ今日のトレーニングが0セットだ。やった内容を書くか、記録画面で入力しろ。', { href: '#training', label: '今日の記録を開く' }));
  else if (ts.state === 'done') out.push(...ts.out);
  out.push(cheer(d, 'did'));
  return out;
}



// ---------- 記録に基づく相談（Q&A集より優先） ----------
const PARTS_RE = Object.entries(adv.PART_WORDS);
const partOf = (text) => { for (const [k, re] of PARTS_RE) if (re.test(text) && !(k === '背中' && /ロー(?!マシン|イング)/.test(text) && !/背中/.test(text))) return k; return null; };
const DOMAIN = /(食|タンパク|たんぱく|カロリー|ご飯|米|プロテイン|寝|睡眠|体重|重量|kg|キロ|筋肉痛|痛|事業|面談)/;
async function route(text) {
  const n = text.replace(/\s/g, '');
  if (/(じゃなく|ではなく|でなく|の代わりに|に変え|に替え|に変更|に交換|に入れ替え)/.test(n) && /(にしよ|にしたい|にして|に変え|に替え|に変更|に交換|に入れ替え|代わりに)/.test(n) && !/(痛|つる)/.test(n)) return [B('【結論】メニューの種目はこのチャットでは書き換えられない。「メニューを編集」で自分で変えるか、開発側に頼んで変えてもらう。'), B('【変え方】週間メニュー →「メニューを編集」→ その曜日の種目を選び直して保存。前の種目の記録は消えない。同じ部位・同じくらいの回数範囲の種目に替えれば、計画のセット数はそのままでいい。', { href: '#training?view=plan&edit_plan=1', label: 'メニューを編集' })];
  if (/(面談|打ち合わせ|打合せ|遅く).*(寝|就寝)|1:30|1時半|一時半/.test(n)) return adv.ansLateNight(await loadChatData());
  // 短時間でやりたい（「短時間で」「30分しかない」「さくっと」など）→ 今日のメニューの短縮版
  if (/(短時間|時短|短め|短く|手短|さくっと|サクッと|ささっと|サッと|急いで|時間がない|時間ない|時間が足りない|時間があまり|時間が取れない|時間とれない|時間取れない|\d+分(しか|だけ|で|以内|くらい|ぐらい|程度)|[０-９]+分(しか|だけ|で|以内))/.test(n) && !/(長い|かかりすぎ|オーバー|超え)/.test(n)) return adv.ansShort(await loadChatData(), adv.minutesFromText(n));
  if (/(40分|４０分|45分|４５分|60分|６０分|時間内|時間が足りない|時間オーバー)/.test(n)) return adv.ansTime(await loadChatData());
  if (/事業/.test(n)) return adv.ansBiz(await loadChatData());
  if (/(60|70|６０|７０)(kg|キロ)|目標まで|あと何(kg|キロ)|増量計画|月ごとの目標|達成までの計画|計画を見直|計画は/.test(n)) { const d = await loadChatData(); return adv.ansGoal(d, await adv.diagnose(d)); }
  if (/(上げて(も)?いい|上げるべき|上げていい|重量アップ|増やしていい)/.test(n)) { const d = await loadChatData(); const ex = findExercise(text, Object.values(d.ctx.exMap), d.items.map((i) => i.name)); if (ex) return ansLift(d, ex); }
  const part = partOf(n);
  if (part && /(大きく|太く|厚く|広く|でかく|成長|伸ばし|足りて|弱い|左右差|おすすめの種目|鍛え方)/.test(n) && !/今日/.test(n)) { const d = await loadChatData(); return adv.ansPart(d, part, await adv.diagnose(d)); }
  if (part && /(今日|鍛えたい|やりたい|の日|トレしたい|したい)/.test(n) && !/(痛|筋肉痛)/.test(n)) return adv.ansTrainPart(await loadChatData(), part);
  if (/(脚|スクワット|レッグ|下半身|足トレ)/.test(n) && !/(痛|つる)/.test(n)) { const lp = (await getPlan()).days[6]; const menu = isTrainingDay(lp || {}) ? lp.items.map((i) => `${i.name}${i.sets}`).join('・') + 'セット' : '未設定'; return [B('【結論】脚は週1回、土曜の下半身の日 でやる（本人の最終指示書）。'), B(`【メニュー】${menu}。`, { href: '#training?view=plan', label: '週間メニュー' }), B('【理由】上半身を優先しつつ、全身のバランスを保つため。脚を増やすかは本人が決める。4〜6週ごとの評価で見直す。')]; }
  if (/(前回と比較|前回より|前回と比べ|成長を教えて|成長して|伸びてる|伸びている|どの部位が|回数が減|重量が下が|落ちた)/.test(n)) return adv.ansGrowth(await loadChatData(), { worried: /(減|下が|落ち|問題)/.test(n) });
  if (/(タンパク|たんぱく|カロリー|食事|ご飯).*(足り|十分|大丈夫|どう)/.test(n) && !/(必要|何g|どのくらい|いつ)/.test(n)) { const d = await loadChatData(); const g = await adv.diagnose(d); const f = g.findings.filter((x) => x.area === '食事'); return [...nutritionStatus(d), ...(f.length ? [B(`【直近7日】\n${f.map((x) => `・${x.title}：${x.fact}\n　→ ${x.action}`).join('\n')}`)] : g.nt.complete.length ? [B(`【直近7日】記録完了${g.nt.complete.length}日の平均 ${Math.round(g.nt.kcal || 0)}kcal・P${Math.round(g.nt.p || 0)}g。目標に届いている。`)] : [])]; }
  if (/(来週|調整して|メニューを見直|メニューで改善)/.test(n)) return adv.ansNextWeek(await loadChatData());
  if (/(コンビニ|安く|節約|外食|食材|何を食べ|何食べ|なに食べ|間食|前後の食事|トレーニング前|トレーニング後)/.test(n)) return adv.ansFoodIdeas(await loadChatData(), n);
  if (/(体重が増えない|増えていない|増えてない|停滞)/.test(n) && !/(重量|ベンチ|回数)/.test(n)) return adv.ansOverall(await loadChatData(), { focus: ['体重', '食事', '睡眠'], lead: (g) => (g.wt.wk == null ? '体重の記録が足りず、増えているかどうか判定できない。まず毎朝測る（7日に3回以上）。' : g.wt.wk < 0.1 ? `記録上も増えていない（7日平均 ${g.wt.wk >= 0 ? '+' : ''}${g.wt.wk.toFixed(2)}kg/週）。食べる量を増やす。` : `記録上は増えている（7日平均 +${g.wt.wk.toFixed(2)}kg/週）。1日ごとの増減は気にしなくていい。`) });
  if (/(足りないもの|何が足り|何が必要|必要なこと|どうしたらいい|どうすればいい|大丈夫|全部見直|見直して|何から|改善する|改善点|課題|効率よく|もっと大きく|今の自分|わからない|分からない|何をすればいい)/.test(n) && !(DOMAIN.test(n) && !/(今の自分|全部|課題|身体に足りない)/.test(n))) {
    const d = await loadChatData(); return [...await adv.ansOverall(d), cheer(d, 'overall', { resting: !d.sched.train })];
  }
  if (/何を意識/.test(n)) return ansFocus(await loadChatData());
  return null;
}
// 種目の重量を上げていいか（記録を確認してから答える）
function ansLift(d, ex) {
  const pr = adv.exerciseProgress(d.ctx, ex.id, d.tt);
  const item = adv.PART_WORDS && d.items.find((i) => i.exerciseId === ex.id) || Object.values(d.plan.days).flatMap((x) => x.items || []).find((i) => i.exerciseId === ex.id);
  if (!pr.n) return [B(`【結論】${ex.name}の記録がまだないので判断できない。前回の重量・回数・セット数を教えてくれ（例：「${ex.name} 20kg 10回 3セットやった」）。`), B(ex.name.includes('ベンチ') ? 'ベンチプレスは20kg（バーのみ）でフォームを固めるところから。セーフティは必ず設定する。' : 'フォームを保って目標回数の範囲に収まる重量から始める。')];
  const lo = item?.repLo || ex.repLo || 8, hi = item?.repHi || ex.repHi || 12;
  const top = pr.last.sets.filter((x) => (Number(x.weight) || 0) === pr.last.top);
  const allHi = top.length >= (item?.sets || 1) && top.every((x) => Number(x.reps) >= hi);
  const sug = suggestNext({ date: pr.last.date, sets: pr.last.sets }, withPlanItem({ ...ex, repLo: lo, repHi: hi }, item), { failureOk: d.plan.intensity !== 'rir' });
  return [
    B(`【結論】${sug?.up ? `上げていい。${sug.text}` : `まだ上げない。${sug ? sug.text : `${pr.last.top}kgのまま回数を伸ばす。`}`}`),
    B(`【記録】前回（${jpDate(pr.last.date)}）${pr.last.sets.map((x) => `${Number(x.weight) || 0}kg×${x.reps}`).join(' / ')}\n目標 ${item?.sets || '—'}セット×${lo}〜${hi}回。${allHi ? '全セットで上限に届いている。' : `上限${hi}回に届いていないセットがある。`}`),
    B(`【ルール】全セットで上限回数に届いたら、余力（あと1〜2回）を守れていれば、器具の最小刻みで上げる。上げた後は下限の回数から再スタート。上げた後もフォームを崩さない。フォームが崩れた回は数えない。${ex.name.includes('ベンチ') ? '\nベンチはセーフティを必ず設定。' : ''}`),
  ];
}
// 今日、何を意識するか
function ansFocus(d) {
  if (!d.sched.train) return [B(`【結論】今日の筋トレは${d.sched.trainWhy || '休養'}。意識するのは食事と睡眠。`), ...nutritionStatus(d, { brief: true })];
  const p = d.adv.plan;
  const tips = { 胸: '肩甲骨を寄せて下げ、胸で受ける。', 肩: '反動を使わない。肩をすくめない。', 背中: '腕ではなく肘で引く。胸を張る。', 二頭筋: '肘を固定。下ろす時もゆっくり。', 三頭筋: '肘を脇に固定して伸ばし切る。' };
  const parts = [...new Set((p.items || []).map((i) => d.ctx.exMap[i.exerciseId]?.part || i.part))];
  return [B(`【結論】今日の「${p.title}」で意識すること\n${parts.map((x) => `・${x}：${tips[x] || 'フォームを崩さない。'}`).join('\n')}\n・あと1〜2回できる所で止める。フォームが崩れたらそのセットは終了\n・休憩はプレス・ロー系2〜3分、単関節60〜120秒`), B('【前回の記録から】' + d.items.slice(0, 3).map((i) => `\n・${i.name}：${i.sug ? i.sug.text : '前回の記録なし'}`).join(''))];
}

// fallback：質問の意図が読めない「報告だけ」の発言で、登録した記録の種類（weight/meal/recovery/training）に応じて答える
const FALLBACK = { weight: 'pace', meal: 'food', recovery: 'more', training: 'more' };
export const looksLikeQuestion = (text) => /([?？]|べき|いい|どう|何|なに|どれ|いつ|教えて|ますか|かな)/.test(text);
export async function answer(text, { fallback = null } = {}) {
  // 報告だけの発言（質問の言い方がない）は、登録した記録の種類に合わせて答える
  if (fallback && FALLBACK[fallback] && !looksLikeQuestion(text)) return answerIntent(FALLBACK[fallback]);
  if (!looksLikeQuestion(text) && DID.test(text)) return ansDid(await loadChatData(), text);
  const routed = await route(text);
  if (routed) return routed;
  let det = detect(text);
  if (det.type === 'faq') return det.f.a.map((x) => B(x));
  if (det.type === 'none' && fallback && FALLBACK[fallback]) det = { type: 'intent', id: FALLBACK[fallback] };
  if (det.type === 'none') {
    const sug = similarFaq(norm(text), norm);
    return sug.length ? [B('その質問にそのまま答える答えは、まだ持っていない。近いのはこれか？ 押せば答える。'), { text: '', suggest: sug }] : UNKNOWN;
  }
  return answerIntent(det.id);
}
async function answerIntent(id) {
  if (id === 'help') return ansHelp();
  const d = await loadChatData();
  const withCheer = (arr) => [...arr, cheer(d, id)];
  switch (id) {
    case 'more': return withCheer(ansMore(d));
    case 'recommend': return withCheer(ansRecommend(d));
    case 'menu': return ansMenu(d);
    case 'weight': return withCheer(ansWeight(d));
    case 'rest': return [...ansRest(d), cheer(d, id, { resting: d.adv.level === 'rest' || !d.sched.train })];
    case 'sore': return ansSore(d);
    case 'food': return withCheer(nutritionStatus(d));
    case 'pace': return withCheer(await ansPace(d));
    case 'sleep': return ansSleep(d);
    case 'week': return withCheer(ansWeek(d));
    default: return UNKNOWN;
  }
}

// 先回りの提案（1日1回、コーチ画面を開いた時）。記録から問題が見つかった時だけ出す
export async function proactive() {
  const d = await loadChatData();
  const g = await adv.diagnose(d);
  const probs = g.findings.filter((x) => x.level === 'high' || x.level === 'mid').slice(0, 3);
  if (!probs.length) return [];
  const ask = g.findings.find((x) => (x.level === 'high' || x.level === 'mid' || x.level === 'nodata') && x.ask);
  return [B(`【今日の先回り提案】記録を確認した。直したいことがある。\n${probs.map((x, i) => `${i + 1}. ${x.title}（${x.fact}）\n　→ ${x.action}`).join('\n')}`), ...(ask ? [B(`ひとつ確認したい：${ask.ask}`)] : []), { text: '', suggest: ['今の自分に必要なことは？', '今週の課題は？'] }];
}

// 最初のあいさつ（履歴が空のとき）
export const GREETING = [
  B('専属トレーナーだ。ここでは何でも聞いていい。ただし甘い答えは期待するな。'),
  B('答えはすべて記録から出す。記録していないことは判断できない。下のボタンか、文章で聞け。'),
  B('やったこと・食べたこと・体調も、ここに書けば記録にできる（例：「ベンチ20kg 10回 3セットやった」「ご飯2合食べた」「プロテイン飲んだ」「6時間寝た」「胸が筋肉痛」）。登録する前に必ず確認する。'),
];
