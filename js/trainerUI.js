// 専属トレーナー — データ読み込み・判定履歴の保存・表示部品
import * as db from './db.js';
import { buildContext, evaluateDay, evaluateWeek, textWithout, GRADE_LABEL, STATUS_LABEL, evidenceDate } from './trainer.js';
import { h, esc, today, addDays, jpDate, jpDateFull, weekStart, signed, toast, dayHour } from './util.js';

export async function loadTrainerContext() {
  const [weights, meals, sessions, recovery, measurements, exercises, templates, logs] = await Promise.all(
    ['weights', 'meals', 'sessions', 'recovery', 'measurements', 'exercises', 'mealTemplates', 'trainerLogs'].map((s) => db.getAll(s)));
  const keys = ['trainerSettings', 'nutritionTargets', 'mealDayComplete', 'mealHabitTargets', 'goals', 'profile', 'trainingPlan'];
  const settings = Object.fromEntries(await Promise.all(keys.map(async (k) => [k, await db.getSetting(k, null)])));
  return buildContext({ weights, meals, sessions, recovery, measurements, exercises, templates, logs, settings });
}

// 確定した日の判定を保存（当時の設定値も保存）。設定を後で変えても、その日の判定基準は変わらない。
async function saveLog(ctx, res) {
  if (!res.final) return;
  const prev = ctx.logs[res.date];
  const rec = { id: `day-${res.date}`, date: res.date, kind: 'day', grade: res.grade, settings: prev?.settings || res.settings,
    items: Object.fromEntries(Object.entries(res.items).map(([k, v]) => [k, { status: v.status, value: v.value ?? null, target: v.target ?? null }])),
    safety: res.safety.map((s) => s.code), createdAt: prev?.createdAt };
  if (prev && prev.grade === rec.grade && JSON.stringify(prev.items) === JSON.stringify(rec.items) && JSON.stringify(prev.safety) === JSON.stringify(rec.safety)) return;
  await db.put('trainerLogs', rec);
  ctx.logs[res.date] = rec;
}

// ホームで表示する日：評価確定時刻（初期23時・仕事終わりの仮定）以降、または今日の食事を「記録完了」したら今日。それ以外は昨日（確定）。
export function defaultEvalDate(ctx) {
  const t = today();
  return dayHour() >= ctx.ts.evalHour || ctx.complete[t] ? t : addDays(t, -1);
}

