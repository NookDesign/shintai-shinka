// ホームに出す項目の選択（v0.27.0）。隠しても記録や機能は消えず、いつでも元に戻せる。
// setting homeLayout には、初期設定から変えた項目だけを { 項目ID: true/false } で保存する（後から項目を足しても既存の設定が壊れない）
import * as db from './db.js';
import { h, modal, toast } from './util.js';

export const HOME_ITEMS = [
  ['今日', [
    ['learn', '今日の学び（1日1つ）', true],
    ['flow', '1日の流れ（起床・本業・就寝など）', true],
    ['menu', '今日の筋トレメニュー', true],
    ['cond', '今日の記録（自己ベストなど）', true],
    ['trainer', 'トレーナーの評価', true],
  ]],
  // 2026-12-30 本人指示「食事、睡眠、健康はいらない」で初期オフ。オンにすると達成状況の数・今日の記録・1日の流れ・トレーナーにも戻る
  ['食事・睡眠・健康', [
    ['meal', '食事', false],
    ['sleep', '睡眠・体調', false],
    ['sore', '筋肉痛・疲労の身体マップ', false],
  ]],
  ['現在地', [
    ['body', '身体', true], ['biz', '事業', true], ['mind', '思考・自己成長', true], ['mercari', 'メルカリ', true],
    ['money', 'お金', true], ['life', '生活・時間', true], ['goals', '人生の目標', true],
  ]],
  ['表示のしかた', [
    ['detail', '現在地に細かい数字も出す', false],
    ['empty', 'まだ記録がない分野もカードで出す', false],
  ]],
];
const DEFAULTS = Object.fromEntries(HOME_ITEMS.flatMap(([, xs]) => xs.map(([id, , on]) => [id, on])));

export async function getHomeLayout() { return { ...DEFAULTS, ...((await db.getSetting('homeLayout', null)) || {}) }; }

export async function homeLayoutForm() {
  const cur = await getHomeLayout();
  const body = h(`<div><p class="small muted" style="margin-top:0">外してもホームに出なくなるだけで、記録は消えません。「飲んだらタップ」「今日の達成状況」「予定」はいつも出ます。</p>
    ${HOME_ITEMS.map(([g, xs]) => `<h4 class="hl-h">${g}</h4>${xs.map(([id, l]) => `<label class="hl-row"><span>${l}</span><input type="checkbox" name="${id}" ${cur[id] ? 'checked' : ''}></label>`).join('')}`).join('')}</div>`);
  return modal({ title: 'ホームに出す項目', body, actions: [
    { label: 'キャンセル', value: false },
    { label: '初期設定に戻す', value: true, onClick: async () => { await db.setSetting('homeLayout', null); toast('ホームを初期設定に戻しました'); } },
    { label: '保存', cls: 'btn-primary', value: true, onClick: async () => {
      const diff = {};
      body.querySelectorAll('input[name]').forEach((i) => { if (i.checked !== DEFAULTS[i.name]) diff[i.name] = i.checked; });
      await db.setSetting('homeLayout', Object.keys(diff).length ? diff : null);
      toast('ホームの表示を変更しました');
    } },
  ] });
}
