// 自己投資 — カレンダー連携（Taska → Appleカレンダー → 自己投資）の画面
// 同期ボタン（マイページ）、連携の設定（#calendar、マイページから開く）、活動の集計・履歴（時間管理「記録」）、
// 生活管理・事業・学習・筋トレに出す参考カード。予定の表示は js/agenda.js と schedule.js。
// カレンダーの記録は「参考」として別に表示し、各画面の実績の合計には足さない（二重計上しない）。
import { h, esc, today, addDays, jpDate, toast, modal, dayOf, dayClock, dayStamp } from '../util.js';
import { getSetting } from '../db.js';
import { CATS, CAL_TYPES, STATUS_LABEL, catOf, getPrefs, savePrefs, parseInput, preview, importParsed, loadEvents, summarize, periodOf, isStale, setManual, newToken, testInbox, pullInbox, isTaskaDoneLog, diagVerdict, diagOf, saveDiag } from '../calendarSync.js';

const hm = (min) => (min >= 60 ? `${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}` : `${min}分`);
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const syncLabel = (iso) => (iso ? dayStamp(iso) : '未同期');
const badge = (st, auto) => (st === 'done' && auto ? '<span class="badge badge-real">完了（自動）</span>' : st === 'done' ? '<span class="badge badge-real">実績</span>' : st === 'past' ? '<span class="badge badge-todo">予定・時刻経過</span>' : '<span class="badge badge-est">予定</span>');
const catDot = (id) => { const c = catOf(id); return `<span style="color:${c[2]}">●</span> ${esc(c[1])}`; };
// 表示用の時刻。23:59 は 24:00 の意味で入れている時刻、0:00〜4:59 は 24:00〜28:59（表示だけ変える）
const clock = (t, end = false) => (t === '23:59' ? '24:00' : dayClock(t, end));
// 届いた日時（2026-12-28T01:00）→ 2026-12-27 25:00。リマインダーの 0:00 は「その日のうち」の意味なので日付を動かさない
const stamp = (s) => (s.length <= 10 ? s : s.slice(11, 16) === '00:00' ? `${s.slice(0, 10)} 24:00` : `${dayOf(s)} ${clock(s.slice(11, 16))}`);
const whenLabel = (x) => (x.all_day ? '終日' : `${clock(x.time)}${x.end && x.end.length > 10 && x.end > x.start ? `〜${clock(x.end.slice(11, 16), true)}` : ''}`);

function style() {
  if (document.getElementById('cal-style')) return;
  document.head.appendChild(h(`<style id="cal-style">
  .cal-stats { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:8px; margin:4px 0 10px; }
  .cal-stats div { background:var(--glass-deep); border:1px solid var(--border); border-radius:12px; padding:10px; min-width:0; }
  .cal-stats span { display:block; font-size:12px; color:var(--muted); }
  .cal-stats b { font-size:22px; font-variant-numeric:tabular-nums; } .cal-stats small { color:var(--muted); font-size:12px; margin-left:2px; }
  .cal-tbl { width:100%; border-collapse:collapse; font-size:14px; } .cal-tbl th, .cal-tbl td { padding:7px 4px; border-bottom:1px solid rgba(120,189,232,.15); text-align:right; white-space:nowrap; }
  .cal-tbl th:first-child, .cal-tbl td:first-child { text-align:left; } .cal-tbl th { color:var(--muted); font-weight:600; font-size:12px; }
  .cs-day { font-size:12px; color:var(--muted); margin:12px 0 2px; font-weight:700; }
  .cal-filter { display:grid; grid-template-columns:minmax(0,2fr) minmax(0,1fr) minmax(0,1fr); gap:8px; margin-bottom:6px; }
  .cal-guide ol { padding-left:20px; margin:6px 0; } .cal-guide li { margin:6px 0; line-height:1.6; } .cal-guide code { background:var(--glass-deep); padding:1px 5px; border-radius:6px; }
  .cal-banner { border-color:rgba(243,185,95,.5); }
  @media (max-width:520px){ .cal-filter { grid-template-columns:1fr 1fr; } .cal-filter input { grid-column:1 / -1; } }
  </style>`));
}

