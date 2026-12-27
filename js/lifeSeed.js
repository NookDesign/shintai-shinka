// 人生設計の初期登録（本人の指示書 2026-12-15「人生設計｜初期登録・実装指示書」「BIG GOALS｜予算設定の修正」）
// 端末ごとに1回だけ実行（setting lifeSeedV1）。固定のIDで保存するので重複しない。
// 既存の記録は消さない：
//  - ビジョンなどの文章が既にあって内容が違う場合は、前の文章を settings の「<key>.before」に残してから書き換える
//  - 同じ名前の長期目標・中期目標・短期目標が既にあれば作らない
//  - 同じ名前のBIG GOALSが既にあれば、本人指定の目標予算・カテゴリーだけを反映する（積立の記録などはそのまま）
// 金額・期限・優先度が指示書で決まっていないものは未設定（null）のまま登録する。
import { dayOf } from './util.js';
import * as db from './db.js';
import * as rb from './rebuild.js';

const SEED_FLAG = 'lifeSeedV1';
const MAN = 10000;

const VISION = `自分の力で人生を切り開き、時間・お金・場所に縛られず、自由に生きられる人間になる。

自分で事業をつくり、安定した収益を生み出し、家族や大切な人に豊かさを与えられる存在になる。

世界を見て、さまざまな経験を積み、人として成長し続ける。

自分だけが豊かになるのではなく、周囲の人や社会にも良い影響を与えられる人間を目指す。`;

const VALUES = `1. 義理・人情・恩義
受けた恩を忘れず、必ず返す。
2. 感謝
当たり前を当たり前と思わず、日々感謝する。
3. 信頼・信用
言葉より行動で示し、約束を守る。
4. 成長
現状に満足せず、常に学び続ける。
5. 挑戦
失敗を恐れず、新しいことに挑戦する。
6. 誠実
嘘をつかず、逃げずに向き合う。
7. 自立
自分の人生に責任を持つ。
8. 貢献
自分の利益だけでなく、人の利益も考える。
9. 恩返し
自分を支えてくれた人への感謝を忘れず、成長と成果、行動で恩を返す。`;

const RULES = `1. 決めたことから逃げない。
2. 言い訳をせず、まず行動する。
3. 毎日必ず何かを学ぶ。
4. 学んだことを実践する。
5. 時間を無駄にしない。
6. 感謝と挨拶を忘れない。
7. 約束と期限を守る。
8. お金の管理を徹底する。
9. 自分との約束を守る。
10. 昨日の自分より成長する。

自分の行動に責任を持ち、結果で示す。`;

const MONEY_POLICY = `1. 生活防衛資金を最優先する。
2. 借入金の返済を計画的に進める。
3. 事業資金と生活資金を分ける。
4. 収入が増えても無計画に生活水準を上げない。
5. BIG GOALSのための専用資金を積み立てる。
6. 高額な買い物は生活・事業・貯蓄に支障がない状態で実行する。`;

const PHILOSOPHY = `お金を稼ぐこと自体を人生の目的にしない。

お金は、自由な時間をつくり、大切な人を守り、経験を増やし、自分の可能性を広げるための手段。

自分の力で人生を切り開き、豊かな経験を積み、周囲の人にも豊かさを与えられる人生をつくる。

受けた恩を忘れず、成長することで恩を返す。

いつか自分が誰かを支えられる人間になる。

REBUILD｜人生を再構築する。

BUILD IN SILENCE. RETURN WITH RESULTS.`;

const TEXTS = [['life.vision', VISION], ['life.values', VALUES], ['life.rules', RULES], ['life.money_policy', MONEY_POLICY], ['life.philosophy', PHILOSOPHY]];

