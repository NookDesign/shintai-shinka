// 専属コーチへの相談（チャット）— 回答エンジン
// ・AIではなくルールベース。本人の記録（今日のメニュー・実施状況・筋肉痛マップ・睡眠・食事・体重）と、Q&A集だけから答える。
// ・データにもQ&A集にもないことは「答えられない」と返す（それらしい答えを作らない）。
// ・数値の推定（ご飯1合・プロテイン1杯など）は「推定」と明記する。
// ・answer() が返すのは吹き出しの配列 [{ text, link?: { href, label } }]。会話の履歴は setting coachChat に保存。
import * as db from './db.js';
import { lastRecord, suggestNext, getGoals, requiredPace } from './data.js';
import { today, addDays, weekStart, jpDate, avg } from './util.js';
import { loadTrainerContext } from './trainerUI.js';
import { evaluateDay, dayNutrition } from './trainer.js';
import { getPlan, todayAdvice, isTrainingDay, itemName, weekReport, DOW_JP, REST_TEXT, dowOf } from './plan.js';
import { getTodayMenu } from './todayMenu.js';
import { findExercise } from './chatRecords.js';

export const CHAT_KEY = 'coachChat';
export const CHAT_MAX = 300;

// 推定値（日本食品標準成分表2020年版（八訂）の「こめ［水稲めし］精白米」100gあたり156kcal・たんぱく質2.5g、1合炊くと約330gとして）
const RICE_GO = { kcal: 515, p: 8 };
// プロテイン1杯（製品で異なる。一般的な1食分の目安として）
const SHAKE = { kcal: 110, p: 20 };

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
  const t = today();
  const rec = ctx.recoveryBy[t] || null;
  const latestW = ctx.weights[ctx.weights.length - 1] || null;
  const draftRaw = await db.getSetting('trainingDraft', null);
  const draft = draftRaw?.state?.date === t ? draftRaw.state : null;
  const todaySessions = (ctx.sessionsBy[t] || []).filter((s) => (s.entries || []).length);
  // 今日のメニュー：ホームで選んだもの → 記録途中・保存済みの記録のメニュー → 曜日の予定
  const menuDow = (await getTodayMenu(plan, t)) ?? draft?.planDow ?? todaySessions.find((s) => s.planDow != null)?.planDow ?? null;
  const adv = todayAdvice(plan, t, { rec, sessions: ctx.sessions, exMap: ctx.exMap, latestWeight: latestW?.weight ?? null, menuDow });
  // 種目ごとの今日の実施セット数（保存済み＋記録途中）
  const doneSets = {}, doneFlag = {};
  // 種目IDに加えて種目名でも数える（同じ名前の種目が別IDで登録されていても漏らさない）
  const doneNames = {};
  const addE = (e) => {
    const n = (e.sets || []).filter((s) => Number(s.reps) > 0).length;
    doneSets[e.exerciseId] = (doneSets[e.exerciseId] || 0) + n;
    const nm = ctx.exMap[e.exerciseId]?.name; if (nm) doneNames[nm] = (doneNames[nm] || 0) + n;
  };
  todaySessions.forEach((s) => s.entries.forEach(addE));
  (draft?.entries || []).forEach((e) => { addE(e); if (e.done) doneFlag[e.exerciseId] = true; });
  const items = (adv.plan.items || []).map((i) => {
    const names = [itemName(i, ctx.exMap), ...(i.aliases || [])];
    const done = Math.max(doneSets[i.exerciseId] || 0, ...names.map((n) => doneNames[n] || 0));
    const complete = !!doneFlag[i.exerciseId] || done >= i.sets;
    const ex = ctx.exMap[i.exerciseId];
    const sug = suggestNext(lastRecord(ctx.sessions, i.exerciseId, { beforeDate: addDays(t, -1) }), ex ? { ...ex, repLo: i.repLo, repHi: i.repHi } : null, { failureOk: plan.intensity !== 'rir' });
    return { ...i, name: itemName(i, ctx.exMap), done, left: complete ? 0 : Math.max(0, i.sets - done), complete, sug };
  });
  const day = evaluateDay(ctx, t, { final: false });
  const nut = dayNutrition(ctx.mealsBy[t] || []);
  const doneList = Object.entries(doneNames).filter(([, n]) => n > 0).map(([n, k]) => `${n} ${k}セット`);
  return { ctx, plan, t, now, menuDow, doneList, hour: now.getHours(), rec, adv, draft, todaySessions, items, day, nut, latestW,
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
  { id: 'rest', kw: K('休んで', '休み', '休む', 'サボ', 'さぼ', 'だるい', 'しんどい', '行きたくない', 'めんどう', '面倒', 'オフ') },
  { id: 'sore', kw: K('筋肉痛があ', '筋肉痛ある', '筋肉痛だけど', '筋肉痛', '張って', 'はって', '痛い', '痛み', 'いたい') },
  { id: 'food', kw: K('食事', '食べ', 'ご飯', 'ごはん', '米', 'カロリー', 'kcal', 'タンパク', 'たんぱく', 'プロテイン', '栄養', 'pfc', '何合') },
  { id: 'pace', kw: K('体重', 'ペース', '増えて', '増えない', '順調', '何kgまで', '目標まで', '間に合う') },
  { id: 'sleep', kw: K('睡眠', '寝', '眠', '仮眠') },
  { id: 'week', kw: K('今週', '週何回', '週の回数', '頻度') },
];

