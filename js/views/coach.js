// 専属トレーナー専用画面（下部ナビ「コーチ」）：今日の評価・筋トレ指導・評価の履歴（週次分析は成長・進捗の画面）
import * as db from '../db.js';
import { BODY_PARTS, lastRecord, suggestNext, setRpe, rirText, withPlanItem } from '../data.js';
import { h, esc, today, addDays, jpDate, daysBetween, dayOf, dayTime } from '../util.js';
import { evaluateDay, trainingOfDay, settingsFor, GRADE_LABEL } from '../trainer.js';
import { loadTrainerContext, dailyCard } from '../trainerUI.js';
import { answer, looksLikeQuestion, QUICK_GROUPS, GREETING, CHAT_KEY, CHAT_MAX, proactive } from '../coachChat.js';
import { planItem } from '../plan.js';
import { extractRecords, saveRecords } from '../chatRecords.js';

const gradeCls = { excellent: 'green', good: 'blue', improve: 'warn', fail: 'red', na: 'muted', pending: 'muted' };
const ST = { up: ['伸びた', 'green'], pr: ['自己ベスト', 'green'], same: ['維持', ''], down: ['後退', 'red'], mixed: ['重量↓回数↑', 'warn'], first: ['初回', 'muted'] };

export async function renderCoach(c, params = {}) {
  // 「相談」（チャット）と「評価」の切り替え。最後に開いた方を覚える（初回は相談）
  const tab = params.tab === 'chat' || params.tab === 'eval' ? params.tab : params.date ? 'eval' : await db.getSetting('coachTab', 'chat');
  if (params.tab) db.setSetting('coachTab', tab);
  const seg = h(`<div class="seg coach-tabs"><button data-t="chat" class="${tab === 'chat' ? 'active' : ''}">相談</button><button data-t="eval" class="${tab === 'eval' ? 'active' : ''}">評価</button></div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = async () => { if (b.dataset.t === tab) return; await db.setSetting('coachTab', b.dataset.t); location.hash = `#coach?tab=${b.dataset.t}`; }; });
  if (tab === 'chat') {
    c.appendChild(h(`<div class="page-head"><div><h1>コーチに相談</h1><p>答えは記録とルールから出します（AIではありません）</p></div></div>`)).appendChild(seg);
    return renderChat(c);
  }
  const ctx = await loadTrainerContext();
  const t = today();
  c.appendChild(h(`<div class="page-head"><div><h1>専属トレーナー</h1><p>記録された実績だけで判定。未記録は未記録として扱います</p></div></div>`)).appendChild(seg);

  // 1. 毎日の評価（履歴から選んだ日も表示）
  const dayHolder = h('<div></div>');
  c.appendChild(dayHolder);
  const showDay = async (d) => {
    const card = await dailyCard(ctx, d);
    if (d !== t && d !== addDays(t, -1)) card.querySelector('.tday')?.insertAdjacentHTML('afterbegin', `<button class="active">${jpDate(d)}</button>`);
    dayHolder.replaceChildren(card);
  };
  await showDay(params.date && params.date <= t ? params.date : t);

  // 2. 筋トレ指導
  c.appendChild(trainingCoach(ctx, t));

  // 3. 週次分析は「成長・進捗」の画面に一本化
  c.appendChild(h('<a class="card section-gap link-card" href="#analysis"><b>週次分析・来週の目標</b><span class="hd-go">›</span></a>'));

  // 4. 評価の履歴
  c.appendChild(historyCard(ctx, t, async (d) => { await showDay(d); dayHolder.scrollIntoView({ behavior: 'smooth', block: 'start' }); }));
}

function trainingCoach(ctx, t) {
  const dates = ctx.sessions.map((s) => s.date).filter((d) => d <= t).sort();
  const lastDate = dates[dates.length - 1] || null;
  const card = h(`<div class="card trainer section-gap"><div class="who">トレーナー ／ 筋トレ指導</div><div class="tc-body"></div></div>`);
  const body = card.querySelector('.tc-body');
  if (!lastDate) { body.innerHTML = '<p class="muted">筋トレの記録がまだありません。最初の1回を記録すると、前回比較・次回の目安・部位の回復状況をここに出します。</p><a class="btn btn-sm btn-primary" href="#training?new=1">＋ トレーニングを記録</a>'; return card; }
  const tr = trainingOfDay(ctx, lastDate, settingsFor(ctx, lastDate));
  const rows = tr.entries.map((e) => {
    const [lbl, cls] = ST[e.status] || ['—', ''];
    const ex = ctx.exMap[e.exerciseId];
    const sug = suggestNext(lastRecord(ctx.sessions, e.exerciseId), withPlanItem(ex, planItem(ctx.plan, e.exerciseId)), { failureOk: !!ctx.plan && ctx.plan.intensity !== 'rir' });
    const sess = (ctx.sessionsBy[lastDate] || []).flatMap((s) => s.entries || []).find((x) => x.exerciseId === e.exerciseId);
    const rpes = (sess?.sets || []).map(setRpe).filter((x) => x != null);
    return `<div class="tc-row"><div class="row" style="justify-content:space-between;gap:6px"><b>${esc(e.name)}</b><span class="badge ${cls}">${lbl}${e.stall ? '・停滞' : ''}</span></div>
      <div class="small">今回 ${e.cur.topW ? e.cur.topW + 'kg' : '自重'} 合計${e.cur.reps}回${rpes.length ? `・余力 最小${rirText(10 - Math.max(...rpes))}` : ''}${e.prev ? `<span class="muted">／前回 ${e.prev.topW ? e.prev.topW + 'kg' : '自重'} 合計${e.prev.reps}回（${jpDate(e.prev.date)}）</span>` : ''}</div>
      ${sug ? `<div class="small">次回の目安 <span class="badge badge-pred">提案</span> <span class="blue">${esc(sug.text)}</span></div>` : ''}</div>`;
  }).join('');
  // 部位ごとの回復状況（最後に鍛えた日・今日の筋肉痛）
  const lastPart = {};
  for (const s of ctx.sessions) for (const e of s.entries || []) { const p = ctx.exMap[e.exerciseId]?.part; if (p && s.date <= t && (!lastPart[p] || s.date > lastPart[p])) lastPart[p] = s.date; }
  const rec = ctx.recoveryBy[t];
  const soreParts = rec && rec.soreness >= 3 ? rec.soreParts || [] : [];
  const pains = rec?.pain ? rec.painParts || [] : [];
  const chips = BODY_PARTS.filter((p) => p !== '全身').map((p) => {
    const d = lastPart[p] ? daysBetween(lastPart[p], t) : null;
    let st = d === null ? ['未実施', 'st-none'] : d < 2 ? ['回復中', 'st-short'] : d <= 3 ? ['回復済み', 'st-ok'] : ['間隔あき', 'st-min'];
    if (soreParts.includes(p)) st = ['筋肉痛', 'st-short'];
    if (pains.includes(p)) st = ['痛み・中止', 'st-short'];
    return `<div class="tchip ${st[1]}"><span>${p}</span><b>${d === null ? '—' : d === 0 ? '今日' : `${d}日前`}</b><small>${st[0]}</small></div>`;
  }).join('');
  const days30 = new Set(ctx.sessions.filter((s) => s.date > addDays(t, -28) && s.date <= t).map((s) => s.date)).size;
  body.innerHTML = `<p class="small muted" style="margin:0 0 6px">直近のトレーニング：${jpDate(lastDate)}（${daysBetween(lastDate, t) === 0 ? '今日' : `${daysBetween(lastDate, t)}日前`}）・直近4週 ${days30}回（週${(days30 / 4).toFixed(1)}回）</p>
    ${rows}
    <h4 style="margin:12px 0 6px">部位別の回復状況</h4><div class="tchips tc-parts">${chips}</div>
    <p class="small muted" style="margin:6px 0 0">目安：同じ部位は48〜72時間空ける（推測値）。筋肉痛・痛みは今日の「回復・体調」の記録を反映します。</p>`;
  return card;
}

function historyCard(ctx, t, onPick) {
  // 最初の記録日から昨日まで（最大28日）。保存済みの判定はその内容、未保存の日はその日の記録から計算
  const firsts = [ctx.weights[0]?.date, ctx.sessions[0]?.date, Object.keys(ctx.mealsBy).sort()[0], Object.keys(ctx.recoveryBy).sort()[0]].filter(Boolean).sort();
  const start = firsts[0];
  const card = h(`<div class="card section-gap"><h2><span>評価の履歴</span><span class="small muted">タップでその日の評価を表示</span></h2><div class="hist-grid"></div><div class="hist-sum small muted"></div></div>`);
  const grid = card.querySelector('.hist-grid');
  if (!start) { grid.innerHTML = '<div class="empty">記録がまだありません</div>'; return card; }
  const days = [];
  for (let d = addDays(t, -1); d >= start && days.length < 28; d = addDays(d, -1)) days.push(d);
  const count = {};
  for (const d of days) {
    const log = ctx.logs[d];
    const grade = log ? log.grade : evaluateDay(ctx, d, { final: true }).grade;
    count[grade] = (count[grade] || 0) + 1;
    const el = h(`<button class="hist-day"><span>${jpDate(d)}</span><b class="${gradeCls[grade]}">${GRADE_LABEL[grade]}</b></button>`);
    el.onclick = () => onPick(d);
    grid.appendChild(el);
  }
  card.querySelector('.hist-sum').innerHTML = `${days.length}日分：${['excellent', 'good', 'improve', 'fail', 'na'].filter((g) => count[g]).map((g) => `${GRADE_LABEL[g]} ${count[g]}日`).join('・')}。「判定不可」は基本4項目（カロリー・タンパク質・睡眠・体重）のうち2つ以上が未記録の日です。`;
  return card;
}

// ================= 相談（チャット） =================
const hhmm = dayTime;
// v0.7.0の「記録の続きへ」（新規記録画面）は、今日の記録（筋トレ画面の一番上）へ飛ばす
const linkOf = (l) => (l && l.label === '記録の続きへ' ? { href: '#training', label: '今日の記録を開く' } : l);
const bubbleHtml = (m0) => { const m = { ...m0, link: linkOf(m0.link) };
  if (m.suggest) return `<div class="msg coach msg-sugwrap"><span class="msg-av-sp"></span><div class="msg-sug">${m.suggest.map((t) => `<button type="button" class="chip" data-s="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`;
  return `<div class="msg ${m.role === 'me' ? 'me' : 'coach'}">${m.role === 'me' ? '' : '<img class="msg-av" src="icons/icon-192-v2.png" alt="">'}
  <div class="msg-b">${esc(m.text).replace(/\n/g, '<br>')}${m.link ? `<a class="msg-link" href="${esc(m.link.href)}">${esc(m.link.label)} ›</a>` : ''}${m.confirm ? (m.confirm.status === 'pending' ? `<div class="msg-actions"><button type="button" class="btn btn-sm btn-primary" data-c="yes" data-id="${esc(m.id)}">登録する</button><button type="button" class="btn btn-sm" data-c="no" data-id="${esc(m.id)}">登録しない</button></div>` : `<div class="msg-state small ${m.confirm.status === 'saved' ? 'green' : 'muted'}">${m.confirm.status === 'saved' ? '✓ 登録済み' : '登録しなかった'}</div>`) : ''}</div><span class="msg-t">${hhmm(m.at)}</span></div>`; };

async function renderChat(c) {
  let log = await db.getSetting(CHAT_KEY, []);
  const wrap = h(`<div class="chat section-gap">
    <div class="chat-log"></div>
    <div class="chat-compose">
      <div class="chat-cats">${QUICK_GROUPS.map((g, i) => `<button type="button" class="chip ${i === 0 ? 'active' : ''}" data-g="${i}">${esc(g.label)}</button>`).join('')}</div>
      <div class="chat-quick"></div>
      <form class="chat-form"><input name="q" type="text" enterkeyhint="send" autocomplete="off" placeholder="コーチに質問する" maxlength="200"><button class="chat-send" aria-label="送信"><svg viewBox="0 0 24 24"><path d="M4 12l16-8-6 16-2.5-6.5z"/></svg></button></form>
    </div>
    <p class="small muted chat-foot">会話は最新${CHAT_MAX}件を保存。履歴はマイページから消せます。</p></div>`);
  c.appendChild(wrap);
  const box = wrap.querySelector('.chat-log');
  let lastDay = null;
  const append = (m) => {
    const d = dayOf(m.at);
    if (d !== lastDay) { box.insertAdjacentHTML('beforeend', `<div class="chat-day"><span>${d === today() ? '今日' : jpDate(d)}</span></div>`); lastDay = d; }
    box.insertAdjacentHTML('beforeend', bubbleHtml(m));
  };
  const toBottom = (smooth = true) => requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: smooth ? 'smooth' : 'auto' }));
  // 開いている間に他の端末から届いた会話を消さないよう、保存済みの分と合わせてから保存する
  const save = async () => {
    const idOf = (m) => m.id || `${m.role}|${m.at}|${m.text}`, have = new Set(log.map(idOf));
    const extra = (await db.getSetting(CHAT_KEY, [])).filter((m) => !have.has(idOf(m)) && (log.length < CHAT_MAX || m.at > log[0].at));
    const all = extra.length ? [...log, ...extra].sort((a, b) => String(a.at).localeCompare(String(b.at))) : log;
    await db.setSetting(CHAT_KEY, all.slice(-CHAT_MAX));
  };
  const draw = () => {
    box.innerHTML = ''; lastDay = null;
    if (!log.length) GREETING.forEach((g) => append({ role: 'coach', ...g, at: new Date().toISOString() }));
    log.forEach(append);
  };
  draw();
  // 開いた時は一番新しい発言（一番下）を見せる。画面に載る前・アイコン読み込み後でもずれないよう数回合わせる（自分で動かしたらやめる）
  let moved = false;
  const stop = () => { moved = true; };
  ['touchstart', 'wheel'].forEach((ev) => window.addEventListener(ev, stop, { once: true, passive: true }));
  const jump = () => { if (!moved && wrap.isConnected) window.scrollTo(0, document.documentElement.scrollHeight); };
  let tries = 0;
  const first = () => { if (!wrap.isConnected && tries++ < 60) { requestAnimationFrame(first); return; } jump(); };
  requestAnimationFrame(first);
  [100, 300, 700].forEach((ms) => setTimeout(jump, ms));
  box.querySelectorAll('img').forEach((im) => { if (!im.complete) im.addEventListener('load', jump, { once: true }); });

  let busy = false;
  const ask = async (q) => {
    q = q.trim();
    if (!q || busy) return;
    busy = true;
    if (!log.length) { log.push(...GREETING.map((g) => ({ role: 'coach', ...g, at: new Date().toISOString() }))); }
    const me = { role: 'me', text: q, at: new Date().toISOString() };
    log.push(me); append(me); toBottom();
    // 報告が含まれていれば、記録の候補を出して確認を待つ（自動では登録しない）
    let ext = null;
    try { ext = await extractRecords(q); } catch (e) { console.error(e); }
    const pending = ext ? ext.items.filter((x) => !x.blocked) : [];
    const blockedNotes = ext ? [...ext.items.filter((x) => x.blocked).map((x) => `・${x.label}：${x.note}`), ...ext.notes.map((x) => `・${x}`)] : [];
    if (pending.length) {
      await coachSay([{ text: `この内容を記録に登録するか？\n${pending.map((x) => '・' + x.label).join('\n')}${blockedNotes.length ? `\n\n登録しないもの：\n${blockedNotes.join('\n')}` : ''}` }], { confirm: { status: 'pending', items: pending, q, domain: ext.domain } });
      await save(); busy = false; return;
    }
    if (blockedNotes.length) await coachSay([{ text: `登録するには情報が足りない：\n${blockedNotes.join('\n')}` }]);
    await reply(q);
    await save();
    busy = false;
  };
  const typing = h('<div class="msg coach typing"><img class="msg-av" src="icons/icon-192-v2.png" alt=""><div class="msg-b"><i></i><i></i><i></i></div></div>');
  const coachSay = async (res, extra = {}) => {
    for (let i = 0; i < res.length; i++) {
      const b = res[i];
      box.appendChild(typing); toBottom();
      await new Promise((r) => setTimeout(r, b.suggest ? 150 : 380 + Math.min(700, b.text.length * 6)));
      typing.remove();
      const m = { id: db.uid(), role: 'coach', text: b.text, ...(b.link ? { link: b.link } : {}), ...(b.suggest ? { suggest: b.suggest } : {}), at: new Date().toISOString(), ...(i === res.length - 1 ? extra : {}) };
      log.push(m); append(m); toBottom();
    }
  };
  const reply = async (q, opts) => {
    let res;
    try { res = await answer(q, opts); } catch (e) { console.error(e); res = [{ text: `記録の読み込みでエラーが出た（${e.message}）。画面を開き直してもう一度聞け。` }]; }
    await coachSay(res);
  };
  box.addEventListener('click', async (e) => {
    const sb = e.target.closest('[data-s]');
    if (sb) { ask(sb.dataset.s); return; }
    const b = e.target.closest('[data-c]');
    if (!b || busy) return;
    const m = log.find((x) => x.id === b.dataset.id);
    if (!m || m.confirm?.status !== 'pending') return;
    busy = true;
    const yes = b.dataset.c === 'yes';
    m.confirm.status = yes ? 'saved' : 'skipped';
    b.closest('.msg').outerHTML = bubbleHtml(m);
    let msg;
    if (yes) {
      try { const done = await saveRecords(m.confirm.items); msg = done.length ? `登録した。記録した分だけ判断が正確になる。ちゃんと報告できているのは強みだ。\n${done.map((x) => '・' + x).join('\n')}` : '登録できるものがなかった。'; }
      catch (err) { console.error(err); m.confirm.status = 'pending'; msg = `登録に失敗した（${err.message}）。もう一度押すか、各画面から記録しろ。`; }
    } else msg = '登録しなかった。記録していないことは判断に使わない。';
    await coachSay([{ text: msg }]);
    if (yes || looksLikeQuestion(m.confirm.q)) await reply(m.confirm.q, { fallback: yes ? m.confirm.domain : null });
    await save();
    busy = false;
    if (m.confirm.status === 'pending') draw();
  });
  const form = wrap.querySelector('.chat-form');
  form.onsubmit = (e) => { e.preventDefault(); const v = form.q.value; form.q.value = ''; ask(v); };
  const quickBox = wrap.querySelector('.chat-quick');
  const showGroup = async (gi) => {
    wrap.querySelectorAll('[data-g]').forEach((b) => b.classList.toggle('active', Number(b.dataset.g) === gi));
    quickBox.innerHTML = QUICK_GROUPS[gi].qs.map((q) => `<button type="button" class="chip" data-qq="${esc(q)}">${esc(q)}</button>`).join('');
    quickBox.querySelectorAll('[data-qq]').forEach((b) => { b.onclick = () => ask(b.dataset.qq); });
    await db.setSetting('coachQuickGroup', gi);
  };
  wrap.querySelectorAll('[data-g]').forEach((b) => { b.onclick = () => showGroup(Number(b.dataset.g)); });
  showGroup(Math.min(QUICK_GROUPS.length - 1, Number(await db.getSetting('coachQuickGroup', 0)) || 0));
  // 先回りの提案：1日1回、記録から直したいことが見つかった時だけ
  if ((await db.getSetting('coachProactiveDate', null)) !== today()) {
    try {
      const res = await proactive();
      await db.setSetting('coachProactiveDate', today());
      if (res.length && !busy) { busy = true; if (!log.length) log.push(...GREETING.map((g) => ({ role: 'coach', ...g, at: new Date().toISOString() }))); draw(); await coachSay(res); await save(); busy = false; }
    } catch (e) { console.error(e); busy = false; }
  }

}
