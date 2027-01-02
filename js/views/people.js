// 自己投資 — 恩返しする人（#people 一覧・#people?id= 詳細）。保存と計算は js/people.js、ここは画面と入力だけ
import * as pd from '../people.js';
import { h, esc, jpDate, jpDateFull, toast, modal, confirmDialog } from '../util.js';

let cssP = null;
function loadCss() {
  cssP ||= new Promise((ok) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/people.css', import.meta.url).href; l.onload = ok; l.onerror = () => { l.remove(); cssP = null; ok(); }; document.head.appendChild(l); });
  return cssP;
}
const personHref = (id) => `#people?id=${encodeURIComponent(id)}`;
const BACK = '<a class="ppl-back" href="#people">‹ 一覧に戻る</a>';
const SAVE_ERR = '保存できませんでした。もう一度お試しください';
const listState = { q: '', sort: 'added' }; // 詳細から戻った時に、検索と並び順をそのままにする
const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');

export async function renderPeople(c, params = {}) {
  await loadCss();
  const w = h('<div class="ppl"></div>'); c.appendChild(w);
  const view = { memKind: '' };
  // 保存のあとは画面の中身だけを入れ替える（スクロールの位置を保つ）
  const draw = async () => {
    const els = params.id ? await detail(params.id, view, reload) : await list();
    w.replaceChildren(...els);
  };
  const reload = async () => { const y = window.scrollY; w.classList.add('still'); await draw(); window.scrollTo(0, y); };
  await draw();
}

// ---------- 一覧 ----------
async function list() {
  const t = pd.jpToday(), { people, annivs } = await pd.loadPeople();
  const head = h('<div class="page-head"><div><h1>恩返しする人</h1><p>大切な人を忘れない。感謝を行動に変える。</p></div></div>');
  const count = h(`<div class="card stat"><h2>人物管理</h2><div class="value">${people.length}<small>人</small></div><div class="sub">登録している人数</div><button class="btn btn-primary btn-block" data-a="new">＋ 新しい人を登録</button></div>`);
  count.querySelector('[data-a=new]').onclick = () => personForm(null, (p) => { listState.q = ''; location.hash = personHref(p.id); });
  if (!people.length) return [head, count, h('<div class="card section-gap empty ppl-empty">まだ誰も登録されていません。<br>お世話になった人、大切にしたい人を<br>ひとりずつ登録してみましょう。</div>')];

  const sec = h(`<section class="section-gap"><h2 class="ppl-h">登録人物</h2><div class="ppl-tools"><input class="inp" type="search" placeholder="名前で検索" aria-label="名前で検索" value="${esc(listState.q)}" autocomplete="off"><select class="inp" aria-label="並び順"><option value="added">登録順</option><option value="name">名前順</option></select></div><div class="ppl-list"></div></section>`);
  const q = sec.querySelector('input'), sort = sec.querySelector('select'), box = sec.querySelector('.ppl-list');
  sort.value = listState.sort;
  const cards = new Map(people.map((p) => [p.id, personCard(p, annivs.filter((a) => a.person_id === p.id), t)]));
  const fill = () => {
    listState.q = q.value; listState.sort = sort.value;
    const hit = people.filter((p) => norm(p.name).includes(norm(q.value)));
    if (sort.value === 'name') hit.sort((a, b) => a.name.localeCompare(b.name, 'ja'));
    box.replaceChildren(...(hit.length ? hit.map((p) => cards.get(p.id)) : [h('<div class="empty">見つかりません</div>')]));
  };
  q.oninput = fill; sort.onchange = fill; fill();
  return [head, count, sec];
}
function personCard(p, annivs, t) {
  const next = annivs.map((a) => ({ a, d: pd.nextDate(a, t) })).filter((x) => x.d).sort((x, y) => x.d.localeCompare(y.d))[0];
  const pre = `${p.name}の`, title = next && (next.a.title.startsWith(pre) && next.a.title.slice(pre.length) || next.a.title);
  return h(`<a class="card ppl-person" href="${esc(personHref(p.id))}"><b class="ppl-name">${esc(p.name)}</b>${p.relation ? `<span class="ppl-rel">${esc(p.relation)}</span>` : ''}
    ${next ? `<span class="ppl-next">${pd.kindOf(next.a.kind).ic} ${esc(title)}　<span class="nb">${jpDate(next.d)}</span>　<b class="nb">${pd.untilText(next.d, t)}</b></span>` : ''}
    <span class="ppl-go">人物情報・記念日・恩返しの記録 ›</span></a>`);
}

// ---------- 詳細 ----------
async function detail(id, view, reload) {
  const t = pd.jpToday(), d = await pd.loadPerson(id);
  if (!d) return [h(BACK), h('<div class="card empty">この人の情報が見つかりません。<br>削除された可能性があります。</div>')];
  const { person: p, annivs, memories, goals } = d;
  const head = h(`<div class="ppl-head"><h1>${esc(p.name)}</h1><button class="btn" data-a="edit">編集</button></div>`);
  head.querySelector('button').onclick = () => personForm(p, reload);
  const del = h('<button class="btn btn-ghost ppl-del">この人を削除</button>');
  del.onclick = async () => {
    const ok = await confirmDialog('この人を削除', `「${p.name}」を削除します。記念日${annivs.length}件・思い出${memories.length}件・目標${goals.length}件も一緒に消え、元に戻せません。`);
    if (ok && await attempt(() => pd.deletePerson(p.id), '削除できませんでした。もう一度お試しください')) { toast('削除しました'); location.replace('#people'); }
  };
  return [h(BACK), head, infoCard(p, t), annivCard(p, annivs, t, reload), memoryCard(p, memories, view, reload), goalCard(p, goals, reload), del];
}
function infoCard(p, t) {
  const age = pd.ageOn(p.birth_date, t);
  const tel = (p.phone || '').normalize('NFKC').replace(/^(\s*\+.*?)\(0\)/, '$1').replace(/[^0-9+]/g, '');
  const mail = encodeURIComponent(p.email || '').replace(/%40/g, '@');
  const kv = (l, v) => `<div class="kv"><span>${l}</span>${v ? `<span>${v}</span>` : '<span class="muted ppl-none">未登録</span>'}</div>`;
  return h(`<div class="card"><h2>基本情報</h2>
    ${kv('生年月日', p.birth_date && `${jpDateFull(p.birth_date)}${age == null ? '' : `<span class="nb">（${age}歳）</span>`}`)}
    ${kv('電話番号', p.phone && (tel ? `<a href="tel:${esc(tel)}">${esc(p.phone)}</a>` : esc(p.phone)))}
    ${kv('メールアドレス', p.email && `<a href="mailto:${esc(mail)}">${esc(p.email)}</a>`)}
    ${kv('職業・会社', esc(p.job))}${kv('家族構成', esc(p.family))}${kv('関係性', esc(p.relation))}
    ${kv('出会った日', p.met_date && jpDateFull(p.met_date))}</div>`);
}
const section = (title, btn, onAdd) => {
  const el = h(`<div class="card section-gap"><h2><span>${title}</span><button class="btn btn-sm ppl-add">${btn}</button></h2><div class="ppl-rows"></div></div>`);
  el.querySelector('.ppl-add').onclick = onAdd;
  return el;
};
const row = (html, onTap, cls = '') => { const b = h(`<button type="button" class="ppl-row ${cls}">${html}</button>`); b.onclick = onTap; return b; };
const empty = (s) => h(`<div class="empty">${s}</div>`);

function annivCard(p, annivs, t, reload) {
  const el = section('記念日', '＋追加', () => annivForm(p, null, reload)), box = el.querySelector('.ppl-rows');
  const L = annivs.map((a) => ({ a, next: pd.nextDate(a, t) }))
    .sort((x, y) => (x.next && y.next ? x.next.localeCompare(y.next) : x.next ? -1 : y.next ? 1 : y.a.date.localeCompare(x.a.date)));
  box.append(...L.map(({ a, next }) => {
    const nth = next && pd.nthText(a, next);
    return row(`<span class="ppl-ic" aria-hidden="true">${pd.kindOf(a.kind).ic}</span><span class="ppl-main"><b>${esc(a.title)}</b>
      <span class="ppl-sub">${jpDateFull(a.date)}・${a.repeat ? '毎年' : '一度限り'}</span>
      <span class="ppl-when">${next ? `${a.repeat ? `<span class="nb">次は ${jpDate(next)}</span>　` : ''}<b class="nb">${pd.untilText(next, t)}</b>${nth ? `　<span class="nb">${nth}</span>` : ''}` : '過ぎました'}</span>
      ${a.detail ? `<span class="ppl-text">${esc(a.detail)}</span>` : ''}${a.memo ? `<span class="ppl-text muted">メモ：${esc(a.memo)}</span>` : ''}
      <span class="ppl-sub">${a.notify ? `お知らせ：${a.offsets.map(pd.offsetLabel).join('・')}` : 'お知らせなし'}</span></span>`, () => annivForm(p, a, reload), `ppl-anniv ${next ? '' : 'past'}`);
  }));
  if (!L.length) box.append(empty('まだ記念日がありません。'));
  return el;
}

function memoryCard(p, memories, view, reload) {
  const el = section('思い出・感謝', '＋記録', () => memoryForm(p, null, reload)), box = el.querySelector('.ppl-rows');
  const kinds = pd.MEMORY_KINDS.filter(([k]) => memories.some((m) => m.kind === k));
  if (kinds.length < 2 || !kinds.some(([k]) => k === view.memKind)) view.memKind = '';
  const fill = () => box.replaceChildren(...memories.filter((m) => !view.memKind || m.kind === view.memKind).map((m) =>
    row(`<span class="ppl-main"><span class="ppl-sub">${jpDateFull(m.date)}　<span class="badge badge-init">${esc(pd.labelOf(pd.MEMORY_KINDS, m.kind))}</span></span><span class="ppl-text">${esc(m.body)}</span></span>`, () => memoryForm(p, m, reload), 'ppl-mem')));
  if (!memories.length) { box.append(empty('感謝していることや、心に残っている言葉を<br>書きとめておきましょう。')); return el; }
  if (kinds.length > 1) {
    const chips = h(`<div class="chips ppl-filter">${[['', 'すべて'], ...kinds].map(([k, l]) => `<button type="button" class="chip" data-k="${k}">${l}</button>`).join('')}</div>`);
    const mark = () => chips.querySelectorAll('.chip').forEach((b) => { const on = b.dataset.k === view.memKind; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on); });
    chips.onclick = (e) => { const b = e.target.closest('.chip'); if (!b) return; view.memKind = b.dataset.k; mark(); fill(); };
    mark(); box.before(chips);
  }
  fill();
  return el;
}

