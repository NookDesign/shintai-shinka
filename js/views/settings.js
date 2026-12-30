import * as db from '../db.js';
import { getProfile, getGoals, exerciseMap } from '../data.js';
import { h, esc, num, toast, jpDateFull, download, today, modal, confirmDialog, foldCard, dayOf, dayTime } from '../util.js';

const dateTime = (iso) => `${dayOf(iso).replace(/-/g, '/')} ${dayTime(iso)}`;
import { homeLayoutForm } from '../homeLayout.js';
import { SIZE_FIELDS } from '../forms.js';
import { APP_VERSION } from '../app.js';
import { forceUpdate } from '../autoUpdate.js';
import { DEFAULT_TRAINER_SETTINGS, SETTING_LABELS } from '../trainer.js';

export async function renderSettings(c) {
  const profile = await getProfile();
  const goals = await getGoals();
  const timeGoal = await db.getSetting('trainingTimeGoalMin', null);
  const lastBackup = await db.getSetting('lastBackupAt', null);
  c.appendChild(h(`<div class="page-head"><div><h1>マイページ</h1><p>同期・目標・身体情報・バックアップ</p></div></div>`));
  // カレンダー連携（ボタン1つ）
  const { syncCard } = await import('./calSync.js');
  const sy = await syncCard({ link: true }); sy.classList.add('sync-top'); c.appendChild(sy);
  const { deviceSyncCard } = await import('./sync.js');
  const ds = await deviceSyncCard(); ds.classList.add('sync-top'); c.appendChild(ds);
  const syncOn = (await (await import('../sync.js')).status()).on;
  const g = h('<div class="masonry"></div>');
  const rare = h('<div class="masonry"></div>'); // 普段は使わない設定（折りたたみ）

  // ホームに出す項目
  const hc = h('<div class="card"><h2><span>ホームの表示</span></h2><p class="small muted" style="margin-top:0">ホームに出す項目を選べます。外しても記録は消えません。</p><button class="btn">表示する項目を選ぶ</button></div>');
  hc.querySelector('button').onclick = () => homeLayoutForm();
  g.appendChild(hc);

  // プロフィール
  const pf = h(`<div class="card"><h2><span>身体情報</span><span class="badge badge-init">初期設定値</span></h2>
    <div class="row"><div class="field"><label>身長（cm）</label><input name="height" type="number" inputmode="decimal" value="${profile.heightCm ?? ''}"></div>
    <div class="field"><label>開始体重（kg）</label><input name="start" type="number" inputmode="decimal" step="0.1" value="${profile.startWeight ?? ''}"></div></div>
    <div class="field"><label>開始日（任意）</label><input name="sdate" type="date" value="${profile.startDate || ''}"></div>
    <p class="small muted">開始体重は達成率の基準です。実測の体重記録とは別に管理されます。</p>
    <button class="btn btn-primary">保存</button></div>`);
  pf.querySelector('button').onclick = async () => {
    const heightCm = num(pf.querySelector('[name=height]').value), startWeight = num(pf.querySelector('[name=start]').value);
    if (!heightCm || heightCm < 100 || heightCm > 250) return toast('身長を確認してください', 'err');
    if (!startWeight || startWeight < 20 || startWeight > 300) return toast('開始体重を確認してください', 'err');
    await db.setSetting('profile', { heightCm, startWeight, startDate: pf.querySelector('[name=sdate]').value || null });
    toast('身体情報を保存しました');
  };
  g.appendChild(pf);

  // 生活スケジュール（4/30まで）
  const lf = h(`<div class="card"><h2><span>生活スケジュール</span><a href="#schedule?tab=habits" class="small">毎日の時間を変更 ›</a></h2>
    <p class="small muted" style="margin-top:0">期間の終わりと、筋トレの週の基本回数。起床・本業などの時間は「毎日の時間を変更」から。</p><button class="btn">基本設定を変更</button></div>`);
  lf.querySelector('button').onclick = async () => { const { lifeSettingsForm } = await import('./schedule.js'); await lifeSettingsForm(); };
  rare.appendChild(lf);

  // 目標
  const gc = h(`<div class="card"><h2><span>体重目標</span><button class="btn btn-sm" data-a="add">＋ 追加</button></h2><div class="list"></div>
    <p class="small muted" style="margin-bottom:0">70kgは通過点。達成後も新しい目標を追加して使い続けられます。</p></div>`);
  const gl = gc.querySelector('.list');
  if (!goals.length) gl.innerHTML = '<div class="empty">目標がありません</div>';
  goals.forEach((go) => {
    const r = h(`<div class="li"><div class="grow"><div class="t">${go.weight}kg ${go.label ? `<span class="small muted">${esc(go.label)}</span>` : ''}</div><div class="s">${go.date ? jpDateFull(go.date) + 'まで' : '期限なし'}</div></div><button class="icon-btn" data-a="e">✎</button><button class="icon-btn" data-a="d">🗑</button></div>`);
    r.querySelector('[data-a=e]').onclick = () => goalForm(go).then((ok) => ok && rerender(c));
    r.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('目標を削除', `${go.weight}kg の目標を削除します。`)) { await db.setSetting('goals', goals.filter((x) => x.id !== go.id)); rerender(c); } };
    gl.appendChild(r);
  });
  gc.querySelector('[data-a=add]').onclick = () => goalForm().then((ok) => ok && rerender(c));
  g.appendChild(gc);

  // トレーニング時間目標
  const tc = h(`<div class="card"><h2><span>トレーニング時間の目標</span><span class="badge ${timeGoal ? 'badge-init' : 'badge-todo'}">${timeGoal ? `${timeGoal}分/回` : '未設定'}</span></h2>
    <p class="small muted">未設定の間は、時間の達成率や未達成の判定を表示しません。成長は種目・重量・回数・セット数・継続で評価します。</p>
    <div class="row"><div class="field"><label>1回あたりの目標（分）</label><input name="tg" type="number" inputmode="numeric" value="${timeGoal ?? ''}" placeholder="未設定"></div>
    <button class="btn btn-primary" data-a="s" style="margin-bottom:12px">保存</button>${timeGoal ? '<button class="btn" data-a="c" style="margin-bottom:12px">未設定に戻す</button>' : ''}</div></div>`);
  tc.querySelector('[data-a=s]').onclick = async () => { const v = num(tc.querySelector('[name=tg]').value); if (v !== null && (v <= 0 || v > 600)) return toast('1〜600分で入力してください', 'err'); await db.setSetting('trainingTimeGoalMin', v); toast(v ? `目標 ${v}分 を設定しました` : '未設定にしました'); rerender(c); };
  const cl = tc.querySelector('[data-a=c]'); if (cl) cl.onclick = async () => { await db.setSetting('trainingTimeGoalMin', null); rerender(c); };
  rare.appendChild(tc);

  // 専属トレーナーの判定基準
  const tset = { ...DEFAULT_TRAINER_SETTINGS, ...((await db.getSetting('trainerSettings')) || {}) };
  const trc = h(`<div class="card"><h2><span>トレーナーの判定基準</span><span class="badge badge-init">変更可</span></h2>
    <p class="small muted">初期値は判定ルール仕様書の値です（タンパク質・睡眠6時間・頻度は研究や公的指針、その他は運用上の推測値）。変更は今日以降の判定に使われ、確定済みの過去の判定は書き換えません。</p>
    <div class="tset">${Object.entries(SETTING_LABELS).map(([k, [l, u]]) => `<label>${l}<span class="small muted">（${u}）</span></label><input class="inp" type="number" inputmode="decimal" step="any" name="${k}" value="${tset[k]}">`).join('')}</div>
    <div class="row" style="margin-top:10px"><button class="btn btn-primary" data-a="save">保存</button><button class="btn" data-a="reset">初期値に戻す</button></div>
    <p class="small muted" style="margin-bottom:0">トレーナーの判定は記録に基づく目安で、医療的な診断ではありません。痛みや体調不良が続く場合は医療機関を受診してください。</p></div>`);
  trc.querySelector('[data-a=save]').onclick = async () => {
    const out = {};
    for (const k of Object.keys(SETTING_LABELS)) { const v = num(trc.querySelector(`[name=${k}]`).value); if (v === null || v < 0) return toast(`${SETTING_LABELS[k][0]}を確認してください`, 'err'); out[k] = v; }
    if (out.kcalMinPct > out.kcalAchievePct || out.proteinMinGPerKg > out.proteinTargetGPerKg || out.sleepMinH > out.sleepTargetH || out.paceMinPct > out.paceMaxPct) return toast('最低ラインが目標を上回っています', 'err');
    if (out.evalHour < 5 || out.evalHour > 28) return toast('確定する時刻は5〜28で入力してください（25＝翌1時）', 'err');
    await db.setSetting('trainerSettings', out); toast('判定基準を保存しました');
  };
  trc.querySelector('[data-a=reset]').onclick = async () => { await db.setSetting('trainerSettings', { ...DEFAULT_TRAINER_SETTINGS }); toast('初期値に戻しました'); rerender(c); };
  rare.appendChild(trc);

  // コーチとの会話の履歴（相談チャット）
  const chat = (await db.getSetting('coachChat', [])) || [];
  const cc = h(`<div class="card"><h2><span>コーチとの会話</span><span class="small muted">${chat.length}件</span></h2>
    <p class="small muted">コーチ画面「相談」の会話の履歴です（最新300件）。消しても、相談から登録した記録（体重・筋トレ・食事など）は消えません。</p>
    <button class="btn btn-danger btn-sm" data-a="clearChat" ${chat.length ? '' : 'disabled'}>会話の履歴を消す</button></div>`);
  cc.querySelector('[data-a=clearChat]').onclick = async () => {
    if (!(await confirmDialog('会話の履歴を消す', `コーチとの会話${chat.length}件を消します。元に戻せません。記録（体重・筋トレ・食事など）は消えません。`))) return;
    await db.setSetting('coachChat', []); toast('会話の履歴を消しました'); rerender(c);
  };
  rare.appendChild(cc);

  // バックアップ
  const days = lastBackup ? Math.floor((Date.now() - new Date(lastBackup)) / 86400000) : null;
  const bc = h(`<div class="card"><h2><span>バックアップ・復元</span></h2>
    <p class="small ${days === null || days > 7 ? 'red' : 'muted'}">最終バックアップ：${lastBackup ? `${dateTime(lastBackup)}（${days}日前）` : 'まだ一度もありません'}</p>
    <p class="small muted">${syncOn ? 'データはこの端末と、同期している端末に保存されています。' : 'データはこの端末のブラウザ内にだけ保存されます。'}機種変更やブラウザのデータ消去に備えて、週1回はJSONを書き出し、ファイルアプリやiCloud Driveに保存してください。</p>
    <div class="row"><button class="btn btn-primary" data-a="json">JSONで書き出す</button><button class="btn" data-a="csv">CSVで書き出す</button><label class="btn">JSONから復元<input type="file" accept="application/json,.json" hidden></label></div>
    <p class="small muted" style="margin-bottom:0">復元は「追加・上書き」方式です。同じ記録は上書きされ、端末にだけある記録は消えません。思い出アルバムの写真は容量が大きいためここには含まれず、<a href="#album">思い出アルバム</a>の画面で別にバックアップします。</p></div>`);
  bc.querySelector('[data-a=json]').onclick = async () => {
    const data = await db.exportAll();
    download(`shintai-shinka-backup-${today()}.json`, JSON.stringify(data, null, 1));
    await db.setSetting('lastBackupAt', new Date().toISOString());
    toast('バックアップを書き出しました'); rerender(c);
  };
  bc.querySelector('[data-a=csv]').onclick = () => exportCSV();
  bc.querySelector('input[type=file]').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      const n = Object.values(json.data || {}).reduce((a, x) => a + (Array.isArray(x) ? x.length : 0), 0);
      const ok = await confirmDialog('バックアップから復元', `${json.exportedAt ? dateTime(json.exportedAt) : '日時不明'} のバックアップ（${n}件）を読み込みます。同じIDの記録は上書きされます。`, '復元する');
      if (!ok) return;
      const cnt = await db.importAll(json);
      toast(`${cnt}件を復元しました`); rerender(c);
    } catch (err) { toast(`復元できません：${err.message}`, 'err'); }
    e.target.value = '';
  };
  g.appendChild(bc);

  // REBUILD のデータ取り込み（v0.9.0）
  rare.appendChild(await rebuildImportCard(c));

  // バージョンと表示の意味
  g.appendChild(h(`<div class="card"><h2><span>アプリのバージョン</span><span class="small muted">v${APP_VERSION}</span></h2>
    <p class="small muted" style="margin:0 0 12px">アプリを開いた時に、自動で最新版に更新します。入力中は、終わってから更新します。</p>
    <button class="btn" data-a="upd">今すぐ最新版に更新</button>
    <p class="small muted" style="margin:12px 0 0;line-height:2">表示の意味：<span class="badge badge-real">実測</span> 本人が測った値／<span class="badge badge-est">推定</span> 計算式などによる推定／<span class="badge badge-pred">予測・提案</span> 今後の見込み／<span class="badge badge-init">初期設定値</span> 設定した基準値</p></div>`));
  c.appendChild(g);
  c.appendChild(foldCard('あまり使わない設定', '5件', rare, { cls: 'fold-plain' }));
  c.querySelector('[data-a=upd]').onclick = forceUpdate;
}