// ---------- 取り込み（コピー・貼り付け・ファイル） ----------
async function readClipboard() {
  try { if (navigator.clipboard?.readText) return await navigator.clipboard.readText(); } catch (_) { /* 許可されなかった時は貼り付け欄へ */ }
  return null;
}
export async function syncFromClipboard() {
  const text = await readClipboard();
  if (text === null) return pasteDialog('コピーした内容を読み取れませんでした。下の欄を長押しして「ペースト」してください。');
  return runImport(text, 'shortcut');
}
async function pasteDialog(note = '') {
  const body = h(`<div>${note ? `<p class="small muted">${esc(note)}</p>` : ''}<div class="field"><label>ショートカットでコピーした内容</label><textarea name="t" rows="8" placeholder="ここを長押しして「ペースト」"></textarea></div></div>`);
  const r = await modal({ title: 'カレンダーの内容を貼り付け', body, actions: [{ label: 'キャンセル', value: null }, { label: '確認へ', cls: 'btn-primary', onClick: () => true, value: 'ok' }] });
  if (r !== 'ok') return false;
  return runImport(body.querySelector('[name=t]').value, 'shortcut');
}
async function fileDialog() {
  const inp = h('<input type="file" accept=".ics,.json,.txt,text/calendar,application/json,text/plain" style="display:none">');
  document.body.appendChild(inp);
  return new Promise((resolve) => {
    inp.onchange = async () => { const f = inp.files[0]; inp.remove(); if (!f) return resolve(false); const text = await f.text(); resolve(runImport(text, /\.ics$/i.test(f.name) ? 'ics' : 'shortcut', f.name.replace(/\.[^.]+$/, ''))); };
    inp.click();
  });
}
async function runImport(text, source, fileCal = null) {
  if (!text || !text.trim()) { toast('内容が空です。ショートカットを実行してから取り込んでください', 'err'); return false; }
  const parsed = parseInput(text, source === 'ics' ? fileCal : null);
  try { await saveDiag(diagOf({ at: new Date().toISOString(), text }, parsed)); } catch (_) { /* 診断は保存できなくても取り込みは続ける */ }
  if (!parsed.items.length) {
    await modal({ title: '取り込める予定がありません', body: `<p class="muted">タスク名と開始日時が読み取れる予定が見つかりませんでした${parsed.skipped ? `（読み取れなかった項目 ${parsed.skipped}件）` : ''}。ショートカットの「辞書」のキー（title・start など）、値が「繰り返し項目」のままになっていないかを確認してください。</p>`, actions: [{ label: '閉じる', value: true }] });
    return false;
  }
  const pv = await preview(parsed);
  const body = `<div class="kv"><span>読み取った予定</span><span>${pv.total}件${pv.dup ? `（同じ予定の重複 ${pv.dup}件は1件に）` : ''}</span></div>
    <div class="kv"><span>期間</span><span>${jpDate(pv.from)}〜${jpDate(pv.to)}</span></div>
    <div class="kv"><span>カレンダー</span><span>${pv.calendars.map(esc).join('、')}</span></div>
    <div class="kv"><span>新しく追加</span><span>${pv.add}件</span></div><div class="kv"><span>変更を反映</span><span>${pv.upd}件</span></div>
    <div class="kv"><span>変更なし</span><span>${pv.same}件</span></div><div class="kv"><span>カレンダーから消えた予定</span><span>${pv.removed}件</span></div>
    ${parsed.skipped ? `<p class="small muted">タスク名か開始日時が無い ${parsed.skipped}件は取り込みません。</p>` : ''}
    <p class="small muted" style="margin:8px 0 0">カレンダーやTaskaの元のデータは変更しません。消えた予定は、この期間・このカレンダーで今回見つからなかったものです（記録は消さずに「削除済み」の印を付けます）。</p>`;
  const ok = await modal({ title: '取り込みの確認', body, actions: [{ label: 'キャンセル', value: false }, { label: '取り込む', cls: 'btn-primary', value: true }] });
  if (!ok) return false;
  const res = await importParsed(parsed, source);
  toast(`取り込みました（${res.saved}件${res.removed ? `・削除の反映 ${res.removed}件` : ''}）`);
  rerender();
  return true;
}

// ---------- 1つのボタンで同期（マイページ・連携の設定で共通） ----------
// ボタン＝iPhoneのショートカットを開く（Taskaの内容を受信APIへ送る）→ このアプリに戻ると受け取って取り込む。
// 送信から受け取れるまで少し間があくことがあるため、押してから約2分は数秒おきに受信を確認する。
export const DEFAULT_SHORTCUT = 'Taska送信';
const WAIT_KEY = 'calSyncWait', WAIT_MS = 120 * 1000;
const waitStart = () => { try { return Number(localStorage.getItem(WAIT_KEY)) || 0; } catch (_) { return 0; } };
const setWait = (v) => { try { if (v) localStorage.setItem(WAIT_KEY, String(v)); else localStorage.removeItem(WAIT_KEY); } catch (_) { /* 保存できなくても続ける */ } };
const appleDevice = () => /iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent);
let watching = false;
const say = (text) => document.querySelectorAll('.sync-msg').forEach((el) => { el.textContent = text; });
export async function watchSync() {
  const since = waitStart();
  if (watching || !since) return;
  if (Date.now() - since > WAIT_MS) { setWait(0); return; }
  watching = true;
  try {
    while (Date.now() - since < WAIT_MS) {
      say('Taskaからの受信を待っています…');
      if (document.visibilityState === 'visible') {
        const st = await pullInbox({ force: true });
        const p = await getPrefs();
        // 起動時・復帰時の自動受信が先に受け取った場合も、同期できたものとして扱う
        if (p.lastSyncAt && new Date(p.lastSyncAt).getTime() >= since) { toast('Taskaと同期しました'); rerender(); return; }
        if (st && !st.ok) { toast(st.message, 'err'); rerender(); return; }
      }
      await new Promise((r) => setTimeout(r, 4000));
    }
    say(`まだ届いていません。ショートカット「${(await getPrefs()).shortcut || DEFAULT_SHORTCUT}」が最後まで動いたか確認して、もう一度押してください。`);
  } finally { watching = false; setWait(0); }
}
export async function syncCard({ link = false } = {}) {
  const [{ list, prefs }, diag] = await Promise.all([loadEvents(), getSetting('calSyncDiag', [])]);
  const ready = !!(prefs.inbox?.url && prefs.inbox?.token);
  const vd = diag?.[0] ? diagVerdict(diag[0]) : null;
  const n = list.filter((x) => x.status !== 'done' && x.date >= today()).length;
  const name = prefs.shortcut || DEFAULT_SHORTCUT;
  const card = h(`<div class="card full sync-card"><h2><span>カレンダー連携（Taska）</span><span class="badge ${ready ? 'badge-real' : 'badge-todo'}">${ready ? '設定済み' : '未設定'}</span></h2>
    <div class="kv"><span>最終同期</span><span ${isStale(prefs) && prefs.lastSyncAt ? 'style="color:var(--warn)"' : ''}>${esc(syncLabel(prefs.lastSyncAt))}</span></div>
    ${prefs.lastSyncAt ? `<div class="kv"><span>今日以降の予定・タスク</span><span>${n}件</span></div>` : ''}
    ${vd && !vd.ok ? `<p class="small" style="margin:8px 0 0;color:var(--warn)">${esc(vd.text)}</p>` : ''}
    ${ready ? `<a class="btn btn-primary btn-block sync-btn" ${appleDevice() ? `href="shortcuts://run-shortcut?name=${encodeURIComponent(name)}"` : 'role="button" tabindex="0"'}>Taskaと同期する</a>` : '<a class="btn btn-primary btn-block sync-btn" href="#calendar">連携を設定する</a>'}
    <p class="small muted sync-msg" style="margin:8px 0 0">${ready ? 'ショートカットが開きます。終わったらこのアプリに戻ると、自動で取り込みます。' : 'このアプリに受信APIのURLと合言葉を入れると、ボタン1つで同期できます。'}</p>
    ${link && ready ? '<a class="small" href="#calendar" style="display:inline-block;margin-top:8px">詳しい設定 ›</a>' : ''}</div>`);
  if (ready) card.querySelector('.sync-btn').onclick = () => { setWait(Date.now()); watchSync(); };
  return card;
}