// Q&A集（データを使わない一般的な質問）。根拠のあるものは出典を書く。
export const FAQ = [
  { kw: K('限界', 'rpe', 'オールアウト', '追い込'), a: [
    '方針は「全セット限界まで」。ただし限界＝フォームを保ったまま、もう1回も上がらない所だ。フォームが崩れた回は数えない。',
    'RPEは「あと何回できたか」の目安。RPE10＝もう1回も無理、RPE9＝あと1回、RPE8＝あと2回。記録するなら最後のセットだけでいい。'] },
  { kw: K('休憩', 'インターバル', 'セット間'), a: [
    `セット間の休憩は、ラットプル・プレス系など大きい種目は${REST_TEXT.big.replace('休憩 ', '')}、カール・レイズなど小さい種目は${REST_TEXT.small.replace('休憩 ', '')}。`,
    '休憩を削って時間を短くするより、次のセットで回数を出す方が筋肥大には効く（Schoenfeld 2016：長めの休憩の方が筋肥大が大きかった）。スマホは休憩の計測にだけ使え。'] },
  { kw: K('タイミング', 'いつ飲', 'いつのむ', 'いつ食', 'いつたべ', '寝る前', '筋トレ後', '直後', 'ゴールデン'), a: [
    'まず1日の総量。タンパク質は体重1kgあたり2.0g、それを3〜4回に分けて1回20〜40gずつ（Schoenfeld & Aragon 2018）。',
    'トレーニング直後の「30分以内」にこだわる必要はない。前後数時間のどこかで1回入っていればいい。寝る前のプロテインも有効（Snijders 2015）。'] },
  { kw: K('脂肪', '腹が出', 'お腹', 'ぽっこり', '太る', 'デブ', 'クリーン', 'ダーティ'), a: [
    '増量で多少の脂肪はつく。それを恐れて食べないのが一番の失敗だ。',
    '見るべきはウエスト。体重の増え方に対してウエストだけ急に増えるなら、脂質と間食を見直す。身体管理でウエストを週1回測れ。'] },
  { kw: K('脚', '足トレ', 'スクワット', 'レッグ'), a: [
    '70kgまでは脚トレなし。本人が決めた計画だ。上半身の見た目を優先し、カロリーを増量に回す。',
    'やりたくなったら言え。70kg到達後に脚・ランニングを相談する。勝手に足すと回復と食事が追いつかなくなる。'] },
  { kw: K('有酸素', 'ランニング', '走', 'ジョギング', 'ウォーキング', 'カーディオ', 'hyrox'), a: [
    '今は増量期。有酸素はカロリーを削るので計画に入れていない。仕事で1日14時間立っている時点で活動量は十分ある。',
    '散歩程度の軽い運動は回復に悪くない。ただし走った分は食べる量を増やせ。'] },
  { kw: K('食欲', '食べられない', '入らない', 'お腹いっぱい', '胃', '少食'), a: [
    '食べられないなら回数を増やせ。1回の量を増やすより、間食とプロテインで回数を稼ぐ方が入る。',
    '飲むカロリーを使え。プロテインを牛乳で割る、おにぎりを持ち歩く。噛まなくていい物は胃に入りやすい。野菜でお腹を膨らませるのは増量期には後回しでいい。'] },
  { kw: K('クレアチン', 'サプリ', 'bcaa', 'eaa'), a: [
    'サプリは食事とトレーニングの後だ。最優先は米とプロテイン。',
    '効果の根拠が強いのはクレアチン（1日3〜5g、ISSN 2017）。BCAAはタンパク質が足りていれば上乗せの効果は小さい。持病や腎臓に不安があるなら医師に確認してからにしろ。'] },
  { kw: K('筋肉痛がない', '筋肉痛ない', '筋肉痛にならない', '効いてない', '効いているか'), a: [
    '筋肉痛は成長の証拠ではない。慣れればなくなる。筋肉痛がないから効いていない、ということはない。',
    '成長を判断するのは重量と回数の記録だけだ。前回より1回でも多くやれていれば前進している。'] },
  { kw: K('停滞', '伸びない', '上がらない', '頭打ち'), a: [
    '同じ種目で3回続けて前回以下なら停滞だ。まず疑うのは食事と睡眠。ここが足りていなければ何を変えても伸びない。',
    '食事と睡眠が足りているなら、重量を5〜10%下げて回数を取り直し、そこから積み直す。フォームを変えるのも手だ。'] },
  { kw: K('フォーム', 'セーフティ', 'ベンチの安全', 'ベンチが怖', '潰れ', '補助'), a: [
    'ベンチプレスはセーフティバーを必ずセットしろ。限界まで追い込む方針だから、潰れても安全な状態を作るのが先だ。',
    '20kg（バーのみ）は最大重量ではなくフォーム確認の重量。肩甲骨を寄せて下げ、胸に下ろす位置を毎回同じにする。'] },
  { kw: K('昨日休', '詰め込', 'まとめて', 'サボった', 'やらなかった', '取り返'), a: [
    '休んだ分を翌日に詰め込むな。2日分を1日でやっても質が落ちるだけだ。',
    '今日は今日のメニューをやる。週の回数が足りなくなったら、最低ライン（週4回）を守ることを優先しろ。'] },
  { kw: K('酒', 'アルコール', '飲み会', 'ビール'), a: [
    'アルコールは筋肉の合成を下げる（Parr 2014：運動後の大量飲酒で筋タンパク合成が低下）。増量期には損だ。',
    '飲むなら量を決めて、その日のタンパク質は先に確保しろ。翌日の睡眠と体重も記録して影響を見ろ。'] },
  { kw: K('測るタイミング', '測る時間', 'いつ測', '計量', '体重計'), a: [
    '体重は毎朝、起きてトイレの後、食べる前に測る。条件を揃えないと比較にならない。',
    '1日の上下は水分で1kg近く動く。判断は7日平均でする。'] },
  { kw: K('ウォームアップ', 'アップ', '準備運動'), a: [
    'ウォームアップは、その日の最初の種目で軽い重量を2セット（本番の50%で10回、70%で5回程度）。これはカウントしない。',
    '筋肉痛がある日は特に丁寧にやれ。'] },
  { kw: K('関節', '肘', '手首', '腰', '肩が痛', 'ケガ', '怪我'), a: [
    '関節の痛みは筋肉痛とは別物だ。痛む動きはその場で中止。限界まで追い込む方針でも、痛みを我慢してやるのは禁止だ。',
    '回復・体調に「痛み」として部位を記録しろ。数日たっても引かない、腫れている、しびれる場合は整形外科を受診しろ。'] },
  { kw: K('モチベ', 'やる気', '気分が乗らない', '続かない'), a: [
    'やる気を待つな。やる気は始めた後に出てくる。ジムに着いて最初の1セットだけやれ。',
    '体調不良や痛みがないなら、それは休む理由にならない。NO PRESSURE, NO DIAMOND.'] },
];

