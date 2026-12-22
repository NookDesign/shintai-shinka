// 写真管理（正面・側面・背面）— 端末内（IndexedDB）に保存。外へ出るのは、端末の同期を設定した時に暗号化したものだけ。
import * as db from '../db.js';
import { h, esc, today, jpDate, jpDateFull, signed, addDays, daysBetween, toast, modal, confirmDialog } from '../util.js';

const POSES = [['front', '正面'], ['side', '側面'], ['back', '背面']];
const poseLabel = (p) => (POSES.find((x) => x[0] === p) || [, p])[1];
const COMPARE = [['first', '初回'], ['14', '2週間'], ['31', '1か月'], ['92', '3か月'], ['pick', '日付指定']];

// 画像を縮小してJPEGに（長辺1280px）。保存容量を抑える。
async function compress(file, maxSide = 1280, quality = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => rej(new Error('画像を読み込めません')); i.src = url; });
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), hh = Math.round(img.naturalHeight * k);
    const cv = document.createElement('canvas'); cv.width = w; cv.height = hh;
    cv.getContext('2d').drawImage(img, 0, 0, w, hh);
    return { dataUrl: cv.toDataURL('image/jpeg', quality), w, h: hh };
  } finally { URL.revokeObjectURL(url); }
}

export async function photoTab(c) {
  const [photos, weights] = await Promise.all([db.getAll('photos'), db.getAll('weights')]);
  const wOn = (d) => weights.find((w) => w.date === d) || null;
  let pose = 'front', cmp = 'first', pickA = null, pickB = null;

  // 追加
  const add = h(`<div class="card"><h2><span>写真を追加</span><span class="small muted">端末に保存</span></h2>
    <div class="row" style="gap:8px;align-items:flex-end"><div class="field" style="flex:1 1 140px"><label>撮影日</label><input type="date" name="date" value="${today()}" max="${today()}"></div>
    <div class="field" style="flex:1 1 180px"><label>向き</label><div class="seg" data-g="addpose">${POSES.map(([v, l], i) => `<button data-v="${v}" class="${i === 0 ? 'active' : ''}">${l}</button>`).join('')}</div></div></div>
    <label class="btn btn-primary" style="margin-top:10px">📷 撮影・写真を選ぶ<input type="file" accept="image/*" hidden></label>
    <p class="small muted" style="margin:8px 0 0">写真はサーバーに送信されません。機種変更に備え、設定の「JSONで書き出す」で写真ごとバックアップできます。同じ日付・向きは1枚までです。</p></div>`);
  let addPose = 'front';
  add.querySelectorAll('[data-g=addpose] button').forEach((b) => { b.onclick = () => { addPose = b.dataset.v; add.querySelectorAll('[data-g=addpose] button').forEach((x) => x.classList.toggle('active', x === b)); }; });
  add.querySelector('input[type=file]').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    const date = add.querySelector('[name=date]').value;
    if (!date || date > today()) return toast('撮影日を正しく入力してください', 'err');
    const same = photos.find((p) => p.date === date && p.pose === addPose);
    if (same && !(await confirmDialog('写真を置き換え', `${jpDateFull(date)}の${poseLabel(addPose)}の写真は既にあります。新しい写真に置き換えますか？`, '置き換える'))) return;
    try {
      const img = await compress(f);
      await db.put('photos', { ...(same || {}), date, pose: addPose, ...img, source: 'photo' });
      toast(`${jpDate(date)}の${poseLabel(addPose)}写真を保存しました`);
      c.innerHTML = ''; photoTab(c);
    } catch (err) { toast(`保存できません：${err.message}`, 'err'); }
  };
  c.appendChild(add);

  // 比較
  const cmpCard = h(`<div class="card section-gap"><h2><span>写真比較</span></h2>
    <div class="row" style="gap:8px"><div class="seg" data-g="pose">${POSES.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div>
    <div class="seg" data-g="cmp">${COMPARE.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="pick-row"></div><div class="cmp-body"></div></div>`);
  c.appendChild(cmpCard);

  const cell = (p, tag) => {
    if (!p) return `<div class="cmp-cell"><div class="cmp-empty">写真なし</div></div>`;
    const w = wOn(p.date);
    return `<div class="cmp-cell"><div class="cmp-tag">${tag}</div><img src="${p.dataUrl}" alt="${esc(jpDate(p.date))}の${esc(poseLabel(p.pose))}" data-id="${p.id}">
      <div class="cmp-meta"><b>${jpDate(p.date)}</b><span>${w ? `${w.weight.toFixed(1)}kg <span class="badge badge-real">実測</span>` : '<span class="muted">体重未記録</span>'}</span></div></div>`;
  };

  const drawCompare = () => {
    cmpCard.querySelectorAll('[data-g=pose] button').forEach((b) => b.classList.toggle('active', b.dataset.v === pose));
    cmpCard.querySelectorAll('[data-g=cmp] button').forEach((b) => b.classList.toggle('active', b.dataset.v === cmp));
    const list = photos.filter((p) => p.pose === pose).sort((a, b) => a.date.localeCompare(b.date));
    const pickRow = cmpCard.querySelector('.pick-row'), body = cmpCard.querySelector('.cmp-body');
    pickRow.innerHTML = '';
    if (!list.length) { body.innerHTML = `<div class="empty">${poseLabel(pose)}の写真がまだありません</div>`; return; }
    let before = null, after = null, note = '';
    if (cmp === 'pick') {
      const opts = (sel) => list.map((p) => `<option value="${p.id}" ${p.id === sel ? 'selected' : ''}>${jpDateFull(p.date)}</option>`).join('');
      if (!list.find((p) => p.id === pickA)) pickA = list[0].id;
      if (!list.find((p) => p.id === pickB)) pickB = list[list.length - 1].id;
      pickRow.innerHTML = `<div class="row" style="gap:8px;margin-top:10px"><div class="field" style="flex:1 1 40%"><label>比べる写真</label><select data-k="a">${opts(pickA)}</select></div><div class="field" style="flex:1 1 40%"><label>最新側</label><select data-k="b">${opts(pickB)}</select></div></div>`;
      pickRow.querySelector('[data-k=a]').onchange = (e) => { pickA = e.target.value; drawCompare(); };
      pickRow.querySelector('[data-k=b]').onchange = (e) => { pickB = e.target.value; drawCompare(); };
      [before, after] = [list.find((p) => p.id === pickA), list.find((p) => p.id === pickB)];
      if (before.date > after.date) [before, after] = [after, before];
    } else if (cmp === 'first') {
      after = list[list.length - 1];
      before = list.length > 1 ? list[0] : null;
      if (!before) note = `${poseLabel(pose)}の写真が1枚だけです。2枚目を撮ると初回と比較できます。`;
    } else {
      const days = Number(cmp);
      after = list[list.length - 1];
      const target = addDays(after.date, -days), limit = addDays(after.date, -Math.round(days * 0.75));
      const cands = list.filter((p) => p.date <= limit);
      before = cands.length ? cands.reduce((a, b) => (Math.abs(daysBetween(b.date, target)) < Math.abs(daysBetween(a.date, target)) ? b : a)) : null;
      if (!before) note = `最新の写真（${jpDate(after.date)}）の約${COMPARE.find((x) => x[0] === cmp)[1]}前の写真がまだありません。撮り続けると比較できるようになります。`;
    }
    const wa = before && wOn(before.date), wb = after && wOn(after.date);
    const summary = before && after
      ? `<div class="cmp-sum">${daysBetween(before.date, after.date)}日間の変化　${wa && wb ? `体重 <b class="${wb.weight - wa.weight > 0 ? 'green' : wb.weight - wa.weight < 0 ? 'red' : ''}">${signed(wb.weight - wa.weight, 'kg')}</b>` : '<span class="muted small">体重はどちらかの日が未記録のため比較不可</span>'}</div>` : '';
    body.innerHTML = `${summary}<div class="cmp-grid">${cell(before, '以前')}${cell(after, '最新')}</div>${note ? `<p class="small muted" style="margin:8px 0 0">${note}</p>` : ''}`;
    body.querySelectorAll('img[data-id]').forEach((im) => { im.onclick = () => viewPhoto(photos.find((p) => p.id === im.dataset.id), c, wOn); });
  };
  cmpCard.querySelectorAll('[data-g] button').forEach((b) => { b.onclick = () => { if (b.parentElement.dataset.g === 'pose') pose = b.dataset.v; else cmp = b.dataset.v; drawCompare(); }; });
  drawCompare();

  // 一覧（日付ごと）
  const gal = h(`<div class="card section-gap"><h2><span>写真一覧</span><span class="small muted">${photos.length}枚</span></h2><div class="gal"></div></div>`);
  const dates = [...new Set(photos.map((p) => p.date))].sort().reverse();
  const g = gal.querySelector('.gal');
  if (!dates.length) g.innerHTML = '<div class="empty">まだ写真がありません。正面・側面・背面を同じ条件（時間帯・場所・明るさ）で撮ると比較しやすくなります。</div>';
  for (const d of dates) {
    const w = wOn(d);
    const row = h(`<div class="gal-day"><div class="gal-head"><b>${jpDate(d)}</b><span class="small muted">${w ? `${w.weight.toFixed(1)}kg（実測）` : '体重未記録'}</span></div>
      <div class="gal-row">${POSES.map(([v, l]) => { const p = photos.find((x) => x.date === d && x.pose === v); return p ? `<button class="gal-th" data-id="${p.id}"><img src="${p.dataUrl}" alt="${l}" loading="lazy"><span>${l}</span></button>` : `<div class="gal-th none"><span>${l}</span></div>`; }).join('')}</div></div>`);
    row.querySelectorAll('[data-id]').forEach((b) => { b.onclick = () => viewPhoto(photos.find((p) => p.id === b.dataset.id), c, wOn); });
    g.appendChild(row);
  }
  c.appendChild(gal);
}

async function viewPhoto(p, c, wOn) {
  if (!p) return;
  const w = wOn(p.date);
  const body = h(`<div><img src="${p.dataUrl}" alt="" style="width:100%;border-radius:12px;display:block;max-height:62vh;object-fit:contain;background:#0B1220">
    <p class="small muted" style="margin:8px 0 0">${jpDateFull(p.date)}・${poseLabel(p.pose)}・${w ? `${w.weight.toFixed(1)}kg（実測）` : '体重未記録'}</p></div>`);
  const r = await modal({ title: '写真', body, actions: [{ label: '削除', cls: 'btn-danger', value: 'del' }, { label: '閉じる', cls: 'btn-primary', value: null }] });
  if (r === 'del' && (await confirmDialog('写真を削除', `${jpDateFull(p.date)}の${poseLabel(p.pose)}写真を削除します。元に戻せません。`))) {
    await db.del('photos', p.id); toast('削除しました'); c.innerHTML = ''; photoTab(c);
  }
}
