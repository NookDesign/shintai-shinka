import * as db from '../db.js';
import { weightStats } from '../data.js';
import { h, esc, fmt, signed, jpDate, confirmDialog, toast } from '../util.js';
import { weightForm, sizeForm, SIZE_FIELDS } from '../forms.js';
import { periodChart } from '../charts.js';

const TABS = [['weight', '体重'], ['size', '身体サイズ'], ['figure', '身体イラスト'], ['photo', '写真']];

export async function renderBody(c, params = {}) {
  const tab = params.tab || 'weight';
  c.appendChild(h(`<div class="page-head"><div><h1>身体管理</h1><p>実測値のみを記録・表示します</p></div></div>`));
  const seg = h(`<div class="seg tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === tab ? 'active' : ''}">${l}</button>`).join('')}</div>`);
  seg.querySelectorAll('button').forEach((b) => { b.onclick = () => { location.hash = `#body?tab=${b.dataset.t}`; }; });
  c.appendChild(seg);
  const body = h('<div></div>');
  c.appendChild(body);
  if (tab === 'weight') await weightTab(body);
  else if (tab === 'size') await sizeTab(body, params);
  else body.appendChild(h(`<div class="card todo-box"><div class="ic">${tab === 'photo' ? '📷' : '🧍'}</div>
    <h3>${tab === 'photo' ? '写真管理' : '身体イラスト（前面・背面）'} <span class="badge badge-todo">未実装・PHASE 5</span></h3>
    <p class="muted">${tab === 'photo' ? '正面・側面・背面の写真を日付・体重と紐付けて保存し、2週間・1か月・3か月で比較できるようにします。' : '部位をタップすると、その部位の測定値・トレーニング履歴・成長グラフを表示します。'}</p></div>`));
}

