// 成長ロードマップ画面（バルクアップ70）
import { h, esc, jpDate, jpDateFull, modal, toast, today, num } from '../util.js';
import { progressTabs } from './progressTabs.js';
import { getRoadmap, saveRoadmap, syncCompletion, getLog, addLog, getPhotos, setPhoto, weekRange, CRITERIA, defaultRoadmap, isValidDate } from '../roadmap.js';

const STATUS = { done: '完了', current: '進行中', locked: '未到達', skipped: '手動で移行' };
const STAGE = (i, ph) => (ph.final ? '最終目標' : `第${i + 1}段階`);

// オリジナルの段階イラスト（外部画像を使わない）
const ART = {
  // 各イラストは輪郭にネオングリーンの縁取り
  p1: `<circle cx="60" cy="68" r="26" fill="url(#m)" stroke="#2B3A51"/><path d="M44 50c0-14 32-14 32 0" fill="none" stroke="#3A5578" stroke-width="7" stroke-linecap="round"/><ellipse cx="52" cy="60" rx="7" ry="4" fill="#ffffff22"/>`,
  p2: `<rect x="22" y="56" width="76" height="8" rx="4" fill="#3A5578"/><rect x="18" y="40" width="12" height="40" rx="4" fill="url(#m)" stroke="#2B3A51"/><rect x="90" y="40" width="12" height="40" rx="4" fill="url(#m)" stroke="#2B3A51"/><rect x="30" y="46" width="8" height="28" rx="3" fill="#2B3A51"/><rect x="82" y="46" width="8" height="28" rx="3" fill="#2B3A51"/>`,
  p3: `<rect x="8" y="58" width="104" height="5" rx="2.5" fill="#3A5578"/><rect x="14" y="36" width="9" height="50" rx="3" fill="url(#m)"/><rect x="25" y="42" width="7" height="38" rx="3" fill="#2B3A51"/><rect x="97" y="36" width="9" height="50" rx="3" fill="url(#m)"/><rect x="88" y="42" width="7" height="38" rx="3" fill="#2B3A51"/><path d="M40 96h40" stroke="#39ff8855" stroke-width="2"/>`,
  p4: `<path d="M6 96 44 46l16 18 14-26 40 58z" fill="url(#m)" stroke="#2B3A51"/><path d="M74 38 66 54l8-4 6 6z" fill="#E8F3FCcc"/><circle cx="92" cy="28" r="8" fill="#78BDE833"/>`,
  p5: `<path d="M40 100V22" stroke="#A6B3C5" stroke-width="3"/><g transform="translate(42 24)">${[0, 1, 2, 3].map((r) => [0, 1, 2, 3, 4].map((c) => ((r + c) % 2 ? '' : `<rect x="${c * 9}" y="${r * 8}" width="9" height="8" fill="#ffffff"/>`)).join('')).join('')}<rect width="45" height="32" fill="none" stroke="#e8ece966"/></g>`,
};
// 既定の段階写真（本人提供の参考画像から切り抜き）。無い場合はイラスト
const DEFAULT_PHOTO = { p1: 'images/roadmap/p1.jpg', p2: 'images/roadmap/p2.jpg', p3: 'images/roadmap/p3.jpg', p4: 'images/roadmap/p4.jpg', p5: 'images/roadmap/p5.jpg' };
function artSvg(id) {
  if (DEFAULT_PHOTO[id]) return `<img src="${DEFAULT_PHOTO[id]}" alt="" loading="eager">`;
  return artIllust(id);
}
function artIllust(id) {
  return `<svg viewBox="0 0 120 110" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs>
    <radialGradient id="g" cx="50%" cy="45%" r="65%"><stop offset="0" stop-color="#4B8FC4"/><stop offset=".5" stop-color="#162033"/><stop offset="1" stop-color="#0B1220"/></radialGradient>
    <linearGradient id="m" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3A5578"/><stop offset="1" stop-color="#101827"/></linearGradient></defs>
    <rect width="120" height="110" fill="url(#g)"/><g stroke="#39ff8877" stroke-width="1">${ART[id] || ART.p1}</g></svg>`;
}

const ICON = {
  flag: '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M5 21V4m0 0h11l-2 4 2 4H5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>',
};

