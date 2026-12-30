// 種目ごとの小さなイラスト：鍛える部位を身体の図で強調（主＝青、補助＝薄い紫）
import { FRONT, BACK } from './views/figure.js';
import { secondaryParts, deltOf } from './plan.js';

const REG = {
  胸: ['front', ['chest']], 肩: ['front', ['shoulder']], 背中: ['back', ['back']],
  二頭筋: ['front', ['armR', 'armL']], 三頭筋: ['back', ['armR', 'armL']], 前腕: ['front', ['forearmR', 'forearmL']],
  腹: ['front', ['waist']], 脚: ['front', ['thighR', 'thighL']], ふくらはぎ: ['back', ['calfR', 'calfL']],
};
export function muscleIcon(ex) {
  const main = deltOf(ex) === 'rear' ? ['back', ['shoulder']] : REG[ex?.part];
  if (!main) return '';
  const side = main[0];
  const sec = secondaryParts(ex).map((p) => REG[p]).filter((r) => r && r[0] === side).flatMap((r) => r[1]);
  const svg = (side === 'front' ? FRONT : BACK).replace(/<text[^>]*>.*?<\/text>/, '').replace('class="fig-svg"', 'class="mi-svg" aria-hidden="true"');
  const t = document.createElement('template');
  t.innerHTML = svg;
  const el = t.content.firstElementChild;
  el.querySelectorAll('[data-r]').forEach((r) => { const id = r.dataset.r; r.setAttribute('class', main[1].includes(id) ? 'mi-main' : sec.includes(id) ? 'mi-sec' : 'base'); });
  return `<span class="mi" title="${side === 'front' ? '前面' : '背面'}">${el.outerHTML}</span>`;
}