function detect(text) {
  const n = norm(text);
  if (!n) return { type: 'none' };
  let best = null;
  INTENTS.forEach((it, idx) => { const s = it.kw.filter((k) => n.includes(k)).reduce((a, k) => a + k.length, 0); if (s > 0 && (!best || s > best.s)) best = { type: 'intent', id: it.id, s, idx }; });
  let faq = null;
  // Q&Aの言い回しは具体的なので少し優先（「プロテインはいつ飲む？」→ 食事の集計ではなくタイミングの回答）
  FAQ.forEach((f) => { const m = f.kw.filter((k) => n.includes(k)); const s = m.length ? m.reduce((a, k) => a + k.length, 0) + 3 : 0; if (s > 0 && (!faq || s > faq.s)) faq = { type: 'faq', f, s }; });
  // 一般的な質問の言い回し（「筋肉痛がない」など）が長く一致したらQ&Aを優先
  if (faq && (!best || faq.s >= best.s)) return faq;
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
    else out.push(B(`今日は休息日（${DOW_JP[dowOf(d.t)]}）。追加のトレーニングはしない。筋肉は休んでいる間に育つ。`));
    return { out, state: 'rest' };
  }
  const left = items.filter((i) => i.left > 0);
  const leftSets = left.reduce((a, i) => a + i.left, 0);
  const lighten = adv.level === 'lighten' ? adv.notes.filter((x) => !x.startsWith('今日の予定「')) : [];
  const recHref = `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.t)}`;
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
  if (ts.state === 'todo' || ts.state === 'partial') return [ts.out[0], B(`これをやれ：\n${leftList(ts.left)}`), B('全セット限界まで。ただしフォームが崩れたらそのセットは終了。ベンチはセーフティを必ず使え。')];
  const out = [B(ts.state === 'done' ? '今日のトレーニングは終わっている。おすすめは「食う・寝る・記録する」の3つだ。' : ts.state === 'stop' ? '体調を戻すことが最優先。食べられる物を食べて、早く寝ろ。' : '今日は休息日。おすすめは「食う・寝る・記録する」の3つだ。')];
  out.push(...nutritionStatus(d));
  if (ts.state === 'rest') out.push(B('時間があるなら、散歩や軽いストレッチ程度はいい。筋トレの追加はしない。'));
  const g = recordGaps(d); if (g) out.push(g);
  return out;
}