const LONG = [
  { id: 'seed-ms-business', title: '事業・経済', domain_code: 'BUSINESS', note: '達成条件：複数の事業が継続的に利益を生み、日常業務を組織に任せられる状態。',
    conds: ['複数の事業を展開する', '安定した複数の収益源を確立する', '自分が現場にいなくても事業が回る組織をつくる', '事業収益だけで生活費を安定して賄える状態にする', '働く時間や場所を自分で選べるようになる'] },
  { id: 'seed-ms-family', title: '人間関係・家族・恩返し', domain_code: 'LIFE', note: '達成条件：自分の力で大切な人を支え、受けた恩を具体的な行動で返せる状態。',
    conds: ['親を海外旅行に連れていく', '家族に経済的な安心を与える', 'お世話になった人に恩返しをする', '自分を支えてくれた人に、成長と成果で感謝を示す', '信頼できる仲間と仕事をする', '将来は自分が誰かの挑戦を支えられる存在になる'] },
  { id: 'seed-ms-growth', title: '人間的成長', domain_code: 'MIND', note: '達成条件：自分の経験や知識を使って、他者の成長や成功に貢献できる状態。',
    conds: ['経営・財務・マーケティング・マネジメントを習得する', '人から信頼され、必要とされる人間になる', '若い人の挑戦や成長を支援できる存在になる', '常に謙虚さと感謝を忘れない'] },
];

const MID = [
  { id: 'seed-goal-rebuild', title: 'REBUILD｜人生を再構築する1年間', domain_code: 'LIFE', period_start: '2027-01-01', start_date: '2026-12-02', end_date: '2027-12-02',
    note: `6つの分野を中心に、自分自身の成長と生活基盤の確立を目指す。
・身体：身体づくり・健康管理
・事業：事業構築・経営知識
・生活：生活環境・人間関係
・精神：精神面・人間的成長
・お金：資産形成・資金管理
・時間：時間管理・生産性`, checklist: [] },
  { id: 'seed-goal-independence', title: '退職・独立準備', domain_code: 'BUSINESS', period_start: '2027-01-01', end_date: '2027-04-30',
    note: '具体的な営業利益・売上目標は事業管理で管理する（人生設計には重複して登録しない）。',
    checklist: ['2027年4月30日を目標に現職を退職する', '退職までに生活資金と事業資金を確保する', '退職後も安定して生活できる収益基盤をつくる', '自分の力で収入を生み出せる状態を目指す'] },
];

const SHORT = [
  { id: 'seed-goal-monthly', title: '毎月の目標', recur: 'month', period_type: 'month', checklist: ['目標の進捗を確認する', '翌月の行動計画を立てる', '資金管理と貯蓄状況を確認する', '自分の成長と改善点を振り返る'] },
  { id: 'seed-goal-weekly', title: '毎週の目標', recur: 'week', period_type: 'week', checklist: ['学習したことを実践する', '目標に対する進捗を確認する', '改善点を見つけ、次週の行動に反映する'] },
  { id: 'seed-goal-daily', title: '毎日の目標', recur: 'day', period_type: 'week', checklist: ['やるべきことを明確にする', '学習時間を確保する', 'お金と時間の使い方を意識する', 'その日の振り返りを行う', '感謝を忘れず、昨日より成長する'] },
];