const gradeCls = { excellent: 'green', good: 'blue', improve: 'warn', fail: 'red', na: 'muted', pending: 'muted' };
const stCls = { ok: 'st-ok', min: 'st-min', short: 'st-short', none: 'st-none', pending: 'st-none' };
const hm = (m) => (m == null ? '—' : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}m`);

// compact: ホーム用の要点だけ（評価・安全・次にやること・一言）。4項目の数値と2〜5の詳しい内容はコーチ画面で見る
export async function dailyCard(ctx, date, { compact = false, hide = {} } = {}) {
  const t = today();
  const isToday = date === t;
  const final = !isToday || ctx.complete[t] || dayHour() >= ctx.ts.evalHour;
  const r = evaluateDay(ctx, date, { final });
  await saveLog(ctx, r).catch(() => {});
  const it = r.items;
  // 総合評価は食事・睡眠を含む4項目で決まるため、どちらかを出さない時は評価の文字も出さない
  const part = hide.meal || hide.sleep;
  const txt = part ? textWithout(r, hide) : { ...r.text, safety: r.safety };
  const cell = (label, s, val) => `<div class="tchip ${stCls[s.status] || ''}"><span>${label}</span><b>${val}</b><small>${s.note || STATUS_LABEL[s.status]}</small></div>`;
  const list = (arr, empty) => (arr.length ? `<ul>${arr.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : `<p class="muted small">${empty}</p>`);
  const card = h(`<div class="card trainer span2" id="trainer">
    <div class="row" style="justify-content:space-between;align-items:center">
      <div class="who">トレーナー ／ 毎日の評価</div>
      <div class="seg tday"><button data-d="${addDays(t, -1)}">昨日</button><button data-d="${t}">今日</button></div>
    </div>
    ${part ? '' : `<div class="tgrade"><span class="small muted">${jpDate(date)}の評価${r.final ? '' : '（途中経過）'}</span><b class="${gradeCls[r.grade]}">${GRADE_LABEL[r.grade]}</b></div>`}
    ${compact ? '' : `<div class="tchips">
      ${cell('カロリー', it.kcal, it.kcal.value != null ? Math.round(it.kcal.value).toLocaleString() : '—')}
      ${cell('タンパク質', it.protein, it.protein.value != null ? Math.round(it.protein.value) + 'g' : '—')}
      ${cell('夜の睡眠', it.sleep, hm(it.sleep.value))}
      ${cell('体重記録', it.weight, it.weight.value != null ? it.weight.value.toFixed(1) : '—')}
    </div>`}
    ${it.sleep.napMin && !compact ? `<p class="small muted" style="margin:6px 0 0">仮眠 ${it.sleep.napMin}分・合計 ${hm(it.sleep.total)}（参考。判定は夜の睡眠）</p>` : ''}
    ${txt.safety.length ? `<div class="tsafety"><b>安全を優先</b>${txt.safety.map((s) => `<p>${esc(s.text)}</p>`).join('')}</div>` : ''}
    ${compact ? part ? (txt.good.length ? `<div class="tblock"><h4>良かった点</h4>${list(txt.good.slice(0, 2), '')}</div>` : '') : `<p class="small muted" style="margin:2px 0 0">${gradeNote(r)}</p>` : `<div class="tblock"><h4>1. 今日の評価</h4><p><b class="${gradeCls[r.grade]}">${GRADE_LABEL[r.grade]}</b>　${gradeNote(r)}</p></div>`}
    ${compact ? `${txt.actions.length ? `<div class="tblock"><h4>次にやること</h4>${list(txt.actions.slice(0, 2), '')}</div>` : ''}
    <div class="tblock"><h4>トレーナーからの一言</h4><p class="tone">${esc(txt.one)}</p></div>` : `
    <div class="tblock"><h4>2. 良かった点</h4>${list(r.text.good, '該当なし')}</div>
    <div class="tblock"><h4>3. 不足している点</h4>${list(r.text.short, 'なし')}</div>
    <div class="tblock"><h4>4. 改善すべき行動</h4>${list(r.text.actions, r.grade === 'excellent' ? 'なし。今日の水準を維持する。' : '特になし')}</div>
    <div class="tblock"><h4>5. 明日の目標</h4>${list(r.text.tomorrow, '—')}</div>
    <div class="tblock"><h4>6. トレーナーからの一言</h4><p class="tone">${esc(r.text.one)}</p></div>`}
    <p class="small muted" style="margin:8px 0 0;${compact ? 'display:none' : ''}">${isToday && !r.final ? `今日の分は${ctx.ts.evalHour}時以降、または食事の「記録完了」で確定します（${ctx.ts.evalHour}時は仕事終わりを想定した仮の時刻。設定で変更可）。` : ''}${!ctx.targets ? '栄養目標が未設定のため、カロリーは判定していません（タンパク質は体重×設定g/kgで判定）。' : `カロリー・タンパク質の目標${ctx.targets.estimated ? 'は推定の初期値' : 'は本人設定'}。`}判定は医療的な診断ではありません。</p>
    <div class="motto" ${compact ? 'style="display:none"' : ''}>言い訳より行動。昨日より成長。結果で証明する。</div></div>`);
  card.querySelectorAll('.tday button').forEach((b) => { b.classList.toggle('active', b.dataset.d === date); b.onclick = async () => { const n = await dailyCard(ctx, b.dataset.d, { compact, hide }); n.className = card.className; card.replaceWith(n); }; });
  return card;
}
function gradeNote(r) {
  const it = r.items, n = ['kcal', 'protein', 'sleep', 'weight'];
  if (r.grade === 'pending') return '食事の記録が終わっていないため、まだ確定していません。';
  if (r.grade === 'na') return `基本4項目のうち${n.filter((k) => it[k].status === 'none').length}項目が未記録。判定できません。`;
  const c = (s) => n.filter((k) => it[k].status === s).length;
  return `達成${c('ok')}・最低ライン${c('min')}・不足${c('short')}${c('none') ? `・未記録${c('none')}` : ''}`;
}