export async function renderRoadmap(c) {
  document.body.classList.add('rm-theme');
  const rm = await getRoadmap();
  const { ev, added } = await syncCompletion(rm);
  const photos = await getPhotos();
  if (added.length) setTimeout(() => toast(`🏁 「${added.join('」「')}」を達成！`, 'pr'), 300);

  c.appendChild(progressTabs('roadmap'));
  const wrap = h('<div class="rm"></div>');
  wrap.appendChild(h(`<header class="rm-head"><div class="rm-brand">${esc(rm.title || 'バルクアップ70')}</div><p class="rm-sub">70kg達成までの成長ロードマップ</p></header>`));
  wrap.appendChild(h(`<div class="rm-sec"><h2>あなたの成長ロードマップ</h2><span>タップで詳細</span></div>`));

  const list = h('<ol class="rm-list"></ol>');
  ev.phases.forEach((p) => {
    const { ph, i, status } = p;
    const photo = photos[ph.id]?.src;
    const period = ph.final ? `目標日 ${jpDate(ph.end)}` : `${weekRange(rm, ph)}・${jpDate(ph.start).replace(/（.）/, '')}〜${jpDate(ph.end).replace(/（.）/, '')}`;
    const li = h(`<li class="rm-item st-${status}${ph.final ? ' final' : ''}">
      <div class="rm-rail"><span class="rm-dot">${ph.final ? ICON.flag : status === 'done' ? '✓' : ''}</span></div>
      <button class="rm-card" aria-label="${esc(STAGE(i, ph))} ${esc(ph.name)}の詳細">
        <div class="rm-img">${photo ? `<img src="${photo}" alt="">` : artSvg(ph.id)}</div>
        <div class="rm-body">
          <div class="rm-stage">${esc(STAGE(i, ph))}<em>${STATUS[status]}${p.overdue ? `・${p.overdue}日超過` : ''}</em></div>
          <div class="rm-name">${esc(ph.name)}</div>
          <div class="rm-period">${esc(period)}</div>
          <div class="rm-goal">${goalLine(ph, p)}</div>
          <div class="rm-bar"><div style="width:${p.pct}%"></div></div>
        </div>
        <div class="rm-pct">${p.pct}<small>%</small></div>
      </button></li>`);
    li.querySelector('.rm-card').onclick = () => openDetail(rm, p, photos, c);
    list.appendChild(li);
  });
  wrap.appendChild(list);

  // 現在地の要約（実記録に基づく）
  const cur = ev.phases[ev.currentIdx];
  const doneN = ev.phases.filter((p) => p.status === 'done').length;
  const sum = h(`<div class="rm-panel">
    <div class="rm-now"><span>現在の段階</span><b>${cur ? `${esc(STAGE(cur.i, cur.ph))}｜${esc(cur.ph.name)}` : 'すべて完了'}</b>
      ${cur && cur.notStarted ? `<small>${jpDate(cur.from)}から判定を開始</small>` : ''}${rm.manualFrom ? '<small class="rm-warn">手動で設定中</small>' : ''}</div>
    <div class="rm-stats">
      <div><span>最新の体重</span><b>${ev.latest ? `${ev.latest.weight.toFixed(1)}<small>kg</small>` : '—'}</b><i>${ev.latest ? `${jpDate(ev.latest.date)}・実測` : '未記録'}</i></div>
      <div><span>完了した段階</span><b>${doneN}<small>/${ev.phases.length}</small></b><i>達成条件で自動判定</i></div>
    </div>
    ${cur ? `<div class="rm-next"><span>次にやること</span>${cur.items.filter((x) => !x.met).map((x) => `<p>${esc(x.label)}：あと <b>${remain(x)}</b></p>`).join('') || '<p>条件はすべて達成済み。完了を記録します。</p>'}</div>` : ''}
    <div class="rm-actions"><button class="btn btn-sm" data-a="manual">段階を手動で変更</button><button class="btn btn-sm" data-a="plan">期間の初期案</button><button class="btn btn-sm" data-a="log">変更履歴</button><label class="btn btn-sm">写真をまとめて設定<input type="file" accept="image/*" multiple hidden data-a="bulk"></label></div>
  </div>`);
  sum.querySelector('[data-a=manual]').onclick = () => manualDialog(rm, ev, c);
  sum.querySelector('[data-a=plan]').onclick = () => planDialog(rm, c);
  sum.querySelector('[data-a=log]').onclick = () => logDialog();
  // 選んだ順に第1段階→最終目標へ割り当て（写真は端末内に保存）
  sum.querySelector('[data-a=bulk]').onchange = async (e) => {
    const files = [...e.target.files].slice(0, rm.phases.length); if (!files.length) return;
    try {
      for (let k = 0; k < files.length; k++) await setPhoto(rm.phases[k].id, await resizeImage(files[k]));
      await addLog({ type: 'photo', text: `写真を${files.length}枚まとめて設定（第1段階から順に）` });
      toast(`写真を${files.length}枚設定しました`); rerender();
    } catch (_) { toast('写真を読み込めませんでした', 'err'); }
  };
  wrap.appendChild(sum);
  wrap.appendChild(h('<p class="rm-note">進捗は体重・筋トレ・食事・身体サイズの実際の記録だけから計算します。目標体重は開始体重と目標（設定画面）を結んだ「計画値」で、予測ではありません。</p>'));
  c.appendChild(wrap);
}

