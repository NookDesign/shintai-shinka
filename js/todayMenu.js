// 今日のメニュー（選択・判断・記録へのリンク）と、筋肉痛・疲労の身体マップ。ホームと筋トレ画面で共通。
// 選んだメニューは setting todayMenu {date, dow} に保存（その日だけ有効。日付が変われば予定のメニューに戻る）。
import * as db from './db.js';
import { exerciseMap } from './data.js';
import { h, esc, today, jpDate } from './util.js';
import { getPlan, todayAdvice, isTrainingDay, itemName, menuChoices, dowOf, DOW_JP, restText, itemRir } from './plan.js';
import { soreMapCard } from './soremap.js';

export const itemLine = (i, exMap, done = false, full = false) => `<div class="li plan-item"><div class="grow"><div class="t">${esc(itemName(i, exMap))}${done ? ' <span class="green small">✓ 済</span>' : ''}</div><div class="s">${i.sets}セット × ${i.repLo}〜${i.repHi}回${restText(i) ? `・${restText(i)}` : ''}${i.startWeight ? `・基準 ${i.startWeight}kg` : ''}${full ? `・余力${itemRir(i).join('〜')}` : ''}</div>${full ? `<div class="s">${i.machine ? `<span class="badge badge-real">店舗</span> ${esc(i.machine)}` : '<span class="badge">自分で追加</span>'}${i.alts?.length ? `<br><span class="badge">代替</span> ${esc(i.alts.join('・'))}` : ''}</div>` : ''}${i.warmup ? `<div class="s plan-note">ウォームアップ：${esc(i.warmup)}（本番に数えない）</div>` : ''}${i.note ? `<div class="s plan-note">${esc(i.note)}</div>` : ''}</div></div>`;

export async function getTodayMenu(plan, t = today()) {
  const s = await db.getSetting('todayMenu', null);
  return s && s.date === t && isTrainingDay(plan.days[s.dow] || {}) ? s.dow : null;
}

// 戻り値：{ menu: 今日のメニューのカード, sore: 身体マップのカード }
// embed: true でカードの枠なし（ホームの「今日の予定」の中に入れる）
export async function todayCards({ compact = false, summary = compact, embed = false } = {}) {
  const t = today(); // 朝5時までは前日のメニュー
  const plan = await getPlan();
  const [exMap, sessions, weights] = [await exerciseMap(), await db.getAll('sessions'), await db.getAll('weights')];
  let rec = (await db.getByDate('recovery', t))[0] || null;
  let menuDow = await getTodayMenu(plan, t);
  const sched = dowOf(t);
  const doneToday = sessions.some((s) => s.date === t && (s.entries || []).length);
  let el = null;
  const build = () => {
    const selDow = menuDow ?? sched;
    const lastToday = sessions.filter((s) => s.date === t && (s.entries || []).length).sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')).pop();
    // 今日の記録があれば、その記録に追加する（記録を分けない）
    const recHref = lastToday ? `#training?edit=${lastToday.id}&plan=1&menu=${selDow}` : `#training?new=1&plan=1&menu=${selDow}`;
    const doneIds = new Set(sessions.filter((s) => s.date === t).flatMap((s) => (s.entries || []).map((e) => e.exerciseId)));
    const adv = todayAdvice(plan, t, { rec, sessions, exMap, latestWeight: weights[weights.length - 1]?.weight ?? null, menuDow });
    const p = adv.plan;
    const levelBadge = adv.level === 'rest' ? '<span class="badge">休息</span>' : adv.level === 'lighten' ? '<span class="badge badge-est">軽減を提案</span>' : '';
    const items = p.items || [];
    const short = (s) => s.replace(/（.*?）/g, '').replace(/筋/g, '');
    const notes = compact ? adv.notes.filter((x) => !x.startsWith('今日の予定「')).slice(0, 2) : adv.notes;
    const n = h(`<div class="${embed ? 'tm-embed' : 'card'} today-menu ${compact ? 'tm-compact' : ''}">${embed ? `<div class="tm-embed-h"><b>今日の筋トレメニュー</b>${levelBadge}</div>` : `<h2><span>今日のメニュー｜${DOW_JP[sched]}</span>${levelBadge}</h2>`}
      <div class="menu-pick">${compact ? '' : '<span class="small muted">今日やるメニュー（タップで変更）</span>'}<div class="chips">${menuChoices(plan).map((m) => `<button type="button" class="chip ${m.dow === selDow ? 'active' : ''}" data-m="${m.dow}">${esc(compact ? short(m.title) : m.title)}${m.dow === sched ? (compact ? '<small>・予定</small>' : '<small>（予定）</small>') : ''}</button>`).join('')}</div></div>
      ${compact ? `<div class="tm-head"><div class="plan-title">${esc(p.title)}</div>${isTrainingDay(p) ? `<a class="btn btn-primary btn-sm" href="${recHref}">${doneToday ? '追加で記録' : '記録する'} ›</a>` : ''}</div>` : `<div class="plan-title">${esc(p.title)}</div><p class="small muted" style="margin:2px 0 8px">${esc(p.purpose || '')}</p>`}
      ${notes.length ? `<div class="plan-advice">${notes.map((x) => `<p>${esc(x)}</p>`).join('')}</div>` : ''}
      ${!adv.recorded && !compact ? '<p class="small muted" style="margin:6px 0">今日の筋肉痛・疲労が未記録。身体マップをタップすると判断に使います。</p>' : ''}
      ${summary ? (items.length ? `<p class="small muted tm-items"${compact ? '' : ' style="display:block"'}>${items.map((i) => `${esc(itemName(i, exMap))} ${i.sets}×${i.repLo}〜${i.repHi}`).join(' ・ ')}</p>` : '')
        : `<div class="list">${items.map((i) => itemLine(i, exMap, doneIds.has(i.exerciseId))).join('')}</div>`}
      ${isTrainingDay(p) && !compact ? `<div class="row section-gap">${doneToday ? `<span class="small green" style="align-self:center">✓ 今日の記録あり</span><a class="btn btn-sm" href="${recHref}">追加で記録</a>` : `<a class="btn btn-primary btn-block" href="${recHref}">このメニューで記録する</a>`}</div>` : ''}</div>`);
    n.querySelectorAll('[data-m]').forEach((b) => { b.onclick = async () => {
      const d = Number(b.dataset.m);
      menuDow = d === sched ? null : d;
      await db.setSetting('todayMenu', menuDow == null ? null : { date: t, dow: menuDow });
      redraw();
    }; });
    if (compact) requestAnimationFrame(() => { const a = n.querySelector('.chip.active'); if (a) a.parentElement.scrollLeft = a.offsetLeft - a.parentElement.offsetLeft - 20; });
    return n;
  };
  const redraw = () => { const n = build(); if (el) el.replaceWith(n); el = n; };
  redraw();
  const sore = await soreMapCard(t, { compact, onChange: (r) => { rec = r; redraw(); } });
  return { get menu() { return el; }, sore };
}
