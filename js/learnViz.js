// 自己投資 — 「今日の学び」の図・グラフ。教材（learn/lessons.json）の visual をSVG／HTMLに描く。
// 数値は教材に書いた値をそのまま描く。曲線は見やすさのための補間で、点が実際の値。
import { esc } from './util.js';

const C = ['#78BDE8', '#48C99A', '#F3B95F', '#4B8FC4', '#A6B3C5'];
const nf = (v) => (Math.abs(v) >= 1000 ? v.toLocaleString() : String(v));
const cap = (v) => (v.note ? `<p class="lv-note">${esc(v.note)}</p>` : '');

// 棒グラフ（横）：項目名が長くても読める
function bars(v) {
  const max = Math.max(...v.items.map((x) => x.v)) || 1;
  return `<div class="lv-bars">${v.items.map((x) => `<div class="lv-bar ${x.hi ? 'hi' : ''}"><div class="lv-bl"><span>${esc(x.l)}</span><b>${esc(x.show || nf(x.v))}<small>${x.show ? '' : esc(v.unit || '')}</small></b></div><div class="lv-bt"><i style="width:${x.v ? Math.max(1.5, (x.v / max) * 100) : 0}%"></i></div></div>`).join('')}</div>`;
}

// 滑らかな曲線（単調な3次補間：点と点の間で行き過ぎない）
function smooth(p) {
  if (p.length < 3) return p.map((a, i) => `${i ? 'L' : 'M'}${a[0]},${a[1]}`).join('');
  const n = p.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1][1] - p[i][1]) / (p[i + 1][0] - p[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i]);
  let s = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < n - 1; i++) { const w = (p[i + 1][0] - p[i][0]) / 3; s += `C${(p[i][0] + w).toFixed(1)},${(p[i][1] + m[i] * w).toFixed(1)} ${(p[i + 1][0] - w).toFixed(1)},${(p[i + 1][1] - m[i + 1] * w).toFixed(1)} ${p[i + 1][0]},${p[i + 1][1]}`; }
  return s;
}
let gid = 0;
function line(v) {
  const W = 320, H = 178, L = 14, R = 306, T = 26, B = 146;
  const all = v.series.flatMap((s) => s.ys), hi = Math.max(...all), lo = v.zero === false ? Math.min(...all) : Math.min(0, ...all);
  const X = (i) => +(L + 10 + ((R - L - 20) * i) / Math.max(1, v.xs.length - 1)).toFixed(1), Y = (y) => +(B - ((B - T) * (y - lo)) / ((hi - lo) || 1)).toFixed(1);
  const id = `lvg${++gid}`, every = Math.ceil(v.xs.length / 6);
  const used = []; // 右端の数値どうしが重ならないように上下へずらす
  return `<svg class="lv-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(v.alt || v.series.map((s) => s.name || '').join('・'))}"><defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${C[0]}" stop-opacity=".32"/><stop offset="1" stop-color="${C[0]}" stop-opacity="0"/></linearGradient></defs>
    <line x1="${L}" x2="${R}" y1="${B}" y2="${B}" stroke="#344258"/>${v.xs.map((x, i) => (i % every && i !== v.xs.length - 1 ? '' : `<text x="${X(i)}" y="${B + 18}" text-anchor="${i === 0 ? 'start' : i === v.xs.length - 1 ? 'end' : 'middle'}" class="lv-ax">${esc(x)}</text>`)).join('')}
    ${v.series.map((s, k) => { const p = s.ys.map((y, i) => [X(i), Y(y)]), e = p[p.length - 1], path = smooth(p); let ty = e[1] - 9; while (used.some((u) => Math.abs(u - ty) < 15)) ty += 15; used.push(ty);
      return `${k === 0 && v.series.length === 1 ? `<path d="${path}L${e[0]},${B}L${p[0][0]},${B}Z" fill="url(#${id})"/>` : ''}<path d="${path}" fill="none" stroke="${C[k]}" stroke-width="2.6" stroke-linecap="round"/>${p.map((a, i) => `<circle cx="${a[0]}" cy="${a[1]}" r="${i === p.length - 1 ? 4.5 : 2.4}" fill="${C[k]}"/>`).join('')}
      <text x="${p[0][0]}" y="${p[0][1] - 9}" class="lv-pt" fill="${C[k]}">${k === 0 || Math.abs(p[0][1] - Y(v.series[0].ys[0])) > 22 ? nf(s.ys[0]) : ''}</text><text x="${e[0]}" y="${ty}" text-anchor="end" class="lv-pt big" fill="${C[k]}">${nf(s.ys[s.ys.length - 1])}${esc(v.unit || '')}</text>`; }).join('')}</svg>
    ${v.series.length > 1 ? `<div class="lv-lg">${v.series.map((s, k) => `<span><i style="background:${C[k]}"></i>${esc(s.name)}</span>`).join('')}</div>` : ''}`;
}

function donut(v) {
  const sum = v.items.reduce((a, x) => a + x.v, 0) || 1, r = 46, len = 2 * Math.PI * r; let at = 0;
  return `<div class="lv-donut"><svg viewBox="0 0 120 120" aria-hidden="true">${v.items.map((x, i) => { const d = (x.v / sum) * len, s = `<circle cx="60" cy="60" r="${r}" fill="none" stroke="${C[i % 5]}" stroke-width="18" stroke-dasharray="${Math.max(0, d - 2).toFixed(1)} ${len.toFixed(1)}" stroke-dashoffset="${(-at).toFixed(1)}" transform="rotate(-90 60 60)"/>`; at += d; return s; }).join('')}<text x="60" y="65" text-anchor="middle" class="lv-dc">${esc(v.center || '')}</text></svg>
    <ul>${v.items.map((x, i) => `<li><i style="background:${C[i % 5]}"></i><span>${esc(x.l)}</span><b>${nf(x.v)}${esc(v.unit || '')}</b></li>`).join('')}</ul></div>`;
}

const flow = (v) => `<ol class="lv-flow">${v.steps.map((s, i) => `<li><span class="lv-ic">${esc(s.ic || String(i + 1))}</span><div><b>${esc(s.t)}</b>${s.s ? `<small>${esc(s.s)}</small>` : ''}</div></li>`).join('')}</ol>`;
const compare = (v) => `<div class="lv-cmp">${[v.left, v.right].map((x, i) => `<div class="${i ? 'r' : 'l'}"><span class="lv-ic">${esc(x.ic || '')}</span><b>${esc(x.t)}</b><ul>${x.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`).join('')}</div>`;
const timeline = (v) => `<ol class="lv-tl">${v.items.map((x) => `<li class="${x.hi ? 'hi' : ''}"><b>${esc(x.y)}</b><span>${esc(x.t)}</span></li>`).join('')}</ol>`;
const formula = (v) => `<div class="lv-fm">${v.parts.map((p) => (p.op ? `<em>${esc(p.op)}</em>` : `<div class="${p.hi ? 'hi' : ''}"><b>${esc(p.v)}</b><small>${esc(p.t)}</small></div>`)).join('')}</div>`;

const TYPES = { bars, line, donut, flow, compare, timeline, formula };
export const vizHtml = (v) => (v && TYPES[v.type] ? `<figure class="lv">${v.title ? `<figcaption>${esc(v.title)}</figcaption>` : ''}${TYPES[v.type](v)}${cap(v)}</figure>` : '');
// イラストは教材に入れたSVG（このアプリで描いたもの）だけ。外部の画像は使わない
export const artHtml = (a) => (a ? `<div class="lv-art" aria-hidden="true"><svg viewBox="0 0 320 140">${a}</svg></div>` : '');