// ---------- 連携の設定（#calendar） ----------
export async function renderCalendar(c, params = {}) {
  style();
  const { list, prefs, removedCount } = await loadEvents();
  const diag = (await getSetting('calSyncDiag', [])) || [];
  const vd = diagVerdict(diag[0]);
  const ready = !!(prefs.inbox?.url && prefs.inbox?.token);
  c.appendChild(h('<div class="page-head"><div><a class="small" href="#settings">‹ マイページ</a><h1>カレンダー連携</h1></div></div>'));
  const g = h('<div class="sched-stack"></div>');
  c.appendChild(g);
  g.appendChild(await syncCard());
  const fold = (title, open) => { const el = h(`<details class="cal-fold" ${open ? 'open' : ''}><summary>${title}</summary><div class="sched-stack"></div></details>`); g.appendChild(el); return el.lastElementChild; };

  const setup = fold('接続とショートカット', !ready);
  const sc = h(`<div class="card full"><h2><span>同期ボタンで動かすショートカット</span></h2><div class="field" style="margin:0"><label>ショートカットの名前（iPhoneの「ショートカット」と同じ文字）</label><input data-a="name" value="${esc(prefs.shortcut || DEFAULT_SHORTCUT)}" maxlength="60"></div></div>`);
  sc.querySelector('[data-a=name]').onchange = async (e) => { const p = await getPrefs(); p.shortcut = e.target.value.trim() || DEFAULT_SHORTCUT; await savePrefs(p); toast('保存しました'); rerender(); };
  setup.appendChild(sc);
  setup.appendChild(inboxCard(prefs));
  setup.appendChild(guideCard());
  const man = h(`<div class="card full"><h2><span>手動で取り込む</span></h2><p class="small muted" style="margin:0 0 10px">自動同期を使わない時に、コピーした内容やファイルから取り込みます。</p>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" data-a="clip">コピーした内容</button><button class="btn" data-a="paste">貼り付け</button><button class="btn" data-a="file">ファイル（.ics）</button></div></div>`);
  man.querySelector('[data-a=clip]').onclick = syncFromClipboard;
  man.querySelector('[data-a=paste]').onclick = () => pasteDialog();
  man.querySelector('[data-a=file]').onclick = fileDialog;
  setup.appendChild(man);

  {
    const g = fold('分類とカレンダーの設定', false);
    // カレンダーごとの設定
    const calNames = Object.keys(prefs.calendars);
    if (calNames.length) {
      const cc = h(`<div class="card"><h2><span>カレンダーの設定</span></h2><div data-l></div>
        <p class="small muted" style="margin:8px 0 0">「完了タスク」のカレンダーは、時刻が過ぎた予定を実績として扱います（未来の分は予定のまま）。Taskaの終了時刻は実際の作業時間とは限らないため、作業時間への使用は初期設定でオフです。</p></div>`);
      const L = cc.querySelector('[data-l]');
      for (const name of calNames) {
        const c = prefs.calendars[name];
        const n = list.filter((x) => x.calendar === name).length;
        const el = h(`<div style="padding:8px 0;border-bottom:1px solid rgba(120,189,232,.15)"><div class="t" style="font-weight:600;margin-bottom:6px">${esc(name)} <span class="small muted">${n}件</span></div>
          <div class="row" style="gap:8px"><div class="field" style="margin:0"><label>種類</label><select data-k="type">${CAL_TYPES.map(([v, l]) => `<option value="${v}" ${c.type === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
          <div class="field" style="margin:0"><label>既定の分類</label><select data-k="cat"><option value="">未分類</option>${CATS.filter(([id]) => id !== 'none').map(([id, l]) => `<option value="${id}" ${c.cat === id ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
          <label class="small" style="display:flex;gap:8px;align-items:center;margin-top:8px"><input type="checkbox" data-k="useDuration" ${c.useDuration ? 'checked' : ''}> 終了時刻を作業時間に使う</label></div>`);
        el.querySelectorAll('[data-k]').forEach((inp) => { inp.onchange = async () => {
          const p = await getPrefs(); const k = inp.dataset.k;
          p.calendars[name] = { ...p.calendars[name], [k]: k === 'useDuration' ? inp.checked : (inp.value || null) };
          await savePrefs(p); toast('保存しました'); rerender();
        }; });
        L.appendChild(el);
      }
      g.appendChild(cc);
    }

    // 分類ルール
    const rc = h(`<div class="card"><h2><span>分類ルール</span><button class="btn btn-sm" data-a="add">＋ ルール</button></h2>
      <p class="small muted" style="margin:0 0 6px">タスク名にキーワードが含まれていたら、その分類にします（新しく追加したルールが優先）。キーワードをタップすると削除します。どれにも当たらない予定は「未分類」です。1件ずつ手動で変えた分類が最優先です。</p><div class="list" data-l></div>
      <div class="field" style="margin:12px 0 0"><label>完了の印（タスク名にこの文字があれば、どのカレンダーでも実績。読点区切り）</label><input data-a="marks" value="${esc((prefs.doneMarks || []).join('、'))}"></div></div>`);
    const RL = rc.querySelector('[data-l]');
    const rules = prefs.rules || [];
    // 分類ごとにキーワードをまとめて表示（×で削除）
    for (const [id] of CATS) {
      const ks = rules.map((r, i) => ({ ...r, i })).filter((r) => r.cat === id);
      if (!ks.length) continue;
      const row = h(`<div class="li" style="align-items:flex-start"><div style="flex:0 0 96px;padding-top:6px" class="small">${catDot(id)}</div><div class="grow" style="display:flex;flex-wrap:wrap;gap:6px">${ks.map((r) => `<button type="button" class="chip" data-i="${r.i}" aria-label="「${esc(r.kw)}」を削除">${esc(r.kw)} ×</button>`).join('')}</div></div>`);
      row.querySelectorAll('[data-i]').forEach((btn) => { btn.onclick = async () => { const p = await getPrefs(); p.rules = p.rules.filter((_, j) => j !== Number(btn.dataset.i)); await savePrefs(p); toast('削除しました'); rerender(); }; });
      RL.appendChild(row);
    }
    if (!rules.length) RL.innerHTML = '<p class="muted small">ルールはありません。</p>';
    rc.querySelector('[data-a=add]').onclick = async () => {
      const b = h(`<div><div class="field"><label>キーワード（タスク名に含まれる文字）</label><input name="kw" maxlength="40" placeholder="例：打合わせ"></div>
        <div class="field"><label>分類</label><select name="cat">${CATS.filter(([id]) => id !== 'none').map(([id, l]) => `<option value="${id}">${l}</option>`).join('')}</select></div></div>`);
      const ok = await modal({ title: '分類ルールを追加', body: b, actions: [{ label: 'キャンセル', value: false }, { label: '追加', cls: 'btn-primary', value: true, onClick: () => { if (!b.querySelector('[name=kw]').value.trim()) { toast('キーワードを入力してください', 'err'); return false; } return true; } }] });
      if (!ok) return;
      const p = await getPrefs(); p.rules = [{ kw: b.querySelector('[name=kw]').value.trim(), cat: b.querySelector('[name=cat]').value }, ...(p.rules || [])]; await savePrefs(p); toast('追加しました'); rerender();
    };
    rc.querySelector('[data-a=marks]').onchange = async (e) => { const p = await getPrefs(); p.doneMarks = e.target.value.split(/[、,]/).map((s) => s.trim()).filter(Boolean); await savePrefs(p); toast('保存しました'); rerender(); };
    g.appendChild(rc);

  }
  {
    const g = fold('受信の詳細・履歴', diag.length > 0 && !vd.ok);
    g.appendChild(h(`<div class="card full"><h2><span>受信の状態</span></h2>
      ${prefs.inboxStatus ? `<p class="small" style="margin:0 0 8px">最後の確認：${esc(syncLabel(prefs.inboxStatus.at))} ${esc(prefs.inboxStatus.message)}${prefs.inboxStatus.sample ? `<br><span class="muted">届いた内容の先頭：</span><code style="word-break:break-all">${esc(prefs.inboxStatus.sample)}</code>` : ''}</p>` : ''}
      <div class="small" style="margin:0 0 10px;padding:10px 12px;border-radius:12px;border:1px solid ${vd.ok ? 'rgba(74,222,128,.45)' : 'rgba(251,191,36,.55)'};background:${vd.ok ? 'rgba(74,222,128,.08)' : 'rgba(251,191,36,.08)'}">
    <b>前回の受信${diag[0] ? `（${esc(syncLabel(diag[0].at))}）` : ''}：</b>${esc(vd.text)}
    ${diag[0] ? `<br><span class="muted">${diag[0].lines}行・読めた項目${diag[0].total ?? '?'}件・リマインダー${diag[0].reminders}件${diag[0].lists?.length ? `（${diag[0].lists.map(esc).join('、')}）` : ''}・カレンダー${diag[0].events}件${diag[0].cals?.length ? `（${diag[0].cals.map(esc).join('、')}）` : ''}${diag[0].skipped ? `・読めず${diag[0].skipped}件` : ''}</span>` : ''}
    ${diag[0]?.listStats?.length > 1 ? `<br><span class="muted">リストごと：</span>${diag[0].listStats.map(esc).join('／')}` : ''}
    ${diag[0]?.remLatest?.length ? `<br><span class="muted">いちばん新しいタスク：</span>${diag[0].remLatest.map(esc).join('／')}` : ''}
    ${diag[0]?.tail?.length && diag[0].reminders ? `<br><span class="muted">届いた最後の${diag[0].tail.length}行：</span>${diag[0].tail.map((l) => `<br><code style="word-break:break-all">${esc(l)}</code>`).join('')}` : ''}
    ${diag[0]?.sigs?.length ? `<br><span class="muted">届いた辞書のキー：</span><code style="word-break:break-all">${diag[0].sigs.map(esc).join(' ／ ')}</code>` : ''}
    ${!vd.ok && diag[0]?.skipSample ? `<br><span class="muted">読めなかった例：</span><code style="word-break:break-all">${esc(diag[0].skipSample)}</code>` : ''}</div></div>`));
    // 受信の記録（診断）：何が何件届いて読めたか。うまく入らない時はこのカードを見れば原因が分かる
    if (diag.length) g.appendChild(h(`<details class="card full" ${params.diag ? 'open' : ''}><summary style="cursor:pointer;font-weight:700">受信の記録（直近${Math.min(diag.length, 6)}回・確認用）</summary>
      ${diag.slice(0, 6).map((d) => `<div style="padding:8px 0;border-bottom:1px solid rgba(120,189,232,.15)" class="small">
        <b>${esc(syncLabel(d.at))}</b>　${d.lines}行・リマインダー ${d.reminders}件${d.lists.length ? `（${d.lists.map(esc).join('、')}）` : ''}・カレンダー ${d.events}件${d.cals.length ? `（${d.cals.map(esc).join('、')}）` : ''}${d.skipped ? `・<span style="color:var(--warn)">読めず除外 ${d.skipped}件</span>` : ''}
        ${d.remFuture.length ? `<br>今日以降のタスク：${d.remFuture.map(esc).join('／')}` : d.reminders ? '<br><span style="color:var(--warn)">今日以降のタスクは0件</span>' : ''}
        ${d.remLatest?.length && !d.remFuture.length ? `<br>いちばん新しいタスク：${d.remLatest.map(esc).join('／')}` : ''}
        ${d.skipSample ? `<br>除外した例：<code style="word-break:break-all">${esc(d.skipSample)}</code>` : ''}
        ${!d.reminders && !d.events ? `<br>先頭：<code style="word-break:break-all">${esc(d.head)}</code>` : ''}</div>`).join('')}</details>`));
    // 同期の履歴
    if ((prefs.history || []).length) g.appendChild(h(`<div class="card full"><h2><span>同期の履歴</span></h2>${prefs.history.slice(0, 8).map((x) => `<div class="kv"><span>${esc(syncLabel(x.at))}<br><span class="small muted">${jpDate(x.from)}〜${jpDate(x.to)}</span></span><span>${x.total}件${x.removed ? `<br><span class="small muted">削除の反映 ${x.removed}件</span>` : ''}</span></div>`).join('')}
      ${removedCount ? `<p class="small muted" style="margin:8px 0 0">カレンダーから消えた予定 ${removedCount}件は、集計・一覧から外しています（記録は端末に残しています）。</p>` : ''}</div>`));
  }
}

// ---------- 活動の集計・履歴（時間管理「記録」の下に表示。#schedule?tab=log&k=week&d=日付） ----------
export async function calActivity(body, params = {}) {
  const { list, prefs } = await loadEvents();
  if (!list.length) return;
  style();
  const kind = ['day', 'week', 'month', 'year'].includes(params.k) ? params.k : 'week';
  const base = /^\d{4}-\d{2}-\d{2}$/.test(params.d || params.w || '') ? params.d || params.w : today();
  const per = periodOf(kind, base);
  const go = (p) => { const q = new URLSearchParams({ tab: 'log', k: kind, d: base, ...(params.w ? { w: params.w } : {}), ...p }); location.hash = `#schedule?${q}`; };
  const g = h('<div class="sched-stack section-gap" id="cal-activity"></div>');
  body.appendChild(g);
  // 集計（予定と実績の比較）
  const sm = summarize(list, per.from, per.to);
  const label = kind === 'day' ? jpDate(per.from) : kind === 'year' ? `${per.from.slice(0, 4)}年` : kind === 'month' ? `${per.from.slice(0, 4)}年${Number(per.from.slice(5, 7))}月` : `${jpDate(per.from)}〜${jpDate(per.to)}`;
  const step = (dir) => { const d = kind === 'day' ? addDays(base, dir) : kind === 'week' ? addDays(base, 7 * dir) : kind === 'month' ? (() => { const [y, m] = per.from.split('-').map(Number); const x = new Date(y, m - 1 + dir, 1); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01`; })() : `${Number(per.from.slice(0, 4)) + dir}-01-01`; go({ d }); };
  const cats = CATS.filter(([id]) => sm.byCat[id]);
  const agg = h(`<div class="card full"><h2><span>Taskaの活動</span><span class="seg">${[['day', '日'], ['week', '週'], ['month', '月'], ['year', '年']].map(([k, l]) => `<button data-k="${k}" class="${k === kind ? 'active' : ''}">${l}</button>`).join('')}</span></h2>
    <div class="row" style="gap:8px;align-items:center;margin-bottom:8px"><button class="btn btn-sm" data-s="-1" aria-label="前へ">←</button><b>${esc(label)}</b><button class="btn btn-sm" data-s="1" aria-label="次へ">→</button></div>
    <div class="cal-stats"><div><span>実績（完了）</span><b>${sm.done.n}</b><small>件</small></div><div><span>実績の時間</span>${sm.done.timed ? `<b style="font-size:18px">${hm(sm.done.min)}</b>` : '<b class="muted" style="font-size:16px">—</b>'}</div><div><span>予定</span><b>${sm.plan.n}</b><small>件</small></div></div>
    ${cats.length ? `<div class="tbl-wrap"><table class="cal-tbl"><thead><tr><th>分類</th><th>実績</th><th>実績の時間</th><th>予定</th><th>予定の時間</th></tr></thead><tbody>
      ${cats.map(([id]) => { const c = sm.byCat[id]; return `<tr><td>${catDot(id)}</td><td>${c.done.n}件</td><td>${c.done.timed ? hm(c.done.min) : '—'}</td><td>${c.plan.n}件</td><td>${c.plan.timed ? hm(c.plan.min) : '—'}</td></tr>`; }).join('')}
    </tbody></table></div>` : '<p class="muted small">この期間の記録はありません。</p>'}
    <p class="small muted" style="margin:8px 0 0">時間は「終了時刻を作業時間に使う」をオンにしたカレンダーで、開始と終了の両方がある予定だけを合計しています（実行時刻だけの記録の時間は推測しません）。予定には時刻が過ぎた予定も含みます。この集計はカレンダーの記録だけで、事業作業・筋トレ・学習の実績には足していません。</p></div>`);
  agg.querySelectorAll('[data-k]').forEach((b) => { b.onclick = () => go({ k: b.dataset.k }); });
  agg.querySelectorAll('[data-s]').forEach((b) => { b.onclick = () => step(Number(b.dataset.s)); });
  g.appendChild(agg);

  // 活動履歴（日付ごと・検索・絞り込み）
  const hist = h(`<div class="card full"><h2><span>活動履歴</span><span class="small muted" data-n></span></h2>
    <div class="cal-filter"><input class="inp" type="search" placeholder="タスク名・メモで検索" data-f="q" value="${esc(params.q || '')}">
    <select class="inp" data-f="c"><option value="">すべての分類</option>${CATS.map(([id, n]) => `<option value="${id}" ${params.c === id ? 'selected' : ''}>${n}</option>`).join('')}</select>
    <select class="inp" data-f="s"><option value="">実績と予定</option><option value="done" ${params.s === 'done' ? 'selected' : ''}>実績だけ</option><option value="plan" ${params.s === 'plan' ? 'selected' : ''}>予定だけ</option></select></div>
    <p class="small muted" style="margin:0">集計と同じ期間（${esc(label)}）を表示しています。検索は全期間が対象です。</p><div data-l></div></div>`);
  const draw = () => {
    const q = hist.querySelector('[data-f=q]').value.trim().toLowerCase(), c = hist.querySelector('[data-f=c]').value, s = hist.querySelector('[data-f=s]').value;
    const xs = (q ? list : sm.items).filter((x) => (!q || x.title.toLowerCase().includes(q) || (x.notes || '').toLowerCase().includes(q)) && (!c || x.cat === c) && (!s || (s === 'done' ? x.status === 'done' : x.status !== 'done')));
    hist.querySelector('[data-n]').textContent = `${xs.length}件`;
    const L = hist.querySelector('[data-l]'); L.innerHTML = '';
    if (!xs.length) { L.innerHTML = '<p class="muted small">該当する記録はありません。</p>'; return; }
    let day = null, box = null;
    for (const x of xs.slice(0, 300)) {
      if (x.date !== day) { day = x.date; L.appendChild(h(`<div class="cs-day">${esc(jpDate(day))}${day.slice(0, 4) !== today().slice(0, 4) ? ` ${day.slice(0, 4)}年` : ''}</div>`)); box = h('<div class="list"></div>'); L.appendChild(box); }
      const li = h(`<div class="li" style="cursor:pointer"><div class="grow"><div class="t">${esc(x.title)}</div><div class="s">${esc(whenLabel(x))}・${catDot(x.cat)}・${isTaskaDoneLog(x) ? 'Taskaの完了記録' : `${x.kind === 'reminder' ? 'Taskaのタスク' : `カレンダー「${esc(x.calendar)}」`}${x.notes ? '・メモあり' : ''}`}</div></div><div class="v">${badge(x.status, x.auto_done)}${x.effMin ? `<div class="small muted">${hm(x.effMin)}</div>` : ''}</div></div>`);
      li.onclick = () => detail(x, prefs);
      box.appendChild(li);
    }
    if (xs.length > 300) L.appendChild(h('<p class="small muted">新しい順に300件を表示しています。検索や絞り込みで探してください。</p>'));
  };
  hist.querySelectorAll('[data-f]').forEach((el) => { el.oninput = draw; el.onchange = draw; });
  draw();
  g.appendChild(hist);

  if (params.k) setTimeout(() => g.scrollIntoView({ block: 'start' }), 30);
}

const WORKER_URL = 'https://nookdesign.github.io/shintai-shinka/server/calendar-inbox/worker.js';
function inboxCard(prefs) {
  const ib = prefs.inbox || {};
  const card = h(`<div class="card full"><h2><span>自動同期（受信API）</span><span class="small muted">${ib.url ? '設定済み' : '未設定'}</span></h2>
    <p class="small muted" style="margin:0 0 10px">Cloudflare Workers の無料枠に自分専用の受信口を作ると、ショートカットが予定を送り、自己投資を開くだけで自動で取り込みます（ボタン不要）。iPhoneとiPadの両方で受け取れます（それぞれの端末でこの欄にURLと合言葉を入れてください）。受信口には種類ごとに一番新しい送信だけが残り、30日で自動削除されます。</p>
    <div class="field"><label>受信APIのURL（例：https://jiko-calendar.◯◯.workers.dev）</label><input name="url" inputmode="url" autocapitalize="off" spellcheck="false" value="${esc(ib.url || '')}"></div>
    <div class="field"><label>合言葉（この端末・ショートカット・Cloudflareの3か所にだけ入れる）</label><div class="row" style="gap:8px;flex-wrap:nowrap"><input name="token" class="inp" autocapitalize="off" spellcheck="false" value="${esc(ib.token || '')}" style="flex:1"><button class="btn btn-sm" data-a="gen">作る</button><button class="btn btn-sm" data-a="copy">コピー</button></div></div>
    <div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn btn-primary" data-a="save">保存して接続テスト</button><button class="btn" data-a="pull" ${ib.url ? '' : 'disabled'}>今すぐ受信</button>${ib.url ? '<button class="btn btn-ghost" data-a="off">自動同期をやめる</button>' : ''}</div>
    <details class="cal-guide" style="margin-top:12px"><summary style="cursor:pointer;font-weight:700" class="small">受信APIの作り方（無料・最初に1回だけ・約10分）</summary>
    <ol class="small">
      <li>上の「<b>作る</b>」で合言葉を作り、「保存して接続テスト」の前に「<b>コピー</b>」しておく。</li>
      <li>Cloudflare（REBUILDで使ったアカウントで可）にログイン →「<b>Workers & Pages</b>」→「作成」→「Worker」→ 名前を <code>jiko-calendar</code> にして「デプロイ」。</li>
      <li>「<b>コードを編集</b>」→ 中身を全部消して、受信APIのコードを貼り付け →「デプロイ」。<button class="btn btn-sm" data-a="code" style="margin-left:4px">コードをコピー</button></li>
      <li>左のメニュー「ストレージとデータベース」→「<b>KV</b>」→「作成」→ 名前 <code>calendar-inbox</code>。</li>
      <li>作ったWorkerの「設定」→「<b>バインディング</b>」→「追加」→「KV名前空間」→ 変数名 <code>INBOX</code>、名前空間は <code>calendar-inbox</code>。</li>
      <li>同じ「設定」→「<b>変数とシークレット</b>」→「追加」→ 種類「シークレット」、名前 <code>TOKEN</code>、値に合言葉を貼り付け →「デプロイ」。</li>
      <li>Workerの画面に出ているURL（…workers.dev）を上の欄に入れて「<b>保存して接続テスト</b>」。</li>
      <li>ショートカット「自己投資に同期」の最後の「クリップボードにコピー」を消して、代わりに：検索「<b>テキスト</b>」→ 中に「繰り返しの結果」を入れる。続けて検索「<b>URLの内容を取得</b>」→ URL に <code>受信APIのURL/push</code>、「方法」を <b>POST</b>、「ヘッダ」を追加してキー <code>Authorization</code>・値 <code>Bearer 合言葉</code>（Bearerの後に半角スペース）、「本文を要求」を <b>ファイル</b> にして「テキスト」を選ぶ。</li>
      <li>自動実行：ショートカットの「オートメーション」→「＋」→「<b>App</b>」→ Taska・「<b>閉じている</b>」→「すぐに実行」→ このショートカット。毎日決まった時刻にも送るなら「<b>時刻</b>」でもう1つ作る。</li>
    </ol>
    <p class="small muted">※ ホーム画面のWebアプリ（自己投資）はオートメーションの「App」に出てこないため、「Taskaを閉じた時」などに送信し、自己投資は開いた時に自動で受け取ります。合言葉が漏れた時は「作る」で作り直し、Cloudflareとショートカットの値も変えてください。</p></details></div>`);
  const v = (n) => card.querySelector(`[name=${n}]`).value.trim();
  card.querySelector('[data-a=gen]').onclick = () => { card.querySelector('[name=token]').value = newToken(); toast('合言葉を作りました。保存前にコピーしてください'); };
  const copy = async (text, msg) => { try { await navigator.clipboard.writeText(text); toast(msg); } catch (_) { toast('コピーできませんでした。長押しで選んでコピーしてください', 'err'); } };
  card.querySelector('[data-a=copy]').onclick = () => (v('token') ? copy(v('token'), '合言葉をコピーしました') : toast('先に「作る」を押してください', 'err'));
  card.querySelector('[data-a=code]').onclick = async (e) => { e.preventDefault(); try { const t = await (await fetch(WORKER_URL, { cache: 'no-store' })).text(); await copy(t, '受信APIのコードをコピーしました'); } catch (_) { toast('コードを読み込めませんでした', 'err'); } };
  card.querySelector('[data-a=save]').onclick = async () => {
    const url = v('url'), token = v('token');
    if (!/^https:\/\/[^/\s]+/.test(url)) return toast('https:// から始まるURLを入れてください', 'err');
    if (token.length < 24) return toast('合言葉は「作る」で作ってください（24文字以上）', 'err');
    try { await testInbox({ url, token }); } catch (e) { return toast(`接続できません：${e.message}`, 'err'); }
    const p = await getPrefs(); p.inbox = { url: url.replace(/\/+$/, ''), token }; await savePrefs(p);
    toast('接続できました。自動同期を始めます'); await pullInbox({ force: true }); rerender();
  };
  card.querySelector('[data-a=pull]').onclick = async () => { const st = await pullInbox({ force: true }); if (st) toast(st.message, st.ok ? 'ok' : 'err'); rerender(); };
  card.querySelector('[data-a=off]')?.addEventListener('click', async () => {
    if (!(await modal({ title: '自動同期をやめる', body: '<p class="muted">受信APIのURLと合言葉を消します（端末の同期を使っている場合は、もう1台からも消えます）。取り込み済みの記録は残ります。</p>', actions: [{ label: 'キャンセル', value: false }, { label: 'やめる', cls: 'btn-danger', value: true }] }))) return;
    const p = await getPrefs(); delete p.inbox; delete p.inboxStatus; await savePrefs(p); rerender();
  });
  return card;
}

function guideCard() {
  return h(`<details class="card full cal-guide"><summary style="cursor:pointer;font-weight:700">ショートカットの作り方（最初に1回だけ）</summary>
    <p class="small muted">WebアプリからはAppleカレンダー（EventKit）を直接読めないため、iPhone標準の「ショートカット」アプリで読み取ってコピーします。無料・外部サーバーなし・カレンダーへの書き込みなしです。</p>
    <ol class="small">
      <li>Taskaのタスクは<b>リマインダー</b>（リスト「Taska」）に保存されています。「ショートカット」アプリ → 右上の「＋」→ 名前を <code>自己投資に同期</code> に。下の検索欄に、<b>太字の言葉</b>を打って追加していきます。</li>
      <li>検索「<b>リマインダーを検索</b>」→ 追加。「フィルタを追加」→ <code>リスト</code> が「<b>Taska</b>」。並び順はなし、制限はオフ。</li>
      <li>検索「<b>各項目を繰り返す</b>」→ 追加（入力が「リマインダー」ならOK）。</li>
      <li>検索「<b>辞書</b>」→「繰り返す」と「繰り返しの終了」の<b>間</b>へ。「新規項目を追加」→「テキスト」で次の6つ（値は青い「繰り返し項目」をタップして項目を選ぶ）：<br>
        <code>title</code> = タイトル／<code>due</code> = 期限日／<code>completed</code> = 完了しています（完了）／<code>completedAt</code> = 完了日／<code>list</code> = リスト／<code>notes</code> = メモ<br>
        ※ 日付の書式はそのままで大丈夫です。</li>
      <li>検索「<b>テキスト</b>」→「繰り返しの終了」の<b>下</b>へ。中に「<b>繰り返しの結果</b>」を入れる（これを入れないと1件しか送られません）。</li>
      <li>送信：自動同期を使う場合は下の「受信APIの作り方」の手順8（URLの内容を取得、ファイル＝テキスト）。使わない場合は検索「<b>クリップボードにコピー</b>」（入力はテキスト）→ 実行後に「<b>コピーした内容を取り込む</b>」。</li>
      <li>カレンダーの予定も取り込みたい時は、「<b>カレンダーの予定を検索</b>」で同じ形（キー title・start・end・allDay・calendar・location・notes）の別ショートカットを作れます。</li>
    </ol>
    <p class="small muted">毎日自動でコピーまで済ませたい場合：ショートカットの「オートメーション」→「時刻」（例：毎日23:30）→「すぐに実行」でこのショートカットを選びます。iPhoneの仕様でWebアプリは裏で動けないため、取り込み（ボタン1回）はアプリを開いた時に行います。</p>
    <p class="small muted">取得できない情報：Taskaの「完了したかどうか」がカレンダーに入らない場合は、カレンダーの種類（完了タスク／予定）とタスク名の印で判定します。カレンダーの予定IDはショートカットから取得できないため、重複は「カレンダー＋開始日時＋タスク名」で防いでいます（タスク名や時刻を変えると、古い方は削除済み・新しい方が追加になります）。</p></details>`);
}

export const calDetail = (x) => detail(x);
// 時間管理の「今日・タスク・予定」に出す1行（Taskaの項目。完了・編集はTaska側で行う）
export function taskaRow(x, { showDate = false } = {}) {
  style();
  const el = h(`<div class="kv" style="cursor:pointer;align-items:center"><span>${x.status === 'done' ? '✅' : '◯'} ${esc(x.title)}<br><span class="small ${x.status === 'past' ? 'red' : 'muted'}">${showDate ? `${esc(jpDate(x.date))} ` : ''}${esc(whenLabel(x))}${x.status === 'past' ? '・期限切れ' : ''}</span></span><span>${badge(x.status, x.auto_done)}</span></div>`);
  el.onclick = () => detail(x);
  return el;
}
function detail(x, prefs) {
  const body = h(`<div>
    <div class="kv"><span>タスク名</span><span>${esc(x.title)}</span></div>
    <div class="kv"><span>日付</span><span>${esc(jpDate(x.date))} ${esc(whenLabel(x))}</span></div>
    ${x.kind === 'reminder' ? `<div class="kv"><span>種類</span><span>リマインダー（${x.done ? '完了' : '未完了'}）</span></div><div class="kv"><span>期限</span><span>${x.due_assumed ? '期限なし（受け取った日のタスクとして表示）' : x.due ? esc(stamp(x.due)) : '<span class="muted">なし</span>'}</span></div><div class="kv"><span>完了日時</span><span>${x.completed_at ? esc(stamp(x.completed_at)) : '<span class="muted">—</span>'}</span></div>` : ''}
    ${x.auto_done ? '<div class="kv"><span>完了の確認</span><span>時刻（期限）を過ぎたので、自動で完了にしています。終わっていない時は、下の「実績／予定（手動）」で「予定（完了していない）」に変えてください</span></div>' : ''}
    ${x.by_log ? '<div class="kv"><span>完了の確認</span><span>リマインダーは未完了ですが、Taskaの完了記録（カレンダー）があるため実績にしています</span></div>' : x.log_id ? '<div class="kv"><span>完了の確認</span><span>Taskaの完了記録（カレンダー）と同じタスクとして1件にまとめています</span></div>' : x.kind === 'reminder' && x.status === 'past' ? `<div class="kv"><span>完了の確認</span><span>${x.log_candidates?.length ? `同じ名前の完了記録（${x.log_candidates.slice(0, 3).map((s) => esc(s.replace('T', ' '))).join('、')}）はありますが、期限の前日〜7日後ではないため当てていません` : 'この期限の前後に、Taskaの完了記録（カレンダー）が届いていません'}</span></div>` : ''}
    <div class="kv"><span>所要時間</span><span>${x.minutes ? `${hm(x.minutes)}${x.effMin ? '' : '<br><span class="small muted">作業時間には使っていません</span>'}` : '<span class="muted">取得できません</span>'}</span></div>
    <div class="kv"><span>カレンダー</span><span>${esc(x.calendar)}</span></div>
    <div class="kv"><span>場所</span><span>${x.location ? esc(x.location) : '<span class="muted">なし</span>'}</span></div>
    ${x.notes ? `<div class="kv"><span>メモ</span><span style="white-space:pre-wrap;text-align:left">${esc(x.notes)}</span></div>` : ''}
    <div class="kv"><span>分類の根拠</span><span>${esc(x.by || 'ルールなし（未分類）')}</span></div>
    <div class="row" style="gap:8px;margin-top:10px"><div class="field" style="margin:0"><label>色（分類）</label><select name="cat"><option value="">自動で分ける</option>${CATS.filter(([id]) => id !== 'none').map(([id, l]) => `<option value="${id}" ${x.cat_manual === id ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    <div class="field" style="margin:0"><label>実績／予定（手動）</label><select name="st"><option value="">自動で判定</option><option value="done" ${x.status_manual === 'done' ? 'selected' : ''}>実績（完了した）</option><option value="past" ${x.status_manual === 'past' ? 'selected' : ''}>予定（完了していない）</option></select></div></div>
    <p class="small muted" style="margin:8px 0 0">現在：${STATUS_LABEL[x.status]}。手動の変更はこのアプリの中だけで、カレンダーとTaskaは変更しません。未来の予定は常に「予定」です。</p></div>`);
  // 打ち合わせは、開始・終了の時刻を入れて面談に登録できる（睡眠・翌朝の筋トレの予定と連携。Taska側は変更しない）
  return modal({ title: 'カレンダーの記録', body, actions: [{ label: '閉じる', value: false }, ...(x.cat === 'meet' && x.status !== 'done' ? [{ label: '時刻を入れて面談に登録', value: 'meet' }] : []), { label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    await setManual(x, { cat_manual: body.querySelector('[name=cat]').value || null, status_manual: body.querySelector('[name=st]').value || null });
    toast('保存しました'); rerender(); return true;
  } }] });
}

// ---------- 各画面に出す参考カード（合計には足さない） ----------
// cats: 対象の分類、kind: 'day'|'week'|'month'、opts.overlapDates: その画面の実績がある日（同じ活動の可能性を表示）
export async function calRefCard({ cats, kind = 'month', title, overlapDates = null, cls = '' }) {
  const { list, prefs } = await loadEvents();
  if (!prefs.lastSyncAt) return null;
  style();
  const per = periodOf(kind);
  const xs = list.filter((x) => (!cats || cats.includes(x.cat)) && x.date >= per.from && x.date <= per.to);
  const done = xs.filter((x) => x.status === 'done'), plan = xs.filter((x) => x.status !== 'done');
  const timed = done.filter((x) => x.effMin), min = timed.reduce((a, x) => a + x.effMin, 0);
  const pl = kind === 'day' ? '今日' : kind === 'week' ? '今週' : '今月';
  const overlap = overlapDates ? done.filter((x) => overlapDates.has(x.date)).length : 0;
  return h(`<div class="card ${cls}"><h2><span>${esc(title || `${pl}のカレンダー記録`)}</span><a class="small" href="#schedule?tab=log&k=${kind}">一覧 ›</a></h2>
    <div class="kv"><span>${pl}の実績（完了タスク）</span><span>${done.length}件${timed.length ? `・${hm(min)}` : ''}</span></div>
    <div class="kv"><span>${pl}の予定</span><span>${plan.length}件</span></div>
    ${done.slice(0, kind === 'day' ? 8 : 4).map((x) => `<div class="kv"><span>${esc(x.title)}</span><span class="small muted">${esc(jpDate(x.date))} ${esc(whenLabel(x))}</span></div>`).join('')}
    ${overlap ? `<p class="small" style="margin:6px 0 0;color:var(--warn)">${overlap}件は、この画面の記録がある日と重なっています（同じ活動の可能性）。</p>` : ''}
    <p class="small muted" style="margin:6px 0 0">Appleカレンダー（Taska）から取り込んだ参考の記録です。この画面の合計には含めていません。${timed.length < done.length && done.length ? '時間は開始・終了が取得できた分だけです。' : ''}</p></div>`);
}