// カードに出す目標（体重＋主な条件）。達成済みの条件は緑
function goalLine(ph, p) {
  const c = ph.criteria || {};
  const met = (k) => p.status !== 'locked' && p.items.find((x) => x.key === k)?.met;
  const parts = [];
  if (c.weight) parts.push(`<b class="${met('weight') || p.status === 'done' ? 'ok' : ''}">${Number(c.weight).toFixed(1)}kg</b>`);
  const sub = c.prCount ? ['prCount', `自己ベスト${c.prCount}種目`] : c.trainDays ? ['trainDays', `筋トレ${c.trainDays}日`] : null;
  if (sub) parts.push(`<span class="${met(sub[0]) || p.status === 'done' ? 'ok' : ''}">${esc(sub[1])}</span>`);
  return parts.length ? `<i>目標</i>${parts.join('<span class="sep">・</span>')}` : '';
}

function remain(x) {
  if (x.key === 'weight') return x.actual == null ? `実測を記録（目標 ${x.target.toFixed(1)}kg）` : `${(x.target - x.actual).toFixed(1)}kg（目標 ${x.target.toFixed(1)}kg）`;
  return `${x.target - x.actual}${x.unit}（${x.actual}/${x.target}${x.unit}）`;
}

const rerender = () => import('../app.js').then((m) => m.refresh());