async function weightTab(c) {
  const ws = await weightStats();
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 体重を記録</button></div>`);
  head.querySelector('button').onclick = async () => { if (await weightForm()) rerender(c, weightTab); };
  c.appendChild(head);
  const g = h('<div class="grid g4"></div>');
  const cards = [
    ['現在体重', ws.latest ? `${ws.latest.weight.toFixed(1)}<small>kg</small>` : '—', ws.latest ? jpDate(ws.latest.date) : '未記録'],
    ['前回比 / 前週比', `<span style="font-size:22px">${signed(ws.diffPrev, '')} / ${signed(ws.diffWeek, '')}</span><small>kg</small>`, ws.weekAgo ? `1週間前：${jpDate(ws.weekAgo.date)}` : '1週間以上前の記録なし'],
    ['週間平均（直近7日）', ws.weekAvg !== null ? `${ws.weekAvg.toFixed(1)}<small>kg</small>` : '—', `${ws.weekCount}件の平均`],
    ['月間平均（今月）', ws.monthAvg !== null ? `${ws.monthAvg.toFixed(1)}<small>kg</small>` : '—', `${ws.monthCount}件の平均`],
    ['開始からの増加', ws.gain !== null ? `${signed(ws.gain, '')}<small>kg</small>` : '—', `開始 ${fmt(ws.profile.startWeight, 'kg')}（初期設定値）`],
    ['目標までの残り', ws.remaining !== null ? `${ws.remaining.toFixed(1)}<small>kg</small>` : '—', ws.finalGoal ? `最終目標 ${ws.finalGoal.weight}kg` : '目標未設定'],
    ['BMI', ws.bmi !== null ? ws.bmi.toFixed(1) : '—', `身長 ${ws.profile.heightCm}cm で計算`],
    ['記録件数', `${ws.list.length}<small>件</small>`, ws.list.length ? `${jpDate(ws.list[0].date)}〜` : ''],
  ];
  cards.forEach(([l, v, s]) => g.appendChild(h(`<div class="card stat"><div class="label">${l}</div><div class="value" style="font-size:26px">${v}</div><div class="sub">${s}</div></div>`)));
  c.appendChild(g);

  const chartCard = h('<div class="card section-gap"><h2><span>体重の推移</span><span class="badge badge-real">実測</span></h2><div class="pc"></div></div>');
  c.appendChild(chartCard);
  const nextG = ws.nextGoal || ws.finalGoal;
  periodChart(chartCard.querySelector('.pc'), () => ({
    points: ws.list.map((w) => ({ date: w.date, value: w.weight, note: w.note })), unit: 'kg',
    goal: nextG ? { value: nextG.weight, label: '目標' } : null,
    emptyText: '体重を記録するとグラフが表示されます',
  }), 'all');

  const hist = h('<div class="card section-gap"><h2><span>履歴</span></h2><div class="list"></div></div>');
  const list = hist.querySelector('.list');
  const rows = ws.list.slice().reverse();
  if (!rows.length) list.innerHTML = '<div class="empty">まだ記録がありません</div>';
  rows.forEach((w, i) => {
    const prev = rows[i + 1];
    const d = prev ? w.weight - prev.weight : null;
    const row = h(`<div class="li"><div class="grow"><div class="t">${jpDate(w.date)}</div><div class="s">${esc(w.note || '')}</div></div>
      <div class="v">${w.weight.toFixed(1)}kg</div><div class="small ${d > 0 ? 'green' : d < 0 ? 'red' : 'muted'}" style="width:56px;text-align:right">${d === null ? '' : signed(d, '')}</div>
      <button class="icon-btn" data-a="e" aria-label="編集">✎</button><button class="icon-btn" data-a="d" aria-label="削除">🗑</button></div>`);
    row.querySelector('[data-a=e]').onclick = async () => { if (await weightForm(w)) rerender(c, weightTab); };
    row.querySelector('[data-a=d]').onclick = async () => {
      if (await confirmDialog('体重記録を削除', `${jpDate(w.date)} の ${w.weight}kg を削除します。元に戻せません。`)) { await db.del('weights', w.id); toast('削除しました'); rerender(c, weightTab); }
    };
    list.appendChild(row);
  });
  c.appendChild(hist);
}

async function sizeTab(c) {
  const list = await db.getAll('measurements');
  const head = h(`<div class="row" style="margin-bottom:14px"><button class="btn btn-primary">＋ 身体サイズを記録</button></div>`);
  head.querySelector('button').onclick = async () => { if (await sizeForm()) rerender(c, sizeTab); };
  c.appendChild(head);

  // 部位ごとの最新値と前回比
  const g = h('<div class="grid g4"></div>');
  for (const f of SIZE_FIELDS) {
    const vals = list.filter((m) => m[f.k] != null);
    const last = vals[vals.length - 1], prev = vals[vals.length - 2], first = vals[0];
    g.appendChild(h(`<div class="card stat" data-k="${f.k}" style="cursor:pointer"><div class="label">${f.label}</div>
      <div class="value" style="font-size:24px">${last ? `${last[f.k].toFixed(1)}<small>cm</small>` : '<span class="muted">未記録</span>'}</div>
      <div class="sub">${last ? `${jpDate(last.date)}・前回比 ${prev ? signed(last[f.k] - prev[f.k], 'cm') : '—'}${first && first !== last ? `・開始比 ${signed(last[f.k] - first[f.k], 'cm')}` : ''}` : ''}</div></div>`));
  }
  c.appendChild(g);

  const chartCard = h(`<div class="card section-gap"><h2><span>部位別の推移</span><span class="badge badge-real">実測</span></h2>
    <div class="pill-list">${SIZE_FIELDS.map((f, i) => `<span class="pill ${i === 0 ? 'active' : ''}" data-k="${f.k}">${f.label}</span>`).join('')}</div><div class="pc"></div></div>`);
  c.appendChild(chartCard);
  let key = SIZE_FIELDS[0].k;
  const pc = periodChart(chartCard.querySelector('.pc'), () => ({
    points: list.filter((m) => m[key] != null).map((m) => ({ date: m.date, value: m[key] })), unit: 'cm', emptyText: 'この部位の記録はまだありません',
  }), 'all');
  const select = (k) => { key = k; chartCard.querySelectorAll('.pill').forEach((p) => p.classList.toggle('active', p.dataset.k === k)); pc.redraw(); };
  chartCard.querySelectorAll('.pill').forEach((p) => { p.onclick = () => select(p.dataset.k); });
  g.querySelectorAll('[data-k]').forEach((card) => { card.onclick = () => { select(card.dataset.k); chartCard.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });

  const hist = h('<div class="card section-gap"><h2><span>測定履歴</span></h2><div class="list"></div></div>');
  const l = hist.querySelector('.list');
  if (!list.length) l.innerHTML = '<div class="empty">まだ記録がありません</div>';
  list.slice().reverse().forEach((m) => {
    const parts = SIZE_FIELDS.filter((f) => m[f.k] != null).map((f) => `${f.label} ${m[f.k]}`).join('・');
    const row = h(`<div class="li"><div class="grow"><div class="t">${jpDate(m.date)}</div><div class="s">${esc(parts)}</div></div>
      <button class="icon-btn" data-a="e">✎</button><button class="icon-btn" data-a="d">🗑</button></div>`);
    row.querySelector('[data-a=e]').onclick = async () => { if (await sizeForm(m)) rerender(c, sizeTab); };
    row.querySelector('[data-a=d]').onclick = async () => { if (await confirmDialog('測定記録を削除', `${jpDate(m.date)} の測定記録を削除します。`)) { await db.del('measurements', m.id); toast('削除しました'); rerender(c, sizeTab); } };
    l.appendChild(row);
  });
  c.appendChild(hist);
}

function rerender(c, fn) { c.innerHTML = ''; fn(c); }
