// 身体イラスト（前面・背面）— 部位の「測定値の変化」と「トレーニング状況」を色で表示
import * as db from '../db.js';
import { exerciseMap } from '../data.js';
import { sizeForm } from '../forms.js';
import { lineChart } from '../charts.js';
import { h, esc, jpDate, signed, today, addDays, daysBetween } from '../util.js';

// 部位の定義：size = 身体サイズのキー、train = 筋トレの部位
const REGIONS = {
  chest: { label: '胸', size: ['chest'], train: ['胸'] },
  shoulder: { label: '肩（肩幅）', size: ['shoulderWidth'], train: ['肩'] },
  armR: { label: '上腕（右）', size: ['armR'], train: ['二頭筋', '三頭筋'] },
  armL: { label: '上腕（左）', size: ['armL'], train: ['二頭筋', '三頭筋'] },
  forearmR: { label: '前腕（右）', size: ['forearmR'], train: ['前腕'] },
  forearmL: { label: '前腕（左）', size: ['forearmL'], train: ['前腕'] },
  waist: { label: 'ウエスト・腹', size: ['waist'], train: ['腹'] },
  thighR: { label: '太もも（右）', size: ['thighR'], train: ['脚'] },
  thighL: { label: '太もも（左）', size: ['thighL'], train: ['脚'] },
  calfR: { label: 'ふくらはぎ（右）', size: ['calfR'], train: ['ふくらはぎ'] },
  calfL: { label: 'ふくらはぎ（左）', size: ['calfL'], train: ['ふくらはぎ'] },
  back: { label: '背中', size: [], train: ['背中'] },
};
const PERIODS = [['14', '2週間'], ['31', '1か月'], ['92', '3か月'], ['start', '開始から']];

// 前面：見る人から見て左＝本人の右。背面：見る人から見て左＝本人の左。
const sideParts = (flip) => {
  const L = flip ? 'L' : 'R', R = flip ? 'R' : 'L';
  return `
  <ellipse data-r="shoulder" cx="63" cy="86" rx="15" ry="14"/><ellipse data-r="shoulder" cx="137" cy="86" rx="15" ry="14"/>
  <ellipse data-r="arm${L}" cx="52" cy="124" rx="10.5" ry="27" transform="rotate(10 52 124)"/><ellipse data-r="arm${R}" cx="148" cy="124" rx="10.5" ry="27" transform="rotate(-10 148 124)"/>
  <ellipse data-r="forearm${L}" cx="41" cy="182" rx="8.5" ry="27" transform="rotate(12 41 182)"/><ellipse data-r="forearm${R}" cx="159" cy="182" rx="8.5" ry="27" transform="rotate(-12 159 182)"/>
  <ellipse class="base" cx="34" cy="220" rx="7" ry="10"/><ellipse class="base" cx="166" cy="220" rx="7" ry="10"/>
  <path data-r="thigh${L}" d="M74,200 Q72,250 79,296 Q88,302 97,296 Q101,250 99,206 Z"/><path data-r="thigh${R}" d="M126,200 Q128,250 121,296 Q112,302 103,296 Q99,250 101,206 Z"/>
  <ellipse class="base" cx="88" cy="306" rx="9" ry="8"/><ellipse class="base" cx="112" cy="306" rx="9" ry="8"/>
  <path data-r="calf${L}" d="M79,316 Q74,345 82,380 L92,380 Q98,345 96,316 Z"/><path data-r="calf${R}" d="M121,316 Q126,345 118,380 L108,380 Q102,345 104,316 Z"/>
  <ellipse class="base" cx="86" cy="392" rx="11" ry="6"/><ellipse class="base" cx="114" cy="392" rx="11" ry="6"/>`;
};
export const FRONT = `<svg viewBox="0 0 200 404" class="fig-svg">
  <ellipse class="base" cx="100" cy="32" rx="16" ry="20"/><rect class="base" x="92" y="50" width="16" height="16" rx="4"/>
  <path data-r="chest" d="M74,74 Q100,66 126,74 L130,108 Q100,120 70,108 Z"/>
  <path data-r="waist" d="M72,112 Q100,124 128,112 L124,170 Q100,178 76,170 Z"/>
  <path class="base" d="M76,174 Q100,182 124,174 L127,198 Q100,208 73,198 Z"/>
  ${sideParts(false)}
  <text x="100" y="402" class="fig-cap">前面</text></svg>`;
export const BACK = `<svg viewBox="0 0 200 404" class="fig-svg">
  <ellipse class="base" cx="100" cy="32" rx="16" ry="20"/><rect class="base" x="92" y="50" width="16" height="16" rx="4"/>
  <path data-r="back" d="M74,72 Q100,62 126,72 L130,110 Q126,150 122,170 Q100,178 78,170 Q74,150 70,110 Z"/>
  <path class="base" d="M77,174 Q100,182 123,174 L128,200 Q100,212 72,200 Z"/>
  ${sideParts(true)}
  <text x="100" y="402" class="fig-cap">背面</text></svg>`;