function openDetail(rm, p, photos, c) {
  const { ph, i, status } = p;
  const photo = photos[ph.id];
  const body = h(`<div class="rm-detail st-${status}">
    <div class="rm-dhead"><div class="rm-dimg">${photo ? `<img src="${photo.src}" alt="">` : artSvg(ph.id)}</div>
      <div><div class="rm-stage">${esc(STAGE(i, ph))}</div><span class="rm-badge">${STATUS[status]}</span>
      <div class="rm-dperiod">${ph.final ? '' : `${esc(weekRange(rm, ph))}<br>`}${jpDateFull(ph.start)}〜${jpDateFull(ph.end)}</div></div></div>
    ${p.overdue ? `<p class="rm-warn small">予定の終了日から${p.overdue}日経過しています。条件を満たすまで次の段階には進みません。</p>` : ''}
    <h4>この段階の目標</h4><ul>${ph.goals.map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
    <h4>具体的な取り組み</h4><ul>${(ph.actions || []).map((g) => `<li>${esc(g)}</li>`).join('')}</ul>
    <h4>達成条件と現在の状況 <span class="rm-dpct">${p.pct}%</span></h4>
    ${status === 'locked' ? '<p class="muted small">前の段階を完了すると判定が始まります。</p>' : ''}
    <div class="rm-crit">${p.items.map((x) => `<div class="rm-ci ${x.met ? 'met' : ''}"><div><span>${esc(x.label)}</span><b>${status === 'locked' ? `目標 ${fmtV(x, x.target)}` : `${x.actual == null ? '未記録' : fmtV(x, x.actual)} / ${fmtV(x, x.target)}`}</b></div><div class="rm-bar"><div style="width:${status === 'locked' ? 0 : Math.round(x.ratio * 100)}%"></div></div><small>${esc(x.desc)}${x.key === 'weight' ? '（目標値は計画値）' : ''}</small></div>`).join('')}</div>
    ${p.done ? `<p class="small rm-ok">✓ ${jpDateFull(p.done.date)}に完了（${esc(p.done.snapshot || '')}）</p>` : ''}
    ${status !== 'locked' && !p.done ? `<p class="muted small">集計開始日：${jpDateFull(p.from)}</p>` : ''}
    <div class="rm-dact"><label class="btn btn-sm">写真を設定<input type="file" accept="image/*" hidden></label>${photo ? '<button class="btn btn-sm btn-ghost" data-a="rmphoto">写真を外す</button>' : ''}<button class="btn btn-sm" data-a="edit">期間・目標・条件を編集</button></div>
  </div>`);
  body.querySelector('input[type=file]').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { await setPhoto(ph.id, await resizeImage(f)); await addLog({ type: 'photo', phaseId: ph.id, text: `「${ph.name}」の写真を設定` }); toast('写真を設定しました'); closeModal(); rerender(c); }
    catch (err) { toast('写真を読み込めませんでした', 'err'); }
  };
  const rmBtn = body.querySelector('[data-a=rmphoto]');
  if (rmBtn) rmBtn.onclick = async () => { await setPhoto(ph.id, null); await addLog({ type: 'photo', phaseId: ph.id, text: `「${ph.name}」の写真を外す` }); closeModal(); rerender(c); };
  body.querySelector('[data-a=edit]').onclick = () => { closeModal(); setTimeout(() => editDialog(rm, i, c), 220); };
  modal({ title: ph.name, body, actions: [{ label: '閉じる', value: null }] });
}
const fmtV = (x, v) => (x.key === 'weight' ? `${Number(v).toFixed(1)}kg` : `${v}${x.unit}`);
function closeModal() { const w = document.querySelector('.modal-wrap.show'); if (w) w.dispatchEvent(new MouseEvent('click', { bubbles: true })); }

function resizeImage(file, max = 640) {
  return new Promise((resolve, reject) => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas'); cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height); URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', 0.82));
    };
    img.onerror = reject; img.src = url;
  });
}

function editDialog(rm, i, c) {
  const ph = rm.phases[i];
  const crit = Object.keys(CRITERIA).map((k) => `<div class="field"><label>${esc(CRITERIA[k].label)}（${CRITERIA[k].unit}・空欄＝条件にしない）</label><input type="number" inputmode="decimal" step="${k === 'weight' ? '0.1' : '1'}" data-c="${k}" value="${ph.criteria?.[k] ?? ''}"></div>`).join('');
  const body = h(`<div class="compact">
    <div class="field"><label>段階名</label><input data-f="name" value="${esc(ph.name)}"></div>
    <div class="row"><div class="field"><label>開始日</label><input type="date" data-f="start" value="${ph.start}"></div><div class="field"><label>終了予定日</label><input type="date" data-f="end" value="${ph.end}"></div></div>
    <div class="field"><label>目標（1行に1つ）</label><textarea rows="4" data-f="goals">${esc(ph.goals.join('\n'))}</textarea></div>
    <div class="field"><label>具体的な取り組み（1行に1つ）</label><textarea rows="4" data-f="actions">${esc((ph.actions || []).join('\n'))}</textarea></div>
    <h4 class="rm-h4">達成条件</h4>${crit}</div>`);
  modal({ title: `${ph.name}を編集`, body, draftKey: `roadmap:${ph.id || ph.name}`, actions: [{ label: 'キャンセル', value: null }, { label: '保存', cls: 'btn-primary', onClick: async () => {
    const g = (f) => body.querySelector(`[data-f=${f}]`).value.trim();
    const start = g('start'), end = g('end');
    if (!g('name')) { toast('段階名を入力してください', 'err'); return false; }
    if (!isValidDate(start) || !isValidDate(end) || end < start) { toast('期間が正しくありません（終了日は開始日以降）', 'err'); return false; }
    const criteria = {};
    body.querySelectorAll('[data-c]').forEach((el) => { const v = num(el.value); if (v != null && v > 0) criteria[el.dataset.c] = el.dataset.c === 'weight' ? v : Math.round(v); });
    if (!Object.keys(criteria).length) { toast('達成条件を1つ以上入れてください', 'err'); return false; }
    const before = JSON.stringify(ph);
    Object.assign(ph, { name: g('name'), start, end, goals: g('goals').split('\n').map((s) => s.trim()).filter(Boolean), actions: g('actions').split('\n').map((s) => s.trim()).filter(Boolean), criteria });
    if (i === 0) rm.startDate = start;
    if (before !== JSON.stringify(ph)) await saveRoadmap(rm, `「${ph.name}」を編集（期間 ${start}〜${end}）`);
    toast('保存しました'); rerender(c);
  } }] });
}