function goalForm(existing = null) {
  const go = existing || { weight: '', date: '', label: '' };
  const body = h(`<div><div class="row"><div class="field"><label>目標体重（kg）</label><input name="w" type="number" inputmode="decimal" step="0.1" value="${go.weight}"></div>
    <div class="field"><label>目標日（任意）</label><input name="d" type="date" value="${go.date || ''}"></div></div>
    <div class="field"><label>名前（任意）</label><input name="l" value="${esc(go.label || '')}" placeholder="例 中間目標"></div><p class="small red form-err" style="display:none"></p></div>`);
  return modal({ title: existing ? '目標を編集' : '目標を追加', body, draftKey: existing ? null : 'goal:new', actions: [{ label: 'キャンセル', value: false }, { label: '保存', cls: 'btn-primary', value: true, onClick: async (w) => {
    const weight = num(w.querySelector('[name=w]').value);
    if (!weight || weight < 20 || weight > 300) { const e = w.querySelector('.form-err'); e.textContent = '目標体重を確認してください'; e.style.display = ''; return false; }
    const goals = await db.getSetting('goals', []);
    const rec = { id: existing?.id || db.uid(), weight, date: w.querySelector('[name=d]').value || null, label: w.querySelector('[name=l]').value.trim() };
    await db.setSetting('goals', existing ? goals.map((x) => (x.id === existing.id ? rec : x)) : [...goals, rec]);
    toast('目標を保存しました');
  } }] });
}

