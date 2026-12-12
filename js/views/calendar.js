// 記録カレンダー — 日ごとの記録の有無（体重・筋トレ・食事・睡眠）、継続日数、トレーナー評価
import { loadTrainerContext, defaultEvalDate } from '../trainerUI.js';
import { evaluateDay, GRADE_LABEL, dayNutrition } from '../trainer.js';
import { h, esc, today, addDays, fmtDate, jpDateFull, monthKey } from '../util.js';

const KINDS = [['w', '体重', 'k-w'], ['t', '筋トレ', 'k-t'], ['m', '食事', 'k-m'], ['s', '睡眠', 'k-s']];
const G_SHORT = { excellent: '優', good: '良', improve: '要', fail: '不' };
const G_CLS = { excellent: 'g-ex', good: 'g-good', improve: 'g-imp', fail: 'g-fail' };
const hm = (m) => (m == null ? '—' : `${Math.floor(m / 60)}時間${String(Math.round(m % 60)).padStart(2, '0')}分`);

export async function calendarTab(c, params = {}) {
  const ctx = await loadTrainerContext();
  const t = today();
  const has = (d) => ({
    w: !!(ctx.weightsBy[d] || []).length,
    t: !!(ctx.sessionsBy[d] || []).length,
    m: !!(ctx.mealsBy[d] || []).length,
    s: ctx.recoveryBy[d]?.sleepMin != null,
  });
  // 最初の記録日（これより前は評価しない）
  const allDates = [...Object.keys(ctx.weightsBy), ...Object.keys(ctx.sessionsBy), ...Object.keys(ctx.mealsBy), ...Object.keys(ctx.recoveryBy)].sort();
  const firstDate = allDates[0] || null;
  const evalDate = defaultEvalDate(ctx); // 今日の評価が確定していれば今日、なければ昨日まで
  const gradeOf = (d) => {
    if (!firstDate || d < firstDate || d > evalDate) return null;
    const hv = has(d);
    if (!hv.w && !hv.t && !hv.m && !hv.s) return null;
    const g = evaluateDay(ctx, d, { final: true }).grade;
    return G_SHORT[g] ? g : null;
  };

  // 継続日数（今日がまだ未記録なら昨日から数える）
  const streak = (fn) => {
    let d = fn(t) ? t : addDays(t, -1), n = 0;
    while (firstDate && d >= firstDate && fn(d)) { n++; d = addDays(d, -1); }
    return n;
  };
  const longest = (fn) => {
    if (!firstDate) return 0;
    let best = 0, cur = 0;
    for (let d = firstDate; d <= t; d = addDays(d, 1)) { cur = fn(d) ? cur + 1 : 0; best = Math.max(best, cur); }
    return best;
  };
  const anyRec = (d) => { const x = has(d); return x.w || x.m || x.s || x.t; };
  const fullRec = (d) => { const x = has(d); return x.w && x.m && x.s; };
  const todayHas = has(t);

  const top = h(`<div class="grid g4">
    <div class="card stat"><div class="label">記録の継続</div><div class="value" style="font-size:26px">${streak(anyRec)}<small>日</small></div><div class="sub">最長 ${longest(anyRec)}日・何か1つ記録した日</div></div>
    <div class="card stat"><div class="label">完全記録の継続</div><div class="value" style="font-size:26px">${streak(fullRec)}<small>日</small></div><div class="sub">最長 ${longest(fullRec)}日・体重＋食事＋睡眠</div></div>
    <div class="card stat"><div class="label">項目別の継続</div><div class="cal-streaks">${[['w', '体重'], ['m', '食事'], ['s', '睡眠']].map(([k, l]) => `<span><i class="dot k-${k}"></i>${l} <b>${streak((d) => has(d)[k])}</b>日</span>`).join('')}</div><div class="sub">筋トレは休養日があるため回数で表示</div></div>
    <div class="card stat"><div class="label">今日の記録</div><div class="cal-streaks">${KINDS.map(([k, l]) => `<span class="${todayHas[k] ? '' : 'muted'}"><i class="dot ${todayHas[k] ? 'k-' + k : 'off'}"></i>${l}${todayHas[k] ? ' ✓' : ''}</span>`).join('')}</div><div class="sub">${KINDS.filter(([k]) => !todayHas[k] && k !== 't').length ? `未記録：${KINDS.filter(([k]) => !todayHas[k] && k !== 't').map((x) => x[1]).join('・')}` : '体重・食事・睡眠は記録済み'}</div></div></div>`);
  c.appendChild(top);

  let ym = params.m && /^\d{4}-\d{2}$/.test(params.m) ? params.m : monthKey(t);
  let sel = params.d || null;
  const cal = h('<div class="card section-gap cal-card"></div>');
  const detail = h('<div class="card section-gap"></div>');
  c.appendChild(cal); c.appendChild(detail);

  const draw = () => {
    const [y, m] = ym.split('-').map(Number);
    const first = new Date(y, m - 1, 1), days = new Date(y, m, 0).getDate();
    const lead = (first.getDay() + 6) % 7; // 月曜始まり
    const monthDates = Array.from({ length: days }, (_, i) => fmtDate(new Date(y, m - 1, i + 1)));
    const past = monthDates.filter((d) => d <= t);
    const cnt = (k) => past.filter((d) => has(d)[k]).length;
    const grades = {}; monthDates.forEach((d) => { grades[d] = gradeOf(d); });
    const gCount = (g) => Object.values(grades).filter((x) => x === g).length;
    const prevM = monthKey(fmtDate(new Date(y, m - 2, 1))), nextM = monthKey(fmtDate(new Date(y, m, 1)));
    cal.innerHTML = `<div class="cal-nav"><button class="icon-btn" data-nav="${prevM}" aria-label="前の月">‹</button><b>${y}年${m}月</b><button class="icon-btn" data-nav="${nextM}" aria-label="次の月" ${nextM > monthKey(t) ? 'disabled' : ''}>›</button></div>
      <div class="cal-grid">${['月', '火', '水', '木', '金', '土', '日'].map((w, i) => `<div class="cal-wd ${i === 5 ? 'sat' : i === 6 ? 'sun' : ''}">${w}</div>`).join('')}
      ${'<div></div>'.repeat(lead)}
      ${monthDates.map((d) => {
        const x = has(d), g = grades[d], fut = d > t;
        return `<button class="cal-day${d === t ? ' today' : ''}${d === sel ? ' sel' : ''}${fut ? ' fut' : ''}" data-d="${d}" ${fut ? 'disabled' : ''}>
          <span class="n">${Number(d.slice(8))}</span>
          <span class="dots">${KINDS.map(([k]) => `<i class="${x[k] ? 'k-' + k : ''}"></i>`).join('')}</span>
          ${g ? `<span class="gr ${G_CLS[g]}">${G_SHORT[g]}</span>` : '<span class="gr"></span>'}</button>`;
      }).join('')}</div>
      <div class="cal-legend">${KINDS.map(([k, l]) => `<span><i class="dot k-${k}"></i>${l}</span>`).join('')}<span class="muted">文字＝トレーナー評価（優・良・要改善・不合格）</span></div>
      <div class="cal-month">${KINDS.map(([k, l]) => `<div><span class="muted small">${l}</span><b>${cnt(k)}<small>/${past.length}日</small></b></div>`).join('')}</div>
      <p class="small muted" style="margin:8px 0 0">評価：優${gCount('excellent')}・良${gCount('good')}・要改善${gCount('improve')}・不合格${gCount('fail')}。記録が少なく判定できない日、確定前の日は空欄です。</p>`;
    cal.querySelectorAll('[data-nav]').forEach((b) => { b.onclick = () => { ym = b.dataset.nav; draw(); }; });
    cal.querySelectorAll('.cal-day:not([disabled])').forEach((b) => { b.onclick = () => { sel = b.dataset.d; draw(); showDay(sel); }; });
  };

  const showDay = (d) => {
    if (!d) { detail.innerHTML = '<p class="muted small" style="margin:0">日付をタップすると、その日の記録と評価を表示します。</p>'; return; }
    const w = (ctx.weightsBy[d] || [])[0];
    const ss = ctx.sessionsBy[d] || [];
    const meals = ctx.mealsBy[d] || [];
    const nut = dayNutrition(meals);
    const rec = ctx.recoveryBy[d];
    const g = gradeOf(d);
    const isToday = d === t;
    const r = (!firstDate || d < firstDate) ? null : evaluateDay(ctx, d, { final: d <= evalDate });
    const exNames = [...new Set(ss.flatMap((s) => (s.entries || []).map((e) => ctx.exMap[e.exerciseId]?.name).filter(Boolean)))];
    const sets = ss.reduce((a, s) => a + (s.entries || []).reduce((b, e) => b + (e.sets || []).filter((x) => Number(x.reps) > 0).length, 0), 0);
    const mins = ss.reduce((a, s) => a + (Number(s.durationMin) || 0), 0);
    const line = (k, label, val, href) => `<div class="kv"><span><i class="dot ${val ? 'k-' + k : 'off'}"></i>${label}</span><span>${val || `<span class="muted">${k === 't' ? 'なし' : '未記録'}</span>`} <a class="small" href="${href}">記録</a></span></div>`;
    detail.innerHTML = `<h2><span>${jpDateFull(d)}${isToday ? '（今日）' : ''}</span>${g ? `<span class="gr-badge ${G_CLS[g]}">評価 ${GRADE_LABEL[g]}</span>` : `<span class="small muted">${r && r.grade === 'na' ? '評価：判定不可（記録不足）' : isToday && d > evalDate ? '評価：集計中' : '評価なし'}</span>`}</h2>
      <div class="kvs">
      ${line('w', '体重', w ? `${w.weight.toFixed(1)}kg` : '', '#body')}
      ${line('t', '筋トレ', ss.length ? `${exNames.length}種目・${sets}セット${mins ? `・${mins}分` : ''}` : '', '#training')}
      ${line('m', '食事', nut ? `${nut.count}件${nut.kcal != null ? `・${Math.round(nut.kcal).toLocaleString()}kcal` : ''}${nut.p != null ? `・P ${Math.round(nut.p)}g` : ''}${nut.estimated ? '（推定含む）' : ''}` : '', '#meals')}
      ${line('s', '夜の睡眠', rec?.sleepMin != null ? `${hm(rec.sleepMin)}${rec.napMin ? `＋仮眠${rec.napMin}分` : ''}` : '', '#recovery')}
      </div>
      ${exNames.length ? `<p class="small muted" style="margin:8px 0 0">種目：${esc(exNames.join('・'))}</p>` : ''}
`;
  };

  draw();
  showDay(sel);
}