function manualDialog(rm, ev, c) {
  const opts = ev.phases.filter((p) => p.status !== 'done').map((p) => `<button class="btn btn-block rm-opt" data-i="${p.i}">${esc(STAGE(p.i, p.ph))}｜${esc(p.ph.name)}${p.status === 'current' ? '（現在）' : ''}</button>`).join('');
  const body = h(`<div><p class="muted small">通常は達成条件で自動的に進みます。実際の状況に合わせて現在の段階を変えたいときだけ使ってください。完了済みの記録は変わりません。手動で飛ばした段階は「手動で移行」と表示し、完了扱いにはしません。</p>
    <div class="rm-opts">${opts}</div>${rm.manualFrom ? '<button class="btn btn-block btn-ghost" data-auto>自動判定に戻す</button>' : ''}</div>`);
  const pick = async (idx) => {
    rm.manualFrom = idx; rm.manualAt = today();
    await saveRoadmap(rm);
    await addLog({ type: 'manual', phaseId: idx == null ? null : rm.phases[idx].id, text: idx == null ? '現在の段階を自動判定に戻す' : `現在の段階を「${rm.phases[idx].name}」に手動で変更` });
    closeModal(); toast('現在の段階を変更しました'); rerender(c);
  };
  body.querySelectorAll('[data-i]').forEach((b) => { b.onclick = () => pick(Number(b.dataset.i)); });
  const a = body.querySelector('[data-auto]'); if (a) a.onclick = () => pick(null);
  modal({ title: '段階を手動で変更', body, actions: [{ label: '閉じる', value: null }] });
}

function planDialog(rm, c) {
  const body = h(`<div><p class="muted small">期間・目標・達成条件を初期案で作り直します。完了の記録と変更履歴、写真はそのまま残ります。個別の調整は各段階の詳細から「編集」で行えます。</p>
    <div class="rm-opts"><button class="btn btn-block rm-opt" data-m="goal">目標日に合わせる${rm.mode === 'goal' ? '（現在）' : ''}<br><small class="muted">基礎4週→筋肥大は60kg目標日まで→筋力向上4週→仕上げは70kg目標日まで</small></button>
    <button class="btn btn-block rm-opt" data-m="w12">12週構成${rm.mode === 'w12' ? '（現在）' : ''}<br><small class="muted">1〜4週・5〜8週・9〜10週・11〜12週</small></button></div></div>`);
  body.querySelectorAll('[data-m]').forEach((b) => { b.onclick = async () => {
    const nr = await defaultRoadmap(b.dataset.m);
    nr.manualFrom = rm.manualFrom ?? null; nr.manualAt = rm.manualAt; nr.title = rm.title;
    await saveRoadmap(nr, `期間を初期案「${b.dataset.m === 'w12' ? '12週構成' : '目標日に合わせる'}」で作り直し`);
    closeModal(); toast('期間を更新しました'); rerender(c);
  }; });
  modal({ title: '期間の初期案', body, actions: [{ label: '閉じる', value: null }] });
}

async function logDialog() {
  const log = (await getLog()).slice().reverse();
  const body = h(`<div class="rm-log">${log.length ? log.map((e) => `<div class="kv"><span>${esc(e.text)}${e.snapshot ? `<br><small class="muted">${esc(e.snapshot)}</small>` : ''}</span><span class="muted small">${esc(localTime(e.at))}</span></div>`).join('') : '<p class="muted">履歴はまだありません。</p>'}</div>`);
  modal({ title: '進捗の変更履歴', body, actions: [{ label: '閉じる', value: null }] });
}
function localTime(iso) { const d = new Date(iso); const p = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; }