// 期間の比較（実測同士のみ。比較できない場合は null）
function sizeChange(list, key, period) {
  const vals = list.filter((m) => m[key] != null);
  if (!vals.length) return { latest: null };
  const latest = vals[vals.length - 1];
  let base = null;
  if (period === 'start') base = vals.length > 1 ? vals[0] : null;
  else {
    const days = Number(period);
    const limit = addDays(latest.date, -Math.round(days * 0.75));
    const target = addDays(latest.date, -days);
    const cands = vals.filter((m) => m.date <= limit);
    if (cands.length) base = cands.reduce((a, b) => (Math.abs(daysBetween(b.date, target)) < Math.abs(daysBetween(a.date, target)) ? b : a));
  }
  return { latest, base, diff: base ? latest[key] - base[key] : null, first: vals[0], count: vals.length };
}

export async function figureTab(c) {
  const [meas, sessions, exMap] = await Promise.all([db.getAll('measurements'), db.getAll('sessions'), exerciseMap()]);
  const t = today();
  let mode = 'size', period = '31', selected = null;

  // 部位ごとのトレーニング（日付の新しい順）
  const trainLog = {};
  for (const s of sessions) for (const e of s.entries || []) {
    const p = exMap[e.exerciseId]?.part; if (!p) continue;
    (trainLog[p] = trainLog[p] || []).push({ date: s.date, name: exMap[e.exerciseId]?.name || '種目', sets: e.sets || [] });
  }
  Object.values(trainLog).forEach((a) => a.sort((x, y) => y.date.localeCompare(x.date)));
  const trainOf = (rid) => REGIONS[rid].train.flatMap((p) => trainLog[p] || []).sort((a, b) => b.date.localeCompare(a.date));
  const trainDays = (rid, days) => new Set(trainOf(rid).filter((x) => x.date > addDays(t, -days) && x.date <= t).map((x) => x.date)).size;

  const card = h(`<div class="card fig-card">
    <div class="fig-top"><div class="seg" data-g="mode"><button data-v="size">サイズの変化</button><button data-v="train">トレーニング</button></div>
      <div class="seg" data-g="period">${PERIODS.map(([v, l]) => `<button data-v="${v}">${l}</button>`).join('')}</div></div>
    <div class="fig-wrap"><div class="fig">${FRONT}</div><div class="fig">${BACK}</div></div>
    <div class="fig-legend"></div>
    <p class="small muted" style="margin:6px 0 0">部位をタップすると詳しく表示します。色は実測値・実際の記録だけで決まります。</p></div>`);
  const detail = h('<div class="card section-gap fig-detail"></div>');
  c.appendChild(card); c.appendChild(detail);

  const colorFor = (rid) => {
    const r = REGIONS[rid];
    if (mode === 'train') {
      const n = trainDays(rid, 14);
      return { cls: n === 0 ? 'f-none' : n === 1 ? 'f-t1' : n <= 3 ? 'f-t2' : 'f-t3', tip: `${n}回` };
    }
    if (!r.size.length) return { cls: 'f-na', tip: '測定対象外' };
    const ch = sizeChange(meas, r.size[0], period);
    if (!ch.latest) return { cls: 'f-none', tip: '未測定' };
    if (ch.diff == null) return { cls: 'f-once', tip: '比較なし' };
    if (rid === 'waist') return { cls: Math.abs(ch.diff) < 0.3 ? 'f-flat' : 'f-waist', tip: signed(ch.diff, 'cm') };
    if (ch.diff >= 1) return { cls: 'f-up3', tip: signed(ch.diff, 'cm') };
    if (ch.diff >= 0.5) return { cls: 'f-up2', tip: signed(ch.diff, 'cm') };
    if (ch.diff > 0.05) return { cls: 'f-up1', tip: signed(ch.diff, 'cm') };
    if (ch.diff < -0.05) return { cls: 'f-down', tip: signed(ch.diff, 'cm') };
    return { cls: 'f-flat', tip: '±0' };
  };

  const legend = card.querySelector('.fig-legend');
  const paint = () => {
    card.querySelectorAll('[data-g=mode] button').forEach((b) => b.classList.toggle('active', b.dataset.v === mode));
    card.querySelectorAll('[data-g=period] button').forEach((b) => b.classList.toggle('active', b.dataset.v === period));
    card.querySelector('[data-g=period]').style.display = mode === 'size' ? '' : 'none';
    card.querySelectorAll('[data-r]').forEach((el) => {
      const { cls } = colorFor(el.dataset.r);
      el.setAttribute('class', `rg ${cls}${el.dataset.r === selected ? ' sel' : ''}`);
    });
    legend.innerHTML = mode === 'size'
      ? '<span><i class="f-up3"></i>+1cm以上</span><span><i class="f-up2"></i>+0.5cm〜</span><span><i class="f-up1"></i>増加</span><span><i class="f-flat"></i>変化なし</span><span><i class="f-down"></i>減少</span><span><i class="f-once"></i>1回のみ測定</span><span><i class="f-none"></i>未測定</span><span><i class="f-na"></i>測定対象外</span>'
      : '<span><i class="f-t3"></i>4回以上</span><span><i class="f-t2"></i>2〜3回</span><span><i class="f-t1"></i>1回</span><span><i class="f-none"></i>0回</span><span class="muted">直近14日のトレーニング日数</span>';
  };

  const showDetail = (rid) => {
    selected = rid; paint();
    const r = REGIONS[rid];
    const tr = trainOf(rid);
    const last = tr[0];
    let sizeHtml = '<p class="muted small">この部位は身体サイズの測定対象外です（トレーニング記録のみ）。</p>';
    if (r.size.length) {
      const key = r.size[0];
      const ch = sizeChange(meas, key, period);
      const pLabel = PERIODS.find((p) => p[0] === period)[1];
      sizeHtml = ch.latest
        ? `<div class="kvs"><div class="kv"><span>最新の実測</span><span>${ch.latest[key].toFixed(1)}cm <span class="muted small">${jpDate(ch.latest.date)}</span></span></div>
          <div class="kv"><span>${pLabel}の変化</span><span class="${ch.diff > 0 ? 'green' : ch.diff < 0 ? 'red' : ''}">${ch.diff == null ? `<span class="muted small">比較できる過去の記録なし</span>` : `${signed(ch.diff, 'cm')} <span class="muted small">${jpDate(ch.base.date)}比</span>`}</span></div>
          <div class="kv"><span>測定回数</span><span>${ch.count}回（初回 ${jpDate(ch.first.date)}）</span></div></div><div class="fig-chart"></div>`
        : `<p class="muted small">まだ測定記録がありません。</p>`;
    }
    const recent = tr.slice(0, 6).map((x) => {
      const ok = x.sets.filter((s) => Number(s.reps) > 0);
      const topW = ok.length ? Math.max(...ok.map((s) => Number(s.weight) || 0)) : 0;
      return `<div class="li"><div class="grow"><div class="t">${esc(x.name)}</div><div class="s">${jpDate(x.date)}</div></div><div class="v small">${ok.length}セット${topW ? `・最大${topW}kg` : ''}</div></div>`;
    }).join('');
    detail.innerHTML = `<h2><span>${esc(r.label)}</span><span class="small muted">筋トレ部位：${esc(r.train.join('・'))}</span></h2>
      <h4 class="fig-h">測定値 <span class="badge badge-real">実測</span></h4>${sizeHtml}
      <h4 class="fig-h">トレーニング</h4>
      <div class="kvs"><div class="kv"><span>最後に鍛えた日</span><span>${last ? `${jpDate(last.date)}（${daysBetween(last.date, t)}日前）` : '記録なし'}</span></div>
      <div class="kv"><span>直近14日</span><span>${trainDays(rid, 14)}日</span></div></div>
      ${recent ? `<div class="list">${recent}</div>` : ''}
      <div class="row" style="margin-top:12px">${r.size.length ? '<button class="btn btn-primary btn-sm" data-a="m">＋ 身体サイズを記録</button>' : ''}<a class="btn btn-sm" href="#training">筋トレを記録</a></div>`;
    const chEl = detail.querySelector('.fig-chart');
    if (chEl) lineChart(chEl, { points: meas.filter((m) => m[r.size[0]] != null).map((m) => ({ date: m.date, value: m[r.size[0]] })), unit: 'cm', height: 170 });
    const mb = detail.querySelector('[data-a=m]');
    if (mb) mb.onclick = async () => { if (await sizeForm()) { c.innerHTML = ''; figureTab(c); } };
  };

  card.querySelectorAll('[data-g] button').forEach((b) => {
    b.onclick = () => { if (b.parentElement.dataset.g === 'mode') mode = b.dataset.v; else period = b.dataset.v; selected ? showDetail(selected) : paint(); };
  });
  card.querySelectorAll('[data-r]').forEach((el) => { el.addEventListener('click', () => showDetail(el.dataset.r)); });
  if (!meas.length) card.insertAdjacentHTML('beforeend', '<p class="small" style="margin:8px 0 0;color:var(--warn)">身体サイズの記録がまだないため、サイズの変化は表示できません。部位をタップして「身体サイズを記録」から測定値を入力してください。</p>');
  paint();
  showDetail('chest');
}
