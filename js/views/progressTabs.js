// 成長・進捗の5つの画面（週次分析・推移・カレンダー・ロードマップ・達成記録）で共通の切り替え（v0.27.0）。
// 画面のURL（#analysis・#roadmap・#achievements）は以前のまま。
import { h } from '../util.js';

const TABS = [['week', '週次分析', '#analysis'], ['trend', '推移', '#analysis?tab=trend'], ['cal', 'カレンダー', '#analysis?tab=cal'], ['roadmap', 'ロードマップ', '#roadmap'], ['ach', '達成', '#achievements']];
export function progressTabs(cur) {
  const el = h(`<div class="tab-nav"><div class="seg tabs one-tabs">${TABS.map(([id, l]) => `<button data-t="${id}" class="${id === cur ? 'active' : ''}">${l}</button>`).join('')}</div></div>`);
  el.querySelectorAll('[data-t]').forEach((b) => { b.onclick = () => { location.hash = TABS.find(([id]) => id === b.dataset.t)[2]; }; });
  return el;
}
