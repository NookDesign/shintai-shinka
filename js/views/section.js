// 人生再構築 — 事業管理・人生設計・思考・自己成長・お金・資産管理（第1段階：準備中＋REBUILDから取り込んだ記録の確認）
import { SECTIONS, storedCounts, tableLabel } from '../rebuild.js';
import { h, esc } from '../util.js';

const PLAN = {
  biz: { desc: '事業ごとの目標・売上・利益・経費、事業資金、商品・仕入・在庫、面談記録、学び、振り返り、月間・年間の分析。', step: '第4段階' },
  life: { desc: '人生ビジョン・理念、長期・中期・短期の目標、BIG GOALS（やりたいこと）、マイルストーン、年表、目標ごとの進捗。', step: '第5段階' },
  mind: { desc: '日報、読書・学びの記録、面談からの気づき、日々の振り返り、自己分析、課題と改善点。', step: '第5段階' },
  money: { desc: '収入・支出、固定費・変動費、月間キャッシュフロー、口座残高・貯金、借入残高と返済履歴、資産推移、グラフ。', step: '第2段階' },
};

export async function renderSection(c, params, id) {
  const sec = SECTIONS[id];
  const plan = PLAN[id];
  const stored = await storedCounts();
  const rows = Object.keys(sec.tables).map((t) => [t, stored[t] || 0]);
  const total = rows.reduce((a, [, n]) => a + n, 0);
  c.appendChild(h(`<div class="page-head"><div><h1>${esc(sec.label)}</h1><p>この画面は準備中です（${esc(plan.step)}で公開予定）</p></div></div>`));
  const g = h('<div class="grid g2"></div>');
  g.appendChild(h(`<div class="card todo-box"><h3>${esc(sec.label)}は準備中です <span class="badge badge-todo">未実装・${esc(plan.step)}</span></h3>
    <p class="muted">${esc(plan.desc)}</p><p class="muted small" style="margin-bottom:0">完成し動作確認が済んだら、この画面から使えるようになります。</p></div>`));
  g.appendChild(h(`<div class="card"><h2><span>REBUILDから取り込んだ記録</span><span class="small muted">${total}件</span></h2>
    ${total ? rows.filter(([, n]) => n).map(([t, n]) => `<div class="kv"><span>${esc(tableLabel(t))}</span><span>${n}件</span></div>`).join('')
      : '<p class="muted small">まだ取り込んでいません。設定の「REBUILDのデータを取り込む」から、REBUILDで書き出したファイルを読み込めます。</p>'}
    ${total ? '<p class="small muted" style="margin-bottom:0">取り込んだ記録は端末に保存済みです。中身は変更していません。この画面が完成すると、ここで表示・編集できるようになります。</p>' : ''}
    <div class="row" style="margin-top:10px"><a class="btn btn-sm" href="#settings?to=rebuildImport">取り込み画面を開く</a></div></div>`));
  c.appendChild(g);
}
