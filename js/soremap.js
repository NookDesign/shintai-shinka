// 部位別の筋肉痛・全身の疲労をタップで記録する身体マップ（2026-12-13 本人要望）
// タップごとに 未記録 → なし → 軽い → 中 → 強い → 未記録 と切り替わる。未タップは「未記録」（なしとは区別）。
// 保存先：recovery（その日の1件）の soreMap {部位: 0〜3}。既存項目との互換のため soreness（1〜4）・soreParts（軽い以上）も更新。
import * as db from './db.js';
import { FRONT, BACK } from './views/figure.js';
import { h, esc, today, toast, foldCard } from './util.js';

export const LEVELS = ['なし', '軽い', '中', '強い']; // 0〜3
// 図の部位 → 筋トレの部位（前面の腕＝二頭筋、背面の腕＝三頭筋）
const PART_OF = {
  front: { chest: '胸', shoulder: '肩', armR: '二頭筋', armL: '二頭筋', forearmR: '前腕', forearmL: '前腕', waist: '腹', thighR: '脚', thighL: '脚', calfR: 'ふくらはぎ', calfL: 'ふくらはぎ' },
  back: { back: '背中', shoulder: '肩', armR: '三頭筋', armL: '三頭筋', forearmR: '前腕', forearmL: '前腕', thighR: '脚', thighL: '脚', calfR: 'ふくらはぎ', calfL: 'ふくらはぎ' },
};
export const MAP_PARTS = ['胸', '肩', '背中', '二頭筋', '三頭筋', '前腕', '腹', '脚', 'ふくらはぎ'];
const next = (v) => (v == null ? 0 : v >= 3 ? null : v + 1);

// soreMap から既存の項目（soreness 1〜4・soreParts）を作る
export function deriveSoreness(rec) {
  const m = rec.soreMap || {};
  const vals = Object.values(m).filter((v) => v != null);
  if (!vals.length) { delete rec.soreness; rec.soreParts = []; return rec; }
  rec.soreness = Math.max(...vals) + 1;
  rec.soreParts = Object.entries(m).filter(([, v]) => v >= 1).map(([p]) => p);
  return rec;
}
// 部位ごとのレベル（soreMap が無い古い記録は soreParts と soreness から推定しない＝未記録）
export const soreLevel = (rec, part) => (rec?.soreMap ? rec.soreMap[part] ?? null : null);

export async function soreMapCard(date = today(), { onChange, compact = false } = {}) {
  let rec = (await db.getByDate('recovery', date))[0] || null;
  const map = { ...(rec?.soreMap || {}) };
  let fatigue = rec?.fatigue ?? null; // 1〜5（ここでは なし=1〜強い=4）
  const card = h(`<div class="card soremap ${compact ? 'sm-compact' : ''}"><h2><span>筋肉痛・疲労</span><span class="sm-fatigue"><span class="small muted">全身の疲労</span><button type="button" class="sm-btn" data-f="1"></button></span></h2>
    <div class="fig-wrap sm-figs"><div data-side="front">${FRONT}</div><div data-side="back">${BACK}</div></div>
    <div class="sm-list"></div>
    <div class="fig-legend"><span><i class="sm-na"></i>未記録</span>${LEVELS.map((l, i) => `<span><i class="sm-l${i}"></i>${l}</span>`).join('')}</div>
    <div class="sm-actions"><button type="button" class="btn btn-sm" data-a="none">残りを全部「なし」</button>${compact ? '' : '<button type="button" class="btn btn-sm btn-ghost" data-a="clear">リセット</button>'}</div>
    ${compact ? '' : '<p class="small muted" style="margin:8px 0 0">部位をタップするたびに なし → 軽い → 中 → 強い → 未記録。トレーナーが今日のメニュー判断と評価に使います。</p>'}</div>`);
  const fatigueLabel = (f) => (f == null ? '未記録' : LEVELS[Math.min(3, f - 1)]);
  const paint = () => {
    for (const side of ['front', 'back']) card.querySelectorAll(`[data-side=${side}] [data-r]`).forEach((el) => {
      const part = PART_OF[side][el.dataset.r];
      el.setAttribute('class', `rg ${part ? `sm-${map[part] == null ? 'na' : 'l' + map[part]}` : 'base'}`);
    });
    card.querySelector('.sm-list').innerHTML = MAP_PARTS.filter((p) => map[p] != null && map[p] >= 1).map((p) => `<span class="sm-tag sm-l${map[p]}">${p}：${LEVELS[map[p]]}</span>`).join('') || `<span class="small muted">${Object.keys(map).length ? '筋肉痛なし' : '部位をタップして記録'}</span>`;
    const fb = card.querySelector('[data-f]');
    const sores = MAP_PARTS.filter((p) => map[p] >= 1);
    card.dataset.state = !Object.keys(map).length && fatigue == null ? '未記録' : sores.length ? `${sores.slice(0, 2).join('・')}${sores.length > 2 ? `ほか${sores.length - 2}` : ''}` : '記録済み';
    card.dispatchEvent(new Event('sm-state'));
    fb.textContent = fatigueLabel(fatigue); fb.className = `sm-btn ${fatigue == null ? 'sm-na' : 'sm-l' + Math.min(3, fatigue - 1)}`;
  };
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      rec = (await db.getByDate('recovery', date))[0] || rec;
      const clean = Object.fromEntries(Object.entries(map).filter(([, v]) => v != null));
      if (!rec && !Object.keys(clean).length && fatigue == null) return;
      const r = { ...(rec || { date, source: 'reported' }) };
      if (fatigue == null) delete r.fatigue; else r.fatigue = fatigue;
      // マップを使ったことがある記録だけ、マップから筋肉痛の項目を作り直す（フォームだけで入れた値は消さない）
      if (Object.keys(clean).length || (rec?.soreMap && Object.keys(rec.soreMap).length)) { r.soreMap = clean; deriveSoreness(r); }
      rec = await db.put('recovery', r);
      onChange?.(rec);
    }, 500);
  };
  card.querySelectorAll('.sm-figs [data-r]').forEach((el) => {
    const side = el.closest('[data-side]').dataset.side, part = PART_OF[side][el.dataset.r];
    if (!part) return;
    el.addEventListener('click', () => { map[part] = next(map[part]); if (map[part] == null) delete map[part]; paint(); save(); });
  });
  card.querySelector('[data-f]').onclick = () => { const v = next(fatigue == null ? null : Math.min(3, fatigue - 1)); fatigue = v == null ? null : v + 1; paint(); save(); };
  card.querySelector('[data-a=none]').onclick = () => { MAP_PARTS.forEach((p) => { if (map[p] == null) map[p] = 0; }); if (fatigue == null) fatigue = 1; paint(); save(); toast('残りの部位を「なし」にしました'); };
  if (!compact) card.querySelector('[data-a=clear]').onclick = () => { Object.keys(map).forEach((k) => delete map[k]); fatigue = null; paint(); save(); };
  paint();
  return card;
}

// 身体マップを折りたたみに入れる（閉じたままでも、見出しで今日の記録があるか分かる）
export function soreFold(card, cls = '') {
  const el = foldCard('筋肉痛・疲労', card.dataset.state, card, { cls: `sore-fold ${cls}` });
  card.addEventListener('sm-state', () => { el.querySelector('.fold-note').textContent = card.dataset.state; });
  return el;
}