function ansMenu(d) {
  const { adv, items } = d;
  if (!d.trainingDay) return [B(`今日は休息日（${adv.plan.purpose || '回復を優先'}）。メニューはない。`)];
  const out = [B(`今日のメニューは「${adv.plan.title}」。\n${items.map((i) => `・${i.name} ${i.sets}セット×${i.repLo}〜${i.repHi}回${i.rest ? `（${REST_TEXT[i.rest]}）` : ''}${i.done ? `　済${Math.min(i.done, i.sets)}/${i.sets}` : ''}`).join('\n')}`, { href: `#training?new=1&plan=1&menu=${d.menuDow ?? dowOf(d.t)}`, label: '記録する' })];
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
  if (d.adv.plan.optional && !d.started) return [B('土曜は追加メニューだ。今週4回（月・火・木・日）をやり切っているなら休んでいい。足りていないならやれ。')];
  const out = [];
  if (!d.rec) out.push(B('ダメだ。今日の体調が記録されていないから、休む根拠がない。「だるい」「面倒」は休む理由にならない。', { href: '#recovery', label: '睡眠・体調を記録する' }));
  else out.push(B('ダメだ。記録を見る限り、休むほどの理由はない。'));
  if (d.adv.level === 'lighten') out.push(B(`ただし今日は軽減していい：\n${d.adv.notes.filter((x) => !x.startsWith('今日の予定「')).map((x) => '・' + x).join('\n')}`));
  else out.push(B('疲労が「強い」以上、睡眠5時間未満、痛みがあるなら記録しろ。その時はメニューを軽くする判断を出す。'));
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
  if (h < ts.sleepSafetyH) out.push(B('5時間未満だ。今日は自己ベストや重量アップに挑むな。今夜は早く寝ろ。'));
  else if (h < ts.sleepMinH) out.push(B(`最低ラインの${ts.sleepMinH}時間に届いていない。睡眠が足りないと筋肉は育たない。今夜は30分早く寝ろ。`));
  else if (h < ts.sleepTargetH) out.push(B(`最低ラインは超えた。目標は${ts.sleepTargetH}時間。あと少し。`));
  else out.push(B('十分だ。この睡眠を続けろ。'));
  return out;
}

