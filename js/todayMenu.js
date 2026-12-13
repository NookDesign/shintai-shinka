// 今日のメニュー（選択・判断・記録へのリンク）と、筋肉痛・疲労の身体マップ。ホームと筋トレ画面で共通。
// 選んだメニューは setting todayMenu {date, dow} に保存（その日だけ有効。日付が変われば予定のメニューに戻る）。
import * as db from './db.js';
import { exerciseMap } from './data.js';
import { h, esc, today } from './util.js';
import { getPlan, todayAdvice, isTrainingDay, itemName, menuChoices, dowOf, DOW_JP, REST_TEXT } from './plan.js';
import { soreMapCard } from './soremap.js';

export const itemLine = (i, exMap) => `<div class="li plan-item"><div class="grow"><div class="t">${esc(itemName(i, exMap))}</div><div class="s">${i.sets}セット × ${i.repLo}〜${i.repHi}回${i.rest ? `・${REST_TEXT[i.rest] || ''}` : ''}${i.startWeight ? `・基準 ${i.startWeight}kg` : ''}</div>${i.note ? `<div class="s plan-note">${esc(i.note)}</div>` : ''}</div></div>`;

export async function getTodayMenu(plan, t = today()) {
  const s = await db.getSetting('todayMenu', null);
  return s && s.date === t && isTrainingDay(plan.days[s.dow] || {}) ? s.dow : null;
}

// 戻り値：{ menu: 今日のメニューのカード, sore: 身体マップのカード }
export async function todayCards({ compact = false } = {}) {
  const t = today();
  const plan = await getPlan();
  const [exMap, sessions, weights] = [await exerciseMap(), await db.getAll('sessions'), await db.getAll('weights')];
  let rec = (await db.getByDate('recovery', t))[0] || null;
  let menuDow = await getTodayMenu(plan, t);
  const sched = dowOf(t);
  const doneToday = sessions.some((s) => s.date === t && (s.entries || []).length);
  let el = null;
  const build = () => {
    const selDow = menuDow ?? sched;
    const recHref = `#training?new=1&plan=1&menu=${selDow}`;
    const adv = todayAdvice(plan, t, { rec, sessions, exMap, latestWeight: weights[weights.length - 1]?.weight ?? null, menuDow });
    const p = adv.plan;
    const levelBadge = adv.level === 'rest' ? '<span class="badge">休息</span>' : adv.level === 'lighten' ? '<span class="badge badge-est">軽減を提案</span>' : '';
    const items = p.items || [];
    const n = h(`<div class="card today-menu"><h2><span>今日のメニュー｜${DOW_JP[sched]}曜日</span>${levelBadge}</h2>
      <div class="menu-pick"><span class="small muted">今日やるメニュー（タップで変更）</span><div class="chips">${menuChoices(plan).map((m) => `<button type="button" class="chip ${m.dow === selDow ? 'active' : ''}" data-m="${m.dow}">${esc(m.title)}${m.dow === sched ? '<small>（予定）</small>' : ''}</button>`).join('')}</div></div>
      <div class="plan-title">${esc(p.title)}</div><p class="small muted" style="margin:2px 0 8px">${esc(p.purpose || '')}</p>
      ${adv.notes.length ? `<div class="plan-advice">${adv.notes.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
      ${!adv.recorded ? '<p class="small muted" style="margin:6px 0">今日の筋肉痛・疲労が未記録。身体マップをタップすると判断に使います。</p>' : ''}
      ${compact ? (items.length ? `<p class="small" style="margin:4px 0 0">${items.map((i) => `${esc(itemName(i, exMap))} ${i.sets}×${i.repLo}〜${i.repHi}`).join('　/　')}</p>` : '')
        : `<div class="list">${items.map((i) => itemLine(i, exMap)).join('')}</div>`}
      ${isTrainingDay(p) ? `<div class="row section-gap">${doneToday ? `<span class="small green" style="align-self:center">✓ 今日の記録あり</span><a class="btn btn-sm" href="${recHref}">追加で記録</a>` : `<a class="btn btn-primary btn-block" href="${recHref}">このメニューで記録する</a>`}</div>` : ''}</div>`);
    n.querySelectorAll('[data-m]').forEach((b) => { b.onclick = async () => {
      const d = Number(b.dataset.m);
      menuDow = d === sched ? null : d;
      await db.setSetting('todayMenu', menuDow == null ? null : { date: t, dow: menuDow });
      redraw();
    }; });
    return n;
  };
  const redraw = () => { const n = build(); if (el) el.replaceWith(n); el = n; };
  redraw();
  const sore = await soreMapCard(t, { onChange: (r) => { rec = r; redraw(); } });
  return { get menu() { return el; }, sore };
}