export const SEED_WISH_CATS = [
  ['wishcat-jp-travel', '海外旅行・絶景', 11], ['wishcat-jp-challenge', '挑戦・経験', 12], ['wishcat-jp-life', '欲しいもの・理想の生活', 13],
  ['wishcat-jp-family', '家族・大切な人・恩返し', 14], ['wishcat-jp-invest', '自己投資', 15],
];
// [カテゴリーID, 名前, 目標予算（万円、null=未設定）, その他]
const WISHES = [
  ['wishcat-jp-travel', 'タイ・コムローイ祭り', 50], ['wishcat-jp-travel', 'アイスランドでオーロラを見る', 150], ['wishcat-jp-travel', 'ボリビア・ウユニ塩湖', 150],
  ['wishcat-jp-travel', 'カナダ・ナイアガラの滝', 100], ['wishcat-jp-travel', 'オーストラリア・シドニーで年越し', 100], ['wishcat-jp-travel', '海外で1か月生活する', 200],
  ['wishcat-jp-travel', '世界各国を旅行する', 500],
  ['wishcat-jp-challenge', 'スカイダイビング', 10], ['wishcat-jp-challenge', 'スキューバダイビング', 30], ['wishcat-jp-challenge', '新しい趣味を見つける', 30],
  ['wishcat-jp-challenge', '世界各国で新しい経験をする', 100], ['wishcat-jp-challenge', '自分の限界に挑戦する', null],
  ['wishcat-jp-life', 'ロレックス デイデイト40', 1200, { target_age: 30 }], ['wishcat-jp-life', 'オーダースーツ', 50],
  ['wishcat-jp-life', '高級ホテル・旅館巡り', 100, { amount_period: 'year', ongoing: true }], ['wishcat-jp-life', '大阪の理想の住環境', 300],
  ['wishcat-jp-life', '美味しいお店・ミシュラン掲載店巡り', 50, { amount_period: 'year', ongoing: true }],
  ['wishcat-jp-family', '親を海外旅行に連れていく', 300], ['wishcat-jp-family', '家族に旅行をプレゼントする', 100], ['wishcat-jp-family', '大切な人と海外旅行に行く', 150],
  ['wishcat-jp-family', '家族に経済的な安心を与える', 1000], ['wishcat-jp-family', 'お世話になった人に恩返しをする', 300],
  ['wishcat-jp-family', '自分を支えてくれた人に成果で恩返しする', 300], ['wishcat-jp-family', '将来、自分が誰かの挑戦を支援する', 500],
  ['wishcat-jp-invest', '全身医療脱毛', 100], ['wishcat-jp-invest', '外見・身だしなみへの投資', 100], ['wishcat-jp-invest', '経営・財務・マーケティングの学習', 300],
  ['wishcat-jp-invest', '知識・教養を高める', 200],
];

const norm = (s) => String(s || '').replace(/[\s、,・|｜]/g, '');
const p2 = (n) => String(n).padStart(2, '0');
function localDate(d) { return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; }
function mondayOf(s) { const [y, m, d] = s.split('-').map(Number); const x = new Date(y, m - 1, d); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return localDate(x); }

let running = null;
export function seedLifePlan() {
  if (!running) running = run().catch((e) => { running = null; console.error('人生設計の初期登録に失敗', e); });
  return running;
}

async function run() {
  if (await db.getSetting(SEED_FLAG, null)) { await fixes(); return; }
  const now = new Date().toISOString();
  const today = dayOf(new Date());
  const settings = await rb.rows('settings');
  for (const [key, text] of TEXTS) {
    const cur = settings.find((s) => s.key === key);
    let curText = null;
    if (cur) { try { const v = JSON.parse(cur.value); curText = typeof v === 'string' ? v : v?.text; } catch (_) { curText = cur.value; } }
    if (curText && curText.trim() === text.trim()) continue;
    if (curText) await rb.saveRow('settings', { key: `${key}.before`, value: JSON.stringify({ text: curText, replaced_at: now }) });
    await rb.saveRow('settings', { ...(cur || {}), key, value: JSON.stringify({ text }) });
  }

  const ms = (await rb.rows('milestones')).filter((m) => !m.archived_at);
  for (const m of LONG) {
    if (ms.some((x) => x.id === m.id || norm(x.title) === norm(m.title))) continue;
    await rb.saveRow('milestones', { id: m.id, title: m.title, domain_code: m.domain_code, target_date: null, horizon_note: '3〜5年', status: 'active', decided_on: null, note: m.note, archived_at: null, source: 'seed' });
    let i = 0;
    for (const label of m.conds) {
      await rb.saveRow('milestone_conditions', { id: `${m.id}-c${++i}`, milestone_id: m.id, domain_code: m.domain_code, label, kind: 'manual', metric_key: null, metric_params: null, comparator: null, threshold: null, unit: null, met_on: null, sort: i });
    }
  }

  const goals = await rb.rows('goals');
  const goalBase = { measure: 'check', metric_key: null, metric_params: null, direction: 'up', baseline_value: null, target_value: null, unit: null, carried_from_id: null, status: 'active', sort: 0, deleted_at: null, source: 'manual' };
  const mkList = (labels, id) => labels.map((label, i) => ({ id: `${id}-i${i + 1}`, label, done_on: null }));
  for (const g of MID) {
    if (goals.some((x) => x.id === g.id || norm(x.title) === norm(g.title))) continue;
    await rb.saveRow('goals', { ...goalBase, id: g.id, title: g.title, domain_code: g.domain_code, period_type: 'year', period_start: g.period_start, start_date: g.start_date || null, end_date: g.end_date || null, note: g.note, checklist: mkList(g.checklist, g.id), parent_id: null });
  }
  for (const g of SHORT) {
    if (goals.some((x) => x.id === g.id || norm(x.title) === norm(g.title))) continue;
    const start = g.period_type === 'month' ? `${today.slice(0, 7)}-01` : mondayOf(today);
    await rb.saveRow('goals', { ...goalBase, id: g.id, title: g.title, domain_code: 'LIFE', period_type: g.period_type, period_start: start, recur: g.recur, note: null, checklist: mkList(g.checklist, g.id), parent_id: 'seed-goal-rebuild' });
  }

  const cats = await rb.rows('categories');
  for (const [id, name, sort] of SEED_WISH_CATS) {
    if (cats.some((c) => c.id === id)) continue;
    await rb.saveRow('categories', { id, kind: 'wish', name, cost_type: null, domain_code: 'LIFE', color: null, sort, archived_at: null });
  }
  const wishes = (await rb.rows('wishes')).filter((w) => !w.archived_at);
  let n = 0;
  for (const [cat, title, man, extra = {}] of WISHES) {
    n++;
    const amount = man == null ? null : man * MAN;
    const same = wishes.find((w) => norm(w.title) === norm(title));
    if (same) { await rb.saveRow('wishes', { ...same, category_id: cat, target_amount: amount, ...extra }); continue; }
    await rb.saveRow('wishes', { id: `seed-wish-${String(n).padStart(2, '0')}`, title, category_id: cat, domain_code: 'LIFE', commitment: 'lifetime', target_amount: amount, target_age: null, due_date: null,
      priority: null, status: 'planned', achieved_on: null, actual_amount: null, estimated_cost: null, amount_period: null, ongoing: false, included_in: null,
      milestone_id: null, image_id: null, memo: null, spec: null, sort: n, archived_at: null, ...extra });
  }
  await db.setSetting(SEED_FLAG, { at: now, version: '2026-12-15' });
  await db.setSetting(FIX_FLAG, true); // 新しい登録には修正済みの期限が入っている
  await fixes();
}

