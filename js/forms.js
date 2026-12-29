// 入力フォーム（モーダル）— ホームのワンタップ入力と各画面で共用
import * as db from './db.js';
import { today, num, esc, modal, toast, h, jpDateFull } from './util.js';
import { getSizeInterval } from './data.js';
import { KINDS, saveTargets } from './quickSupp.js';

export const SIZE_FIELDS = [
  { k: 'chest', label: '胸囲' }, { k: 'shoulderWidth', label: '肩幅' },
  { k: 'armL', label: '上腕（左）' }, { k: 'armR', label: '上腕（右）' },
  { k: 'forearmL', label: '前腕（左）' }, { k: 'forearmR', label: '前腕（右）' },
  { k: 'waist', label: 'ウエスト' },
  { k: 'thighL', label: '太もも（左）' }, { k: 'thighR', label: '太もも（右）' },
  { k: 'calfL', label: 'ふくらはぎ（左）' }, { k: 'calfR', label: 'ふくらはぎ（右）' },
  // 2026-12-13 本人指示で「肩周り」→「肩幅」に変更。以前の肩周りの値は消さず、記録がある場合だけ表示する
  { k: 'shoulder', label: '肩周り（旧）', legacy: true },
];
export const visibleSizeFields = (list) => SIZE_FIELDS.filter((f) => !f.legacy || list.some((m) => m[f.k] != null));

function errBox(wrap, msg) { const e = wrap.querySelector('.form-err'); e.textContent = msg; e.style.display = msg ? '' : 'none'; }