function ansWeek(d) {
  const wk = weekReport(d.plan, d.ctx.sessions, d.ctx.exMap, weekStart(d.t), d.t);
  const target = d.plan.weeklyTarget || 5, min = d.plan.weeklyMin || 4;
  const out = [B(`今週は${wk.count}回（目標 週${target}回・最低${min}回）。残りの予定日は${wk.remaining}日。`)];
  if (wk.startsMid) out.push(B('今週は計画の開始週だ。回数の判定は来週から。'));
  else if (wk.count >= target) out.push(B('今週の目標回数は達成。残りは回復と食事だ。'));
  else if (wk.count + wk.remaining >= target) out.push(B(`残りの予定日を全部やれば週${target}回に届く。1日も落とすな。`));
  else if (wk.count + wk.remaining >= min) out.push(B(`週${target}回にはもう届かない。最低${min}回は必ず守れ。`));
  else out.push(B(`今週は最低${min}回にも届かない。休んだ分を詰め込まず、来週立て直せ。`));
  return out;
}

function ansHelp() {
  return [B('聞けることはこれだ。\n・まだやるべき？（今日の残り・食事の残り）\n・おすすめは？（今やること）\n・今日の食事は足りてる？\n・次は何キロ？\n・休んでいい？\n・筋肉痛があるけどやるべき？\n・体重のペースは順調？\n・今週の回数は足りてる？\n・睡眠は足りてる？'),
    B('一般的な質問にも答える：限界・RPE、休憩時間、プロテインのタイミング、脂肪がつく、脚トレ、有酸素、食欲がない、サプリ、筋肉痛がない、停滞、フォーム・ベンチの安全、休んだ分の取り返し、酒、体重を測るタイミング、ウォームアップ、関節の痛み、やる気。'),
    B('報告もできる：「ベンチ20kg 10回 3セットやった」「ご飯2合食べた」「プロテイン飲んだ（25gなど量も書ける）」「体重54.2」「1時に寝て8時に起きた」「6時間寝た」「仮眠30分」「疲れてる」「体調悪い」「胸がひどい筋肉痛」「肘が痛い」。確認してから記録に登録し、判断に反映する。'),
    B('答えは全部、記録とルールから出している。記録がなければ答えられない。')];
}

const UNKNOWN = [
  B('その質問にはまだ答えを持っていない。記録にもルールにもないことを、適当に答えることはしない。'),
  B('「質問一覧」で聞けることを確認しろ。答えてほしい質問があれば、アプリの改善として答えを追加できる。'),
];

// ---------- 励まし（記録された実績からだけ作る。やっていないことは褒めない） ----------
function seedPick(list, seed) { let x = 0; for (const ch of seed) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return list[x % list.length]; }
export function cheer(d, kind = '') {
  const seed = d.t + kind + new Date().getHours();
  const prs = d.todaySessions.flatMap((s) => s.prs || []);
  const allDone = d.trainingDay && d.items.length && d.items.every((i) => i.left === 0);
  const start = d.ctx.profile?.startWeight, lw = d.latestW?.weight;
  const gain = start != null && lw != null ? lw - start : null;
  const lines = [];
  if (prs.length) lines.push(`今日は自己ベストを更新した（${prs[0]}）。結果で証明した。誇っていい。`);
  if (allDone) lines.push(seedPick(['今日のメニューをやり切った。この1日が積み上がって身体が変わる。よくやった。', '完遂だ。やると決めたことをやった。それが一番強い。', 'メニュー完了。昨日の自分より確実に前にいる。'], seed));
  else if (d.started && d.trainingDay) lines.push(seedPick(['もう始めている。ここで止めるな。最後のセットが一番効く。', 'ここまでは合格だ。残りをやり切れば今日は勝ちだ。', '始めた時点で半分勝っている。あと少し、押し切れ。'], seed));
  if (gain != null && gain >= 0.5) lines.push(`開始から${gain >= 0 ? '+' : ''}${gain.toFixed(1)}kg。数字は確実に動いている。続けている証拠だ。`);
  if (!lines.length) lines.push(seedPick(['70kgは遠くない。今日の1食、1セットが全部そこにつながっている。', 'できる。そのために記録している。やることをやれば身体は必ず応える。', '言い訳より行動。それができる人間だから、ここで聞いている。', 'NO PRESSURE, NO DIAMOND. 圧に耐えた分だけ身体は変わる。'], seed));
  return B(`💎 ${lines.slice(0, 2).join('\n')}`);
}

