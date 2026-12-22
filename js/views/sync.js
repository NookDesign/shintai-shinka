// 端末の同期（iPhone ⇔ iPad）の画面。マイページのカードと、設定ページ（#sync）
import * as sync from '../sync.js';
import { getPrefs } from '../calendarSync.js';
import { h, esc, toast, modal, confirmDialog, download } from '../util.js';
import { tableLabel } from '../rebuild.js';

const WORKER_URL = new URL('../../server/calendar-inbox/worker.js', import.meta.url).href;
const rerender = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const inBrowserTab = () => isApple && !(navigator.standalone || matchMedia('(display-mode: standalone)').matches);
const when = (iso) => { if (!iso) return 'まだ'; const d = new Date(iso), t = `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; return d.toDateString() === new Date().toDateString() ? `今日 ${t}` : `${d.getMonth() + 1}/${d.getDate()} ${t}`; };
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); return true; } catch (_) { toast('コピーできませんでした', 'err'); return false; } }

const stateLine = (st) => (st.running ? '同期しています…' : st.conf.lastError ? `同期できていません：${st.conf.lastError.message}` : st.conf.joining ? '最初の同期の途中です' : st.pending ? `まだ送っていない変更 ${st.pending}件` : 'すべて同期済み');
function fillState(el, st) {
  const bad = !st.running && st.conf.lastError;
  el.innerHTML = `<div class="kv"><span>状態</span><span ${bad ? 'style="color:var(--warn)"' : ''}>${esc(stateLine(st))}</span></div>
    <div class="kv"><span>最終同期</span><span>${esc(when(st.conf.lastOkAt))}</span></div>
    <div class="kv"><span>この端末の記録</span><span>${Object.entries(st.counts).map(([k, n]) => `${k === '全部' ? '合計' : k} ${n}`).join('・')}</span></div>
    ${st.conf.tooBig ? `<p class="small" style="margin:8px 0 0;color:var(--warn)">大きすぎて送れない記録が${st.conf.tooBig}件あります（この端末には残っています）。</p>` : ''}`;
}
// 同期の状態が変わったら、画面を描き直さずにここだけ更新する
function live(el) {
  const upd = async () => { if (!el.isConnected) return window.removeEventListener('sync-status', upd); const st = await sync.status(); if (st.on) fillState(el, st); };
  window.addEventListener('sync-status', upd);
}
const runNow = async (e) => {
  const b = e.currentTarget; b.disabled = true;
  const st = await sync.syncNow({ full: true });
  b.disabled = false;
  if (st) toast(st.ok ? '同期しました' : st.message, st.ok ? 'ok' : 'err');
  if (st?.changed.length) rerender();
};

export async function deviceSyncCard() {
  const st = await sync.status();
  const card = h(`<div class="card full sync-card"><h2><span>端末の同期（iPhone・iPad）</span><span class="badge ${st.on ? 'badge-real' : 'badge-todo'}">${st.on ? 'オン' : '未設定'}</span></h2><div data-s></div></div>`);
  const box = card.querySelector('[data-s]');
  if (!st.on) {
    box.innerHTML = '<p class="small muted" style="margin:0 0 10px">体重・写真・筋トレ・食事・予定・お金などの全記録を、iPhoneとiPadで同じ内容にします。</p><a class="btn btn-primary btn-block" href="#sync">同期を設定する</a>';
    return card;
  }
  fillState(box, st); live(box);
  card.appendChild(h('<div><button class="btn btn-primary btn-block" data-a="now" style="margin-top:10px">今すぐ同期</button><a class="small" href="#sync" style="display:inline-block;margin-top:10px">同期コード・控え ›</a></div>'));
  card.querySelector('[data-a=now]').onclick = runNow;
  return card;
}

export async function renderSync(c) {
  const st = await sync.status();
  c.appendChild(h('<div class="page-head"><div><a class="small" href="#settings">‹ マイページ</a><h1>端末の同期</h1><p>iPhoneとiPadの記録を同じ内容にします</p></div></div>'));
  const g = h('<div class="sched-stack"></div>');
  c.appendChild(g);
  if (inBrowserTab()) g.appendChild(h('<div class="card full" style="border-color:var(--warn)"><p class="small" style="margin:0"><b>今はブラウザで開いています。</b>ホーム画面のアイコンから開いたアプリとは記録の保存場所が別です。普段ホーム画面から使っている場合は、そちらを開いて設定してください。</p></div>'));
  if (st.on) await renderOn(g, st); else await renderSetup(g);
  await renderTrash(g);
}

async function renderOn(g, st) {
  const card = h('<div class="card full"><h2><span>同期の状態</span><span class="badge badge-real">オン</span></h2><div data-s></div><button class="btn btn-primary btn-block" data-a="now" style="margin-top:10px">今すぐ同期</button><p class="small muted" style="margin:10px 0 0">記録すると数秒後に送り、もう1台はアプリを開いた時と、開いている間は1分ごとに受け取ります。電波が無い時の記録は、つながった時に送ります。</p></div>');
  const box = card.querySelector('[data-s]');
  fillState(box, st); live(box);
  card.querySelector('[data-a=now]').onclick = runNow;
  g.appendChild(card);

  const add = h(`<div class="card full"><h2><span>もう1台をつなぐ</span></h2>
    <ol class="small" style="margin:0 0 12px;padding-left:20px;line-height:1.9"><li>下の「同期コードをコピー」を押す</li><li>もう1台でこのアプリを開き、マイページ →「同期を設定する」→「2台目をつなぐ」に貼り付ける</li></ol>
    <button class="btn btn-block" data-a="code">同期コードをコピー</button>
    <p class="small muted" style="margin:10px 0 0">同じApple Accountでサインインした端末が近くにあれば、コピーした文字はそのままもう1台で貼り付けられます。できない時は「メモ」アプリ経由で渡し、終わったらメモを消してください。このコードが記録を開く鍵です。人に見せないでください。両方の端末を失った時のために「パスワード」アプリに保存しておくと安全です。</p></div>`);
  add.querySelector('[data-a=code]').onclick = () => copy(sync.codeOf(st.conf), '同期コードをコピーしました');
  g.appendChild(add);

  const more = h('<div class="card full"><h2><span>控えと解除</span></h2><div class="row" style="gap:8px;flex-wrap:wrap"><button class="btn" data-a="snap">つなぐ前の控えを書き出す</button><button class="btn btn-ghost" data-a="off">この端末の同期をやめる</button></div><p class="small muted" style="margin:10px 0 0">「控え」は、同期を始める直前のこの端末の全記録です。やめても、この端末の記録は消えません。</p></div>');
  more.querySelector('[data-a=snap]').onclick = async () => { const s = await sync.getSnapshot(); if (!s) return toast('控えがありません', 'err'); download(`jiko-toushi-before-sync-${s.at.slice(0, 10)}.json`, s.json); };
  more.querySelector('[data-a=off]').onclick = async () => {
    if (!(await confirmDialog('この端末の同期をやめる', '今後この端末の変更は、もう1台に送られません。記録はどちらの端末にも残ります。', 'やめる'))) return;
    await sync.leave(); toast('同期をやめました'); rerender();
  };
  g.appendChild(more);
}

async function busy(btn, label, fn) {
  const t = btn.textContent; btn.disabled = true; btn.textContent = label;
  try { return await fn(); } catch (e) { toast(e.message, 'err'); return Object.assign(Object.create(null), { failed: e }); } finally { btn.disabled = false; btn.textContent = t; }
}
const finish = (st) => { if (!st || st.failed) return; toast(st.ok ? '同期できました' : st.message, st.ok ? 'ok' : 'err'); rerender(); };

async function renderSetup(g) {
  const ib = (await getPrefs()).inbox || {};
  const has = !!(ib.url && ib.token);
  // 1台目
  const one = h(`<div class="card full"><h2><span>1台目で始める（iPhone）</span></h2>
    <p class="small muted" style="margin:0 0 10px">普段いちばん記録している端末で始めてください。設定の食い違いは、1台目の内容を使います。</p>
    <details class="cal-guide" open><summary style="cursor:pointer;font-weight:700" class="small">先にCloudflareで1回だけ準備（約5分・無料）</summary>
    <ol class="small" style="padding-left:20px;line-height:1.9">
      <li><button class="btn btn-sm" data-a="code">新しいコードをコピー</button></li>
      <li><a href="https://dash.cloudflare.com/" target="_blank" rel="noopener">Cloudflare</a>を開き、「Workers & Pages」→ <code>jiko-calendar</code> →「コードを編集」。中身を全部消して貼り付け →「デプロイ」。</li>
      <li>左上のメニュー「ストレージとデータベース」→「<b>D1</b>」→「データベースを作成」→ 名前に <code>jiko-sync</code> →「作成」。</li>
      <li>もう一度 <code>jiko-calendar</code> を開き、「バインディング」→「追加」→「<b>D1 データベース</b>」→ 変数名に <code>SYNC_DB</code>、データベースは <code>jiko-sync</code> →「デプロイ」。</li>
    </ol></details>
    <details ${has ? '' : 'open'} style="margin:10px 0"><summary class="small" style="cursor:pointer">受信APIのURLと合言葉${has ? '（Taska連携の設定を使います）' : ''}</summary>
      <div class="field" style="margin-top:8px"><label>URL</label><input name="url" inputmode="url" autocapitalize="off" spellcheck="false" value="${esc(ib.url || '')}"></div>
      <div class="field"><label>合言葉（CloudflareのTOKENと同じもの）</label><input name="token" autocapitalize="off" spellcheck="false" value="${esc(ib.token || '')}"></div></details>
    <p class="small" data-m style="margin:0 0 10px" hidden></p>
    <button class="btn btn-primary btn-block" data-a="start">準備を確認して同期を始める</button></div>`);
  const v = (n) => one.querySelector(`[name=${n}]`).value.trim();
  const msg = one.querySelector('[data-m]');
  const tell = (t) => { msg.hidden = !t; msg.textContent = t || ''; msg.style.color = 'var(--warn)'; };
  const HINT = { not_found: 'まだ古いコードのままです。手順1〜2をもう一度確認してください。', no_db: 'コードは新しくなっています。残りは手順3〜4（データベースを作って SYNC_DB の名前で付ける）です。', unauthorized: '合言葉がCloudflareのTOKENと違います。' };
  // iPhoneのSafariは、読み込みを待った後のコピーを許さないため、先に読み込んでおく
  let code = null; fetch(WORKER_URL, { cache: 'no-store' }).then((r) => (r.ok ? r.text() : null)).then((t) => { code = t; }).catch(() => {});
  one.querySelector('[data-a=code]').onclick = () => (code ? copy(code, '新しいコードをコピーしました') : toast('コードを読み込み中です。少し待ってもう一度押してください', 'err'));
  one.querySelector('[data-a=start]').onclick = async (e) => {
    const url = v('url'), token = v('token');
    if (!url || !token) return tell('受信APIのURLと合言葉を入れてください。');
    tell('');
    const s = await busy(e.currentTarget, '確認しています…', () => sync.checkServer({ url, token }));
    if (s.failed) return tell(HINT[s.failed.code] || s.failed.message);
    let reset = false;
    if (s.opened) {
      const a = await modal({ title: '同期はすでに始まっています', body: '<p class="muted">この受信先では、別の端末が同期を始めています。その端末の「同期コード」を使って、下の「2台目をつなぐ」からつないでください。</p><p class="muted">コードを失った場合だけ、作り直せます。Cloudflare上の暗号化された記録を消し、この端末の記録で始め直します（各端末の中の記録は消えません）。</p>',
        actions: [{ label: '閉じる', value: false }, { label: '作り直す', cls: 'btn-danger', value: true }] });
      if (!a) return; reset = true;
    }
    finish(await busy(one.querySelector('[data-a=start]'), '同期しています…', () => sync.startNew({ url, token, reset })));
  };
  g.appendChild(one);

  // 2台目
  const two = h(`<div class="card full"><h2><span>2台目をつなぐ（iPad）</span></h2>
    <p class="small muted" style="margin:0 0 10px">1台目の「同期コードをコピー」で出したものを貼り付けます。Cloudflareの操作は要りません。</p>
    <div class="field"><label>同期コード</label><textarea name="jc" rows="3" autocapitalize="off" spellcheck="false" placeholder="JT1. で始まる文字"></textarea></div>
    <button class="btn btn-primary btn-block" data-a="join">この端末をつなぐ</button>
    <p class="small muted" style="margin:10px 0 0">この端末にしか無い記録は残り、1台目にも届きます。同じ記録は1件にまとめ、つなぐ前の全記録の控えも取ります。</p></div>`);
  two.querySelector('[data-a=join]').onclick = async (e) => finish(await busy(e.currentTarget, '同期しています…', () => sync.join(two.querySelector('textarea').value)));
  g.appendChild(two);
  g.appendChild(h('<p class="small muted">記録は端末の中で暗号化してから送ります。Cloudflareには読めない形でしか残りません。入力途中の下書き、本棚のファイル本体と音声は同期しません。</p>'));
}

// 上書き・削除された記録の控え
const STORE_LABEL = { settings: '設定', weights: '体重', measurements: '身体サイズ', exercises: '種目', sessions: '筋トレ', meals: '食事', mealTemplates: 'お気に入りの食事', recovery: '睡眠・体調', photos: '写真' };
const SET_LABEL = { trainingPlan: '週間メニュー', roadmap: '成長ロードマップ', goals: '体重目標', profile: '身体情報', lifePlan: '生活スケジュール', nutritionTargets: '栄養の目標', trainerSettings: 'トレーナーの判定基準', cashflowPlan: 'お金の月間計画', trainingTimeGoalMin: 'トレーニング時間の目標' };
function describe(x) {
  const r = x.rec, w = r.row || r;
  const kind = x.store === 'rebuild' ? tableLabel(r.table) : x.store === 'settings' ? `設定・${SET_LABEL[r.key] || 'その他'}` : STORE_LABEL[x.store] || x.store;
  const name = x.store === 'settings' ? '' : [w.date, w.title || w.name || (w.weight != null ? `${w.weight}kg` : ''), w.kcal != null ? `${w.kcal}kcal` : ''].filter(Boolean).join(' ');
  return { kind, name };
}
async function renderTrash(g) {
  const list = await sync.listTrash();
  if (!list.length) return;
  const card = h(`<details class="card full cal-fold"><summary>上書き・削除された記録の控え（${list.length}件）</summary><p class="small muted">同期で置きかわった記録です。${sync.TRASH_DAYS}日で消えます。</p><div class="list"></div></details>`);
  const L = card.querySelector('.list');
  for (const x of list.slice(0, 100)) {
    const d = describe(x);
    const li = h(`<div class="li"><div class="grow"><div class="t">${esc(d.kind)}${d.name ? `：${esc(d.name)}` : ''}</div><div class="s">${esc(when(x.at))}・${esc(x.why)}</div></div><button class="btn btn-sm">戻す</button></div>`);
    li.querySelector('button').onclick = async () => { if (!(await confirmDialog('控えを戻す', '今の内容と入れ替えます。今の内容は控えに残り、変更はもう1台にも届きます。', '戻す'))) return; await sync.restoreTrash(x.id); toast('戻しました'); rerender(); };
    L.appendChild(li);
  }
  g.appendChild(card);
}