// 登録済みの端末への修正（1回だけ）
// 2026-12-15 本人「退職は4月の末」：退職・独立準備の期限を 2027-04-30 に（本人が期限を入れ直していない場合だけ）
const FIX_FLAG = 'lifeSeedFix1';
async function fixes() {
  if (!(await db.getSetting(FIX_FLAG, null))) {
    const g = (await rb.rows('goals')).find((x) => x.id === 'seed-goal-independence');
    if (g && !g.end_date) await rb.saveRow('goals', { ...g, end_date: '2027-04-30' });
    await db.setSetting(FIX_FLAG, true);
  }
  // 2026-12-15 本人「ロレックスのこの形が一番の目標」：デイデイト40を一番の目標（優先度1）に。
  // 形（素材・文字盤など）は本人が送った写真から読み取ったもの。写真そのものは本人がアプリで設定する（公開リポジトリには置かない）
  if (!(await db.getSetting(FIX2_FLAG, null))) {
    const ws = (await rb.rows('wishes')).filter((w) => !w.archived_at);
    const w = ws.find((x) => x.id === 'seed-wish-13') || ws.find((x) => norm(x.title) === norm('ロレックス デイデイト40'));
    if (w) {
      for (const o of ws) if (o.featured && o.id !== w.id) await rb.saveRow('wishes', { ...o, featured: false });
      const spec = w.spec && typeof w.spec === 'object' ? w.spec : (() => { try { return w.spec ? JSON.parse(w.spec) : null; } catch (_) { return null; } })();
      await rb.saveRow('wishes', { ...w, priority: 1, featured: true,
        spec: spec && Object.keys(spec).length ? w.spec : JSON.stringify({ brand: 'ロレックス', model: 'デイデイト40', material: 'エバーローズゴールド', dial: 'オリーブグリーン', bezel: 'フルーテッド', bracelet: 'プレジデント' }) });
    }
    await db.setSetting(FIX2_FLAG, true);
  }
}
const FIX2_FLAG = 'lifeSeedFix2';