// 「〜やった」（数字なしの実施報告）
const EX_WORDS = /(ベンチ|プレス|ラットプル|ロー|カール|レイズ|フライ|プレスダウン|スクワット|デッド|懸垂|腕立て|胸|背中|肩|腕|二頭|三頭|筋トレ|トレーニング|ジム)/;
const DID = /(やった|やってきた|やりました|終わった|おわった|終えた|行ってきた|いってきた|完了|済んだ|すんだ|できた)/;
// 今日の記録（保存済み＋記録途中）を種目名ごとにまとめる
function todayByName(d) {
  const by = new Map();
  const add = (e) => { const ex = d.ctx.exMap[e.exerciseId]; if (!ex) return; const sets = (e.sets || []).filter((x) => Number(x.reps) > 0); if (!sets.length) return;
    const g = by.get(ex.name) || { ex, sets: [] }; g.sets.push(...sets.map((x) => ({ weight: Number(x.weight) || 0, reps: Number(x.reps) }))); by.set(ex.name, g); };
  d.todaySessions.forEach((s) => s.entries.forEach(add));
  (d.draft?.entries || []).forEach(add);
  return by;
}
const setsText = (sets) => sets.map((x) => `${x.weight ? x.weight + 'kg' : '自重'}×${x.reps}`).join(' / ');
// 1種目の今日の記録を、前回と比べて評価する（記録された数字だけで）
function judgeExercise(d, g) {
  const prev = lastRecord(d.ctx.sessions, g.ex.id, { beforeDate: addDays(d.t, -1) });
  const topW = Math.max(...g.sets.map((x) => x.weight));
  const reps = g.sets.reduce((a, x) => a + x.reps, 0);
  const item = d.items.find((i) => i.name === g.ex.name);
  const exR = item ? { ...g.ex, repLo: item.repLo, repHi: item.repHi } : g.ex;
  const sug = suggestNext({ date: d.t, sets: g.sets }, exR, { failureOk: d.plan.intensity !== 'rir' });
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


// fallback：質問の意図が読めない「報告だけ」の発言で、登録した記録の種類（weight/meal/recovery/training）に応じて答える
const FALLBACK = { weight: 'pace', meal: 'food', recovery: 'more', training: 'more' };
export const looksLikeQuestion = (text) => /([?？]|べき|いい|どう|何|なに|どれ|いつ|教えて|ますか|かな)/.test(text);
export async function answer(text, { fallback = null } = {}) {
  // 報告だけの発言（質問の言い方がない）は、登録した記録の種類に合わせて答える
  if (fallback && FALLBACK[fallback] && !looksLikeQuestion(text)) return answerIntent(FALLBACK[fallback]);
  if (!looksLikeQuestion(text) && DID.test(text)) return ansDid(await loadChatData(), text);
  let det = detect(text);
  if (det.type === 'faq') return det.f.a.map((x) => B(x));
  if (det.type === 'none' && fallback && FALLBACK[fallback]) det = { type: 'intent', id: FALLBACK[fallback] };
  if (det.type === 'none') return UNKNOWN;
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
    case 'rest': return withCheer(ansRest(d));
    case 'sore': return ansSore(d);
    case 'food': return withCheer(nutritionStatus(d));
    case 'pace': return withCheer(await ansPace(d));
    case 'sleep': return ansSleep(d);
    case 'week': return withCheer(ansWeek(d));
    default: return UNKNOWN;
  }
}

// 最初のあいさつ（履歴が空のとき）
export const GREETING = [
  B('専属トレーナーだ。ここでは何でも聞いていい。ただし甘い答えは期待するな。'),
  B('答えはすべて記録から出す。記録していないことは判断できない。下のボタンか、文章で聞け。'),
  B('やったこと・食べたこと・体調も、ここに書けば記録にできる（例：「ベンチ20kg 10回 3セットやった」「ご飯2合食べた」「プロテイン飲んだ」「6時間寝た」「胸が筋肉痛」）。登録する前に必ず確認する。'),
];