function goalCard(p, goals, reload) {
  const el = section('恩返しの目標', '＋追加', () => goalForm(p, null, reload)), box = el.querySelector('.ppl-rows');
  const badge = { todo: 'badge-todo', doing: 'badge-init', done: 'ppl-done' };
  const one = (g) => row(`<span class="ppl-main"><span class="ppl-sub">${esc(pd.labelOf(pd.GOAL_KINDS, g.kind))}　<span class="badge ${badge[g.status]}">${pd.labelOf(pd.GOAL_STATUS, g.status)}</span></span><b>${esc(g.title)}</b>
    ${g.status === 'done' ? `<span class="ppl-sub">${jpDateFull(g.done_on)}に恩返し</span>${g.result ? `<span class="ppl-text">${esc(g.result)}</span>` : ''}`
      : `${g.action ? `<span class="ppl-text"><span class="muted">今できる行動：</span>${esc(g.action)}</span>` : ''}${g.planned_on ? `<span class="ppl-sub">実行予定日：${jpDateFull(g.planned_on)}</span>` : ''}`}</span>`, () => goalForm(p, g, reload));
  const active = ['doing', 'todo'].flatMap((s) => goals.filter((g) => g.status === s));
  const done = goals.filter((g) => g.status === 'done').sort((a, b) => b.done_on.localeCompare(a.done_on));
  box.append(...(active.length ? active.map(one) : [empty(done.length ? '次の恩返しを考えてみましょう。' : 'まだ目標がありません。<br>小さなことから始めてみましょう。')]));
  if (done.length) { box.append(h('<h3 class="ppl-h3">達成履歴</h3>'), ...done.map(one)); }
  return el;
}

