// 滑らかな曲線グラフ（SVG・単調3次ベジェ。実測点は変更せず、線は表示上の補間のみ）
import { esc, jpDate, parseDate } from './util.js';

let gid = 0;

// 画面に表示されて幅が決まってから描く（幅0で描くと文字が横に伸びる）。幅が変わったら描き直す（iPadの回転など）
function whenSized(container, draw) {
  const w = container.clientWidth;
  if (!container.isConnected || !w) {
    const tries = (container._sizeTries = (container._sizeTries || 0) + 1);
    if (tries < 60) { requestAnimationFrame(draw); return false; }
  }
  container._sizeTries = 0;
  container._lastW = container.clientWidth;
  if (!container._ro && window.ResizeObserver) {
    container._ro = new ResizeObserver(() => { const nw = container.clientWidth; if (nw && Math.abs(nw - (container._lastW || 0)) > 8 && container._redraw) container._redraw(); });
    container._ro.observe(container);
  }
  return true;
}

// Fritsch–Carlson 単調補間 → ベジェ制御点（オーバーシュートしない）
function monotonePath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M${pts[0].x},${pts[0].y}`;
  const dx = [], dy = [], m = [], t = new Array(n);
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1].x - pts[i].x; dy[i] = pts[i + 1].y - pts[i].y; m[i] = dx[i] === 0 ? 0 : dy[i] / dx[i]; }
  t[0] = m[0]; t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : (m[i - 1] + m[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) { t[i] = 0; t[i + 1] = 0; continue; }
    const a = t[i] / m[i], b = t[i + 1] / m[i], s = a * a + b * b;
    if (s > 9) { const k = 3 / Math.sqrt(s); t[i] = k * a * m[i]; t[i + 1] = k * b * m[i]; }
  }
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${pts[i].x + h},${pts[i].y + t[i] * h} ${pts[i + 1].x - h},${pts[i + 1].y - t[i + 1] * h} ${pts[i + 1].x},${pts[i + 1].y}`;
  }
  return d;
}

/**
 * lineChart(container, { points:[{date:'YYYY-MM-DD', value:Number}], unit, goal:{value,label}, height, digits })
 */