async function exportCSV() {
  const q = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const lines = (rows) => rows.map((r) => r.map(q).join(',')).join('\r\n');
  const weights = await db.getAll('weights');
  const meas = await db.getAll('measurements');
  const sessions = await db.getAll('sessions');
  const exMap = await exerciseMap();
  const meals = await db.getAll('meals');
  const recs = await db.getAll('recovery');
  const parts = [
    '# 体重', lines([['日付', '体重kg', 'メモ'], ...weights.map((w) => [w.date, w.weight, w.note])]), '',
    '# 身体サイズ(cm)', lines([['日付', ...SIZE_FIELDS.map((f) => f.label), 'メモ'], ...meas.map((m) => [m.date, ...SIZE_FIELDS.map((f) => m[f.k]), m.note])]), '',
    '# 筋トレ', lines([['日付', '種目', '部位', 'セット', '重量kg', '回数', '時間(分)'], ...sessions.flatMap((s) => (s.entries || []).flatMap((e) => e.sets.map((st, i) => [s.date, exMap[e.exerciseId]?.name, exMap[e.exerciseId]?.part, i + 1, st.weight, st.reps, i === 0 ? s.durationMin : ''])))]), '',
    '# 食事', lines([['日付', '区分', '名前', 'kcal', 'P', 'F', 'C', '値の種類'], ...meals.map((m) => [m.date, m.mealType, m.name, m.kcal, m.p, m.f, m.c, m.source === 'label' ? '食品表示' : m.source === 'estimate' ? '推定' : m.source])]), '',
    '# 睡眠・体調', lines([['日付', '就寝', '起床', '夜の睡眠(分)', '仮眠(分)', '疲労', '筋肉痛', '筋肉痛の部位', '体調', '意欲', '痛み', '痛みの部位', '体調不良', 'メモ'], ...recs.map((r) => [r.date, r.bedTime, r.wakeTime, r.sleepMin, r.napMin, r.fatigue, r.soreness, (r.soreParts || []).join('・'), r.condition, r.motivation, r.pain ? 'あり' : '', (r.painParts || []).join('・'), r.sick ? 'あり' : '', r.note])]),
  ];
  download(`shintai-shinka-${today()}.csv`, '﻿' + parts.join('\r\n'), 'text/csv');
  toast('CSVを書き出しました');
}

