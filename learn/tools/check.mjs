// 教材の形・字数・重複の確認。問題があれば一覧を出して終了コード1
import fs from 'fs';
const dir = new URL('..', import.meta.url), read = (f) => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
const base = read('lessons.json'), daily = read('daily.json'), bad = [], ids = new Set(), days = new Set(), titles = new Set();
const CATS = ['古着・中古相場', '独立の制度', '会計・資金繰り', '法律・契約', 'マーケティング・営業', 'ビジネス用語', '仕組み化', 'お金・経済', 'AI・IT', '筋肥大・栄養・睡眠', '心理学・意思決定', 'ロレックス・時計'];
const TYPES = ['bars', 'line', 'donut', 'flow', 'compare', 'timeline', 'formula'];
if (base.length !== 81) bad.push(`lessons.json の件数が ${base.length}（81のまま変えない）`);
for (const x of [...base, ...daily]) {
  const e = (m) => bad.push(`${x.id || '?'}：${m}`), len = (k, v, n) => { if (!v || [...v].length > n) e(`${k} が空か ${n}字より長い（${[...(v || '')].length}）`); };
  if (!x.id || ids.has(x.id)) e('id が無い／重複'); ids.add(x.id);
  if (titles.has(x.title)) e('題名が重複'); titles.add(x.title);
  if (!CATS.includes(x.cat)) e(`分野が決まりに無い：${x.cat}`);
  len('title', x.title, 24); len('lead', x.lead, 55); len('why', x.why, 100); len('you', x.you, 100); len('action', x.action, 55); len('ask', x.ask, 55);
  if (x.points?.length !== 3) e('points は3つ'); else x.points.forEach((p) => len('points', p, 70));
  if (!(x.quiz?.choices?.length === 3 && [0, 1, 2].includes(x.quiz.a) && x.quiz.q && x.quiz.why)) e('quiz の形');
  if (!TYPES.includes(x.visual?.type)) e('visual の型');
  if (!x.art || x.art.length > 2600 || /<script|\son\w+=|href|url\(|<style|\sid=|<image|<foreignObject/i.test(x.art)) e('art が無い／長い／使えない要素');
  if (!x.src?.length || !x.src.every((s) => s.label && /^https:\/\//.test(s.url))) e('src'); if (!(x.kw?.length >= 2)) e('kw');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x.checked || '')) e('checked');
}
for (const x of daily) { if (!/^\d{4}-\d{2}-\d{2}$/.test(x.day || '') || days.has(x.day)) bad.push(`${x.id}：day が無い／重複`); days.add(x.day); }
console.log(bad.length ? bad.join('\n') : `OK（最初の ${base.length} 本、毎日の分 ${daily.length} 本）`);
process.exit(bad.length ? 1 : 0);