// 週次レポート
export function weeklyCard(ctx, wk, { compact = false, onNav = null } = {}) {
  const w = evaluateWeek(ctx, wk);
  const W = w.weight, N = w.nutrition, T = w.training, R = w.recovery;
  const na = '<span class="muted">データ不足のため分析できません</span>';
  const rows = [
    ['7日平均体重', W.avg != null ? `${W.avg.toFixed(2)}kg（${W.n}日分）` : `${na}<br><span class="small muted">記録${W.n}日・4日以上必要</span>`],
    ['前週比', W.diff != null ? `<b class="${W.diff > 0 ? 'green' : 'red'}">${signed(W.diff, 'kg', 2)}</b>（${signed(W.diffPct, '%', 2)}）` : na],
    ['判定ペース', W.judgePace != null ? `${W.lo.toFixed(2)}〜${W.hi.toFixed(2)}kg/週 <span class="badge badge-pred">計算値</span><br><span class="small muted">必要ペース ${W.need.toFixed(2)}kg/週（${W.goal.weight}kg・${jpDateFull(W.goal.date)}まで）${W.capped ? `。上限${w.settings.paceCapKg}kg/週を超えているため上限で判定。目標日の見直しを検討しよう（決めるのは本人）` : ''}</span>` : '<span class="muted">期限つきの目標がありません</span>'],
    ['判定', `<b>${W.pace.label}</b>${W.proposal ? `<br><span class="small">${esc(W.proposal.text)}</span>` : ''}`],
    ['根拠のあるペース（参考）', W.evid ? `${W.evid[0].toFixed(2)}〜${W.evid[1].toFixed(2)}kg/週（体重の0.25〜0.5%）${W.goal ? `<br><span class="small muted">このペースだと${W.goal.weight}kg到達は ${jpDateFull(evidenceDate(W.avg ?? W.evid[1] / 0.005, W.goal.weight, w.wkEnd))}ごろ <span class="badge badge-pred">予測</span></span>` : ''}` : '—'],
    ['平均摂取カロリー', N.days ? `${Math.round(N.kcalAvg ?? 0).toLocaleString()}kcal（${N.days}日分）${N.K ? `・達成 ${N.kcalOkDays}/${N.days}日` : ''}` : '<span class="muted">食事の記録なし</span>'],
    ['平均タンパク質', N.pAvg != null ? `${Math.round(N.pAvg)}g${N.pPerKg ? `（${N.pPerKg.toFixed(1)}g/kg）` : ''}${N.pTarget ? `・達成 ${N.pOkDays}/${N.days}日` : ''}` : '<span class="muted">未記録</span>'],
    ['筋トレ', `${T.days}回${Object.keys(T.parts).length ? `<br><span class="small muted">${Object.entries(T.parts).map(([p, n]) => `${esc(p)}${n}`).join('・')}</span>` : ''}${T.prs ? `・自己ベスト${T.prs}回` : ''}${T.stalled.length ? `<br><span class="small warn">停滞：${T.stalled.map(esc).join('・')}</span>` : ''}`],
    ['平均睡眠（夜）', R.sleepN ? `${hm(R.sleepAvg)}（${R.sleepN}日分）・${w.settings.sleepMinH}時間未満 ${R.sleepShort}日` : '<span class="muted">睡眠の記録なし</span>'],
    ['疲労・筋肉痛（平均）', R.n ? `疲労 ${R.fatigueAvg != null ? R.fatigueAvg.toFixed(1) : '—'}／筋肉痛 ${R.soreAvg != null ? R.soreAvg.toFixed(1) : '—'}（1〜5）` : '<span class="muted">体調の記録なし</span>'],
    ['身体サイズ', w.body ? sizeDiff(w.body) : '<span class="muted">この週の測定なし</span>'],
  ];
  const fc = w.forecast;
  const card = h(`<div class="card trainer ${compact ? '' : 'span2'}">
    <div class="row" style="justify-content:space-between;align-items:center"><div class="who">トレーナー ／ 週次分析</div>
    ${onNav ? '<div class="seg"><button data-n="-1">‹ 前週</button><button data-n="1">次週 ›</button></div>' : ''}</div>
    <div class="tgrade"><span class="small muted">${jpDate(w.wkStart)}〜${jpDate(w.wkEnd)}${w.inProgress ? `（途中・${w.elapsed}日経過）` : ''}</span></div>
    <div class="kvs">${(compact ? rows.slice(0, 4) : rows).map(([k, v]) => `<div class="kv"><span>${k}</span><span style="text-align:right">${v}</span></div>`).join('')}</div>
    <div class="tblock"><h4>良かった点</h4>${w.good.length ? `<ul>${w.good.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">該当なし</p>'}</div>
    <div class="tblock"><h4>改善点</h4>${w.bad.length ? `<ul>${w.bad.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<p class="muted small">なし</p>'}</div>
    <div class="tblock"><h4>来週の具体的な目標</h4><ul>${w.next.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
    ${compact ? '' : `<div class="tblock"><h4>到達予測 <span class="badge badge-pred">予測</span></h4>${fc.ok ? `<p class="small">直近の7日平均の傾き ${signed(fc.perWeek, 'kg/週', 2)}が続いた場合：${fc.list.map((x) => `${x.m}kg ${x.date ? jpDateFull(x.date) : '到達しない（横ばい・減少）'}`).join('／') || '—'}</p>` : `<p class="muted small">7日平均が出せる週が${fc.weeks}週分。3週分たまると予測を出します。</p>`}</div>`}
    ${W.proposal && W.proposal.kcal && N.K ? `<div class="tsafety" style="border-color:var(--blue)"><b>カロリー目標の調整（提案）</b><p>${N.K.toLocaleString()} → ${(N.K + W.proposal.kcal).toLocaleString()}kcal。承認したときだけ変更し、変更前の値は履歴に残します。</p><button class="btn btn-sm btn-primary" data-a="apply">承認して変更</button></div>` : ''}
    ${compact ? '<p class="small" style="margin:8px 0 0"><a href="#analysis">週次分析の全項目を見る →</a></p>' : ''}
  </div>`);
  const ap = card.querySelector('[data-a=apply]');
  if (ap) ap.onclick = async () => {
    const cur = (await db.getSetting('nutritionTargets')) || {};
    const hist = (await db.getSetting('nutritionTargetsHistory')) || [];
    hist.push({ at: new Date().toISOString(), before: cur, reason: `週次分析 ${w.wkStart}〜${w.wkEnd}：${W.pace.label}` });
    await db.setSetting('nutritionTargetsHistory', hist);
    await db.setSetting('nutritionTargets', { ...cur, kcal: (cur.kcal || N.K) + W.proposal.kcal });
    toast('カロリー目標を変更しました'); ap.disabled = true; ap.textContent = '変更済み';
  };
  if (onNav) card.querySelectorAll('[data-n]').forEach((b) => { const nwk = addDays(wk, 7 * Number(b.dataset.n)); b.disabled = nwk > weekStart(today()); b.onclick = () => onNav(nwk); });
  return card;
}
function sizeDiff({ cur, prev }) {
  const keys = [['chest', '胸囲'], ['waist', 'ウエスト'], ['armR', '上腕右'], ['armL', '上腕左'], ['thighR', '太もも右'], ['thighL', '太もも左']];
  const parts = keys.filter(([k]) => cur[k] != null).map(([k, l]) => `${l} ${cur[k]}cm${prev && prev[k] != null ? `（${signed(cur[k] - prev[k], '', 1)}）` : ''}`);
  return parts.length ? `<span class="small">${parts.join('・')}</span>${prev ? '' : '<br><span class="small muted">比較する前回の測定なし</span>'}` : '<span class="muted">—</span>';
}