function rerender(c) { c.innerHTML = ''; renderSettings(c); }

// REBUILD で書き出したファイルを読み込み、表ごとの件数を確認してから端末に保存する
async function rebuildImportCard(c) {
  const rb = await import('../rebuild.js');
  const stored = await rb.storedCounts();
  const total = Object.values(stored).reduce((a, n) => a + n, 0);
  const log = await db.getSetting('rebuildImports', []);
  const last = log[log.length - 1];
  const card = h(`<div class="card" id="rebuildImport"><h2><span>REBUILDのデータを取り込む</span><span class="small muted">${total ? `保存済み ${total}件` : '未取り込み'}</span></h2>
    <p class="small muted">REBUILDの「設定 → 書き出し」で保存したファイルを選んでください。暗号化したファイルは、書き出したときのパスフレーズで、このiPhoneの中だけで開きます（パスフレーズはどこにも送られません）。</p>
    <p class="small muted">取り込んだ記録は中身を変えずに保存します。何度取り込んでも同じ記録は増えず、このiPhoneにある記録は消えません。</p>
    ${last ? `<p class="small muted">前回の取り込み：${dateTime(last.at)}（REBUILDの書き出し ${last.exportedAt ? dateTime(last.exportedAt) : '日時不明'}）</p>` : ''}
    <div class="row"><label class="btn btn-primary">ファイルを選ぶ<input type="file" accept="application/json,.json" hidden></label></div></div>`);
  card.querySelector('input[type=file]').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      let json = JSON.parse(await f.text());
      if (rb.isEncrypted(json)) {
        const body = h(`<div><p class="small muted">REBUILDで書き出したときに決めたパスフレーズを入れてください。</p><div class="field"><label>パスフレーズ</label><input name="pp" type="password" autocomplete="off"></div><p class="small red form-err" style="display:none"></p></div>`);
        const okp = await modal({ title: '暗号化されたファイル', body, actions: [{ label: 'やめる', value: false }, { label: '開く', cls: 'btn-primary', value: true, onClick: (w) => (w.querySelector('[name=pp]').value ? true : false) }] });
        const pass = okp ? body.querySelector('[name=pp]').value : null;
        if (!pass) return;
        toast('ファイルを開いています…');
        json = await rb.decrypt(json, pass);
      }
      const info = rb.inspect(json);
      const sum = Object.values(info.counts).reduce((a, n) => a + n, 0);
      const list = Object.entries(rb.SECTIONS).map(([, sec]) => {
        const items = Object.keys(sec.tables).filter((t) => info.counts[t]).map((t) => `${rb.tableLabel(t)} ${info.counts[t]}件`);
        return items.length ? `【${sec.label}】${items.join('・')}` : '';
      }).filter(Boolean);
      const other = Object.keys(info.counts).filter((t) => !Object.values(rb.SECTIONS).some((s) => t in s.tables) && info.counts[t]);
      if (other.length) list.push(`【分類なし】${other.map((t) => `${t} ${info.counts[t]}件`).join('・')}`);
      const ok = await modal({ title: 'REBUILDのデータを取り込む', body: `<p class="muted">${esc(info.exportedAt ? dateTime(info.exportedAt) : '日時不明')} の書き出し（合計${sum}件）を保存します。</p>${list.map((x) => `<p class="small muted" style="margin:4px 0">${esc(x)}</p>`).join('')}`,
        actions: [{ label: 'キャンセル', value: false }, { label: '取り込む', cls: 'btn-primary', value: true }] });
      if (!ok) return;
      const res = await rb.importExport(json);
      const bad = Object.entries(res.counts).filter(([t, n]) => (res.stored[t] || 0) < n);
      if (bad.length) toast(`保存件数が合わない表があります：${bad.map(([t]) => rb.tableLabel(t)).join('・')}`, 'err');
      else toast(`${sum}件を取り込みました（保存後の件数も確認済み）`);
      rerender(c);
    } catch (err) { toast(`取り込めません：${err.message}`, 'err'); }
  };
  return card;
}