// ---------- 入力 ----------
const attempt = async (fn, msg = SAVE_ERR) => { try { await fn(); return true; } catch (e) { console.error(e); toast(msg, 'err'); return false; } };
const field = (label, name, input) => `<div class="field"><label for="ppl-${name}">${label}</label>${input.replace(/^<(\w+)/, `<$1 id="ppl-${name}" name="${name}"`)}</div>`;
const input = (label, name, value, attrs = '') => field(label, name, `<input value="${esc(value)}" autocomplete="off" ${attrs}>`);
const area = (label, name, value, rows = 2, attrs = '') => field(label, name, `<textarea rows="${rows}" ${attrs}>${esc(value)}</textarea>`);
const select = (label, name, list, value) => field(label, name, `<select>${list.map(([k, l]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${l}</option>`).join('')}</select>`);
const check = (label, name, on) => `<label class="ppl-ck"><input type="checkbox" name="${name}" ${on ? 'checked' : ''}><span>${label}</span></label>`;

// 共通の入力画面。save(値) は保存した行を返す。del：{ title, text, run }。done：保存・削除のあとの処理
async function openForm({ title, html, setup, draftKey, save, del, done }) {
  const body = h(`<div class="ppl-form">${html}<p class="small red form-err" role="alert" hidden></p></div>`), err = body.querySelector('.form-err');
  const el = (n) => body.querySelector(`[name="${n}"]`);
  setup?.(el, body);
  let busy = false, saved = null;
  const actions = [{ label: 'キャンセル', value: false }];
  if (del) actions.push({ label: '削除', cls: 'btn-danger', value: 'del' });
  actions.push({ label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
    if (busy) return false; // 続けて押しても2件にならないように（保存できたら閉じるまで押せないまま）
    busy = true; err.hidden = true;
    const v = {};
    body.querySelectorAll('[name]').forEach((i) => { v[i.name] = i.type === 'checkbox' ? i.checked : i.value; });
    try { saved = await save(v); return true; } catch (e) {
      busy = false;
      if (e.form) { err.textContent = e.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }); } else { console.error(e); toast(SAVE_ERR, 'err'); }
      return false;
    }
  } });
  const r = await modal({ title, body, actions, draftKey });
  if (r === 'del') {
    if (!(await confirmDialog(del.title, del.text)) || !(await attempt(del.run, '削除できませんでした。もう一度お試しください'))) return;
  } else if (!r) return;
  toast(r === 'del' ? '削除しました' : '保存しました');
  await done(saved);
}

function personForm(x, done) {
  const p = x || {}, max = pd.jpToday();
  return openForm({
    title: x ? '基本情報を編集' : '新しい人を登録', draftKey: `people-${x ? x.id : 'new'}`, done,
    html: input('名前（必須）', 'name', p.name, 'maxlength="60"')
      + input('生年月日', 'birth_date', p.birth_date, `type="date" max="${max}"`)
      + input('電話番号', 'phone', p.phone, 'type="tel" maxlength="40"')
      + input('メールアドレス', 'email', p.email, 'type="email" maxlength="200" autocapitalize="off"')
      + input('職業・会社', 'job', p.job, 'maxlength="200"')
      + area('家族構成', 'family', p.family)
      + input('関係性', 'relation', p.relation, 'maxlength="100" placeholder="例：友人、恩師、お客さま"')
      + input('出会った日', 'met_date', p.met_date, `type="date" max="${max}"`),
    save: (v) => pd.savePerson(v, x),
  });
}

function annivForm(p, x, done) {
  // 本人の誕生日が登録済みなら、最初の種類は次の「結婚記念日」にする
  const a = x || { kind: p.birth_date ? 'wedding' : 'birthday', date: '', repeat: true, notify: true, offsets: pd.OFFSETS.map(([n]) => n) };
  const nameOf = (k) => (k === 'other' ? '' : pd.kindOf(k).label);
  const fixed = x?.auto;
  const baseLabel = fixed === 'birth_date' ? '生年月日' : '出会った日';
  return openForm({
    title: x ? '記念日を編集' : '記念日を追加', draftKey: `people-anniv-${x ? x.id : `${p.id}-new`}`, done,
    html: (fixed ? `<div class="ppl-fixed"><b>${pd.kindOf(a.kind).ic} ${esc(a.title)}</b><span>${jpDateFull(a.date)}</span><p class="small muted">日付は基本情報で変更します</p></div>`
      : `${select('種類', 'kind', pd.ANNIV_KINDS.map((k) => [k.id, `${k.ic} ${k.label}`]), a.kind)}<p class="small muted ppl-hint">ご家族などの記念日も登録できます（例：「奥さまの誕生日」）</p>
        ${input('記念日の名称', 'title', x ? a.title : nameOf(a.kind), 'maxlength="100"')}${input('日付', 'date', a.date, 'type="date"')}`)
      + '<p class="small muted ppl-hint" data-leap hidden>2月29日の記念日は、うるう年でない年は2月28日になります。</p>'
      + area('詳細・説明', 'detail', a.detail)
      + check('毎年繰り返す', 'repeat', a.repeat) + check('お知らせする', 'notify', a.notify)
      + `<div class="ppl-offs" role="group" aria-label="お知らせのタイミング">${pd.OFFSETS.map(([n, l]) => check(l, `off${n}`, a.offsets.includes(n))).join('')}</div>`
      + area('メモ', 'memo', a.memo),
    setup: (el, body) => {
      const sync = () => {
        body.querySelector('.ppl-offs').hidden = !el('notify').checked;
        body.querySelector('[data-leap]').hidden = !((fixed ? a.date : el('date').value).endsWith('-02-29') && el('repeat').checked);
      };
      body.addEventListener('change', sync); body.addEventListener('input', sync); sync();
      if (fixed) return;
      let prev = a.kind; // 名称を自分で変えていない間だけ、種類に合わせて名称を入れ直す
      el('kind').addEventListener('change', () => { const k = el('kind').value, ti = el('title'); if (k !== prev && ti.value.trim() === nameOf(prev)) ti.value = nameOf(k); prev = k; });
    },
    save: (v) => pd.saveAnniv(p, { ...v, offsets: pd.OFFSETS.map(([n]) => n).filter((n) => v[`off${n}`]) }, x),
    del: x && { title: '記念日を削除', text: `「${x.title}」を削除します。${fixed ? `基本情報の${baseLabel}も未登録に戻ります。` : ''}`, run: () => pd.deleteAnniv(p, x) },
  });
}

function memoryForm(p, x, done) {
  const m = x || { date: pd.jpToday(), kind: 'thanks', body: '' };
  return openForm({
    title: x ? '思い出・感謝を編集' : '思い出・感謝を記録', draftKey: `people-memory-${x ? x.id : `${p.id}-new`}`, done,
    html: input('日付', 'date', m.date, `type="date" max="${pd.jpToday()}"`) + select('種類', 'kind', pd.MEMORY_KINDS, m.kind) + area('内容', 'body', m.body, 6),
    save: (v) => pd.saveMemory(p, v, x),
    del: x && { title: '記録を削除', text: `${jpDateFull(x.date)}の「${pd.labelOf(pd.MEMORY_KINDS, x.kind)}」の記録を削除します。`, run: () => pd.deleteMemory(x) },
  });
}

function goalForm(p, x, done) {
  const g = x || { kind: 'repay', status: 'todo' };
  return openForm({
    title: x ? '目標を編集' : '恩返しの目標を追加', draftKey: `people-goal-${x ? x.id : `${p.id}-new`}`, done,
    html: select('種類', 'kind', pd.GOAL_KINDS, g.kind) + area('内容', 'title', g.title) + area('今できる行動', 'action', g.action)
      + input('実行予定日', 'planned_on', g.planned_on, 'type="date"') + select('進捗状況', 'status', pd.GOAL_STATUS, g.status)
      + `<div data-done>${input('実際に恩返しした日', 'done_on', g.done_on || pd.jpToday(), `type="date" max="${pd.jpToday()}"`)}${area('恩返しの内容・結果', 'result', g.result, 3)}</div>`,
    setup: (el, body) => { const sync = () => { body.querySelector('[data-done]').hidden = el('status').value !== 'done'; }; el('status').addEventListener('change', sync); sync(); },
    save: (v) => pd.saveGoal(p, v, x),
    del: x && { title: '目標を削除', text: `「${x.title}」を削除します。`, run: () => pd.deleteGoal(x) },
  });
}