export async function weightForm(existing = null) {
  const rec = existing || { date: today(), weight: '', note: '' };
  const body = h(`<div>
    <div class="row"><div class="field"><label>日付</label><input type="date" name="date" value="${esc(rec.date)}" max="${today()}"></div>
    <div class="field"><label>体重（kg）</label><input type="number" name="weight" inputmode="decimal" step="0.1" placeholder="例 53.6" value="${rec.weight ?? ''}"></div></div>
    <div class="field"><label>メモ（任意）</label><input name="note" placeholder="例 起床後・トイレ後" value="${esc(rec.note || '')}"></div>
    <p class="small muted">実際に測った値だけを入力してください。1日1件まで記録できます。</p>
    <p class="small red form-err" style="display:none"></p></div>`);
  return modal({
    title: existing ? '体重を編集' : '体重を記録', body, draftKey: `weight:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const date = wrap.querySelector('[name=date]').value;
        const weight = num(wrap.querySelector('[name=weight]').value);
        const note = wrap.querySelector('[name=note]').value.trim();
        if (!date) return errBox(wrap, '日付を入力してください'), false;
        if (date > today()) return errBox(wrap, '未来の日付は記録できません'), false;
        if (weight === null || weight < 20 || weight > 300) return errBox(wrap, '体重を正しく入力してください（20〜300kg）'), false;
        const same = (await db.getByDate('weights', date)).filter((w) => !existing || w.id !== existing.id);
        if (same.length) return errBox(wrap, `${jpDateFull(date)}の体重は既に記録されています（${same[0].weight}kg）。重複を防ぐため、履歴から編集してください。`), false;
        await db.put('weights', { ...(existing || {}), date, weight: Math.round(weight * 10) / 10, note, source: 'measured' });
        toast(existing ? '体重を更新しました' : `体重 ${weight.toFixed(1)}kg を記録しました`);
      },
    }],
  });
}

export async function sizeForm(existing = null) {
  const rec = existing || { date: today() };
  const ROWS = [['胸囲', 'chest'], ['肩幅', 'shoulderWidth'], ['上腕', 'armL', 'armR'], ['前腕', 'forearmL', 'forearmR'], ['ウエスト', 'waist'], ['太もも', 'thighL', 'thighR'], ['ふくらはぎ', 'calfL', 'calfR']];
  const inp = (k, ph) => `<input class="inp" type="number" inputmode="decimal" step="0.1" name="${k}" placeholder="${ph}" value="${rec[k] ?? ''}">`;
  const body = h(`<div class="compact">
    <div class="row" style="gap:8px"><div class="field" style="flex:1 1 45%"><label>測定日</label><input type="date" name="date" value="${esc(rec.date)}" max="${today()}"></div>
    <div class="field" style="flex:1 1 45%"><label>メモ（任意）</label><input name="note" value="${esc(rec.note || '')}"></div></div>
    <div class="size-grid"><span></span><span class="muted small">左</span><span class="muted small">右</span>
    ${(rec.shoulder != null ? [...ROWS, ['肩周り（旧）', 'shoulder']] : ROWS).map(([label, a, b]) => `<label>${label}</label>${b ? inp(a, '左') + inp(b, '右') : `<div class="span-lr">${inp(a, 'cm')}</div>`}`).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">測った部位だけ入力（空欄は未記録）</p>
    <p class="small red form-err" style="display:none;margin:4px 0 0"></p></div>`);
  return modal({
    title: existing ? '身体サイズを編集' : '身体サイズを記録', body, draftKey: `size:${existing?.id || 'new'}`,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const date = wrap.querySelector('[name=date]').value;
        if (!date || date > today()) return errBox(wrap, '日付を正しく入力してください'), false;
        const out = { ...(existing || {}), date, note: wrap.querySelector('[name=note]').value.trim(), source: 'measured' };
        let n = 0;
        for (const f of SIZE_FIELDS) {
          const el = wrap.querySelector(`[name=${f.k}]`);
          if (!el) continue; // 表示していない項目（旧・肩周り）は既存の値をそのまま残す
          const v = num(el.value);
          if (v !== null && (v < 10 || v > 200)) return errBox(wrap, `${f.label}の値を確認してください（10〜200cm）`), false;
          out[f.k] = v; if (v !== null) n++;
        }
        if (!n) return errBox(wrap, '少なくとも1つの部位を入力してください'), false;
        const same = (await db.getByDate('measurements', date)).filter((m) => !existing || m.id !== existing.id);
        if (same.length) return errBox(wrap, 'この日付の測定は既にあります。履歴から編集してください。'), false;
        await db.put('measurements', out);
        toast('身体サイズを記録しました');
      },
    }],
  });
}

// ホーム「飲んだらタップ」の1日の目標（粉末の量・g）
export function suppTargetForm(cur) {
  const val = (v) => (v == null ? '' : v);
  const body = h(`<div><p class="small muted">1日に飲む粉末の量です。空欄にすると目標なしになります。</p>${Object.entries(KINDS).map(([k, v]) => `<div class="hsp-form"><b>${v.name}</b><div class="grid-2">
    <div class="field"><label>目標（g）</label><input name="${k}Min" inputmode="decimal" value="${val(cur[k]?.min)}"></div>
    <div class="field"><label>上限（g・任意）</label><input name="${k}Max" inputmode="decimal" value="${val(cur[k]?.max)}"></div></div></div>`).join('')}<div class="form-err" style="display:none"></div></div>`);
  return modal({
    title: '1日の目標を変更', body,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const out = {};
        for (const [k, v] of Object.entries(KINDS)) {
          const [min, max] = ['Min', 'Max'].map((x) => { const s = wrap.querySelector(`[name=${k}${x}]`).value.trim(); return s === '' ? null : num(s) ?? NaN; });
          if ([min, max].some((n) => n !== null && !(n > 0 && n <= 1000))) return errBox(wrap, `${v.name}は1〜1000gの数値で入力してください`), false;
          if (max !== null && (min === null || max < min)) return errBox(wrap, `${v.name}の上限は、目標以上の値にしてください`), false;
          out[k] = { min, max };
        }
        await saveTargets(out);
      },
    }],
  });
}

// 身体測定を何日ごとに記録するか（ホームと身体管理「身体サイズ」から変更）
export async function sizeIntervalForm() {
  const body = h(`<div><p class="small muted" style="margin-top:0">最後の測定からこの日数がたつまでは、ホームの身体測定が「済」になります。</p>
    <div class="field"><label>測定の間隔（日）</label><input name="days" type="number" inputmode="numeric" min="1" max="365" value="${await getSizeInterval()}"></div><div class="form-err" style="display:none"></div></div>`);
  return modal({
    title: '身体測定の間隔', body,
    actions: [{ label: 'キャンセル', value: null }, {
      label: '保存', cls: 'btn-primary', value: true,
      onClick: async (wrap) => {
        const n = num(wrap.querySelector('[name=days]').value);
        if (!Number.isInteger(n) || n < 1 || n > 365) return errBox(wrap, '1〜365の整数で入力してください'), false;
        await db.setSetting('sizeIntervalDays', n);
      },
    }],
  });
}