export function lineChart(container, opts) {
  container._redraw = () => lineChart(container, opts);
  if (!whenSized(container, container._redraw)) return;
  const { points = [], unit = '', goal = null, height = 220, digits = 1, color = 'var(--blue)', emptyText = 'まだ記録がありません', axisFmt = null, valFmt = null, legend = null } = opts;
  container.innerHTML = '';
  container.classList.add('chart');
  if (!points.length) { container.innerHTML = `<div class="chart-empty">${esc(emptyText)}</div>`; return; }
  const W = Math.max(container.clientWidth || 320, 260), H = height;
  const pad = { l: 40, r: 16, t: 16, b: 26 };
  const xs = points.map((p) => parseDate(p.date).getTime());
  let x0 = Math.min(...xs), x1 = Math.max(...xs);
  if (x0 === x1) { x0 -= 86400000 * 3; x1 += 86400000 * 3; }
  const vals = points.map((p) => p.value);
  if (goal && Number.isFinite(goal.value)) vals.push(goal.value);
  let y0 = Math.min(...vals), y1 = Math.max(...vals);
  if (y1 - y0 < 1) { const mid = (y0 + y1) / 2; y0 = mid - 0.5; y1 = mid + 0.5; }
  const span = y1 - y0; y0 -= span * 0.15; y1 += span * 0.15;
  const sx = (t) => pad.l + ((t - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const sy = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const pts = points.map((p, i) => ({ x: +sx(xs[i]).toFixed(1), y: +sy(p.value).toFixed(1), p }));
  const line = monotonePath(pts);
  const area = `${line} L${pts[pts.length - 1].x},${H - pad.b} L${pts[0].x},${H - pad.b} Z`;
  const id = `g${++gid}`;
  // 目盛
  const ticks = 4; let grid = '';
  for (let i = 0; i <= ticks; i++) {
    const v = y0 + ((y1 - y0) * i) / ticks, y = sy(v);
    grid += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" class="grid"/><text x="${pad.l - 6}" y="${y + 4}" class="axis" text-anchor="end">${axisFmt ? esc(axisFmt(v)) : v.toFixed(span < 5 ? 1 : 0)}</text>`;
  }
  const first = points[0].date, last = points[points.length - 1].date;
  const xl = `<text x="${pad.l}" y="${H - 6}" class="axis">${jpDate(first).replace(/（.）/, '')}</text><text x="${W - pad.r}" y="${H - 6}" class="axis" text-anchor="end">${jpDate(last).replace(/（.）/, '')}</text>`;
  const goalLine = goal && Number.isFinite(goal.value) ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${sy(goal.value)}" y2="${sy(goal.value)}" class="goal-line"/><text x="${W - pad.r}" y="${sy(goal.value) - 5}" class="goal-text" text-anchor="end">${esc(goal.label || '目標')} ${goal.value}${unit}</text>` : '';
  const dots = pts.map((q, i) => `<circle cx="${q.x}" cy="${q.y}" r="${i === pts.length - 1 ? 0 : 2.5}" class="dot"/>`).join('');
  const lp = pts[pts.length - 1];
  container.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none" role="img">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#78BDE8" stop-opacity="0.35"/><stop offset="100%" stop-color="#78BDE8" stop-opacity="0"/></linearGradient></defs>
      ${grid}${xl}${goalLine}
      <path d="${area}" fill="url(#${id})" class="area"/>
      <path d="${line}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" class="line"/>
      ${dots}
      <circle cx="${lp.x}" cy="${lp.y}" r="9" class="last-halo"/><circle cx="${lp.x}" cy="${lp.y}" r="5" class="last-dot"/>
      <line class="cursor" x1="0" x2="0" y1="${pad.t}" y2="${H - pad.b}" style="display:none"/>
      <circle class="cursor-dot" r="5" style="display:none"/>
    </svg>
    <div class="chart-tip" style="display:none"></div>
    <div class="chart-legend"><span><i class="lg-dot"></i>${esc(legend || '実測値')}</span><span><i class="lg-line"></i>曲線は表示上の補間</span></div>`;
  const svg = container.querySelector('svg'), tip = container.querySelector('.chart-tip');
  const cur = svg.querySelector('.cursor'), cd = svg.querySelector('.cursor-dot');
  const show = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    let best = pts[0];
    for (const q of pts) if (Math.abs(q.x - x) < Math.abs(best.x - x)) best = q;
    cur.setAttribute('x1', best.x); cur.setAttribute('x2', best.x); cur.style.display = '';
    cd.setAttribute('cx', best.x); cd.setAttribute('cy', best.y); cd.style.display = '';
    tip.innerHTML = `<b>${valFmt ? esc(valFmt(best.p.value)) : best.p.value.toFixed(digits) + esc(unit)}</b><span>${jpDate(best.p.date)}${best.p.note ? ' ・' + esc(best.p.note) : ''}</span>`;
    tip.style.display = '';
    const left = (best.x / W) * rect.width;
    tip.style.left = `${Math.min(Math.max(left, 60), rect.width - 60)}px`;
  };
  const hide = () => { cur.style.display = 'none'; cd.style.display = 'none'; tip.style.display = 'none'; };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', hide);
}

// 期間切り替え付きチャート
export const PERIODS = [
  { id: '2w', label: '2週', days: 14 },
  { id: '1m', label: '1か月', days: 31 },
  { id: '3m', label: '3か月', days: 92 },
  { id: 'all', label: '全期間', days: null },
];
export function periodChart(container, getOpts, initial = '1m') {
  container.innerHTML = `<div class="seg period"></div><div class="chart-box"></div>`;
  const seg = container.querySelector('.seg'), box = container.querySelector('.chart-box');
  let current = initial;
  const draw = () => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.p === current));
    const p = PERIODS.find((x) => x.id === current);
    const o = getOpts();
    let pts = o.points;
    if (p.days && pts.length) {
      const last = parseDate(pts[pts.length - 1].date).getTime();
      pts = pts.filter((q) => parseDate(q.date).getTime() >= last - p.days * 86400000);
    }
    lineChart(box, { ...o, points: pts });
  };
  PERIODS.forEach((p) => {
    const b = document.createElement('button'); b.textContent = p.label; b.dataset.p = p.id;
    b.onclick = () => { current = p.id; draw(); };
    seg.appendChild(b);
  });
  draw();
  return { redraw: draw };
}

// 横棒（部位別頻度など）
export function barList(container, items, unit = '') {
  const max = Math.max(1, ...items.map((i) => i.value));
  container.innerHTML = items.length ? items.map((i) => `
    <div class="bar-row"><span class="bar-label">${esc(i.label)}</span><div class="bar-track"><div class="bar-fill" style="width:${(i.value / max) * 100}%"></div></div><span class="bar-val">${i.value}${esc(unit)}</span></div>`).join('')
    : '<div class="chart-empty">データがありません</div>';
}

/**
 * 縦棒グラフ（週次・月次の比較用）。値が null の棒は「未記録」として空欄（0として描かない）。
 * barChart(container, { bars:[{label, value, note, highlight}], unit, digits, height, target:{value,label}, emptyText })
 */
export function barChart(container, opts) {
  container._redraw = () => barChart(container, opts);
  if (!whenSized(container, container._redraw)) return;
  const { bars = [], unit = '', digits = 0, height = 180, target = null, emptyText = 'まだ記録がありません', color = '#78BDE8', axisFmt = null } = opts;
  container.innerHTML = '';
  container.classList.add('chart');
  if (!bars.some((b) => b.value != null)) { container.innerHTML = `<div class="chart-empty">${esc(emptyText)}</div>`; return; }
  const W = Math.max(container.clientWidth || 320, 260), H = height;
  const pad = { l: 40, r: 10, t: 16, b: 24 };
  const vals = bars.filter((b) => b.value != null).map((b) => b.value);
  if (target && Number.isFinite(target.value)) vals.push(target.value);
  const y1 = Math.max(...vals, 0) * 1.15 || 1;
  const sy = (v) => pad.t + (1 - v / y1) * (H - pad.t - pad.b);
  const n = bars.length, slot = (W - pad.l - pad.r) / n, bw = Math.min(30, slot * 0.6);
  const id = `b${++gid}`;
  let grid = '';
  for (let i = 0; i <= 3; i++) { const v = (y1 * i) / 3, y = sy(v); grid += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y}" y2="${y}" class="grid"/><text x="${pad.l - 6}" y="${y + 4}" class="axis" text-anchor="end">${axisFmt ? esc(axisFmt(v)) : v >= 10000 ? Math.round(v / 1000) + 'k' : v.toFixed(v < 10 ? 1 : 0)}</text>`; }
  const every = Math.ceil(n / 6);
  const rects = bars.map((b, i) => {
    const cx = pad.l + slot * i + slot / 2;
    const lbl = i % every === 0 || i === n - 1 ? `<text x="${cx}" y="${H - 6}" class="axis" text-anchor="middle">${esc(b.label)}</text>` : '';
    if (b.value == null) return `${lbl}<rect x="${cx - bw / 2}" y="${H - pad.b - 3}" width="${bw}" height="3" rx="1.5" class="bar-none"/>`;
    const y = sy(b.value), hh = Math.max(2, H - pad.b - y);
    return `${lbl}<rect x="${cx - bw / 2}" y="${H - pad.b - hh}" width="${bw}" height="${hh}" rx="5" fill="url(#${id})" class="bar${b.highlight ? ' bar-hl' : ''}" data-i="${i}"/>`;
  }).join('');
  const tl = target && Number.isFinite(target.value) ? `<line x1="${pad.l}" x2="${W - pad.r}" y1="${sy(target.value)}" y2="${sy(target.value)}" class="goal-line"/><text x="${W - pad.r}" y="${sy(target.value) - 5}" class="goal-text" text-anchor="end">${esc(target.label || '目標')} ${target.value.toLocaleString()}${esc(unit)}</text>` : '';
  container.innerHTML = `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" preserveAspectRatio="none" role="img">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${color}" stop-opacity="0.95"/><stop offset="100%" stop-color="${color}" stop-opacity="0.35"/></linearGradient></defs>
    ${grid}${rects}${tl}</svg><div class="chart-tip" style="display:none"></div>`;
  const svg = container.querySelector('svg'), tip = container.querySelector('.chart-tip');
  const show = (clientX) => {
    const rect = svg.getBoundingClientRect();
    const i = Math.max(0, Math.min(n - 1, Math.floor((((clientX - rect.left) / rect.width) * W - pad.l) / slot)));
    const b = bars[i];
    svg.querySelectorAll('.bar').forEach((r) => r.classList.toggle('bar-on', Number(r.dataset.i) === i));
    tip.innerHTML = `<b>${b.value == null ? '未記録' : b.value.toLocaleString(undefined, { maximumFractionDigits: digits }) + esc(unit)}</b><span>${esc(b.full || b.label)}${b.note ? ' ・' + esc(b.note) : ''}</span>`;
    tip.style.display = '';
    tip.style.left = `${Math.min(Math.max(((pad.l + slot * i + slot / 2) / W) * rect.width, 60), rect.width - 60)}px`;
  };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', () => { tip.style.display = 'none'; svg.querySelectorAll('.bar').forEach((r) => r.classList.remove('bar-on')); });
}
