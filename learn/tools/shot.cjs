// 使い方: node learn/tools/shot.cjs <json> <出力png>  （JSON＝教材の配列）教材の図とイラストを幅390pxで一覧にする
const { chromium } = require('playwright'), fs = require('fs'), http = require('http'), path = require('path');
const root = path.join(__dirname, '..', '..');
(async () => {
  const L = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const srv = http.createServer((q, r) => { const p = q.url.split('?')[0]; if (p === '/pv') { r.setHeader('content-type', 'text/html; charset=utf-8'); return r.end('<!doctype html><link rel=stylesheet href=/css/app.css><body style="display:block;background:#0B1220"><div id=g style="display:grid;grid-template-columns:repeat(4,350px);gap:14px;padding:14px;align-items:start"></div>'); }
    try { r.setHeader('content-type', p.endsWith('.js') ? 'text/javascript' : 'text/css'); r.end(fs.readFileSync(path.join(root, p))); } catch { r.statusCode = 404; r.end(); } }).listen(0);
  const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 1500, height: 900 } });
  pg.on('pageerror', (e) => console.log('ERR', e.message));
  await pg.goto(`http://localhost:${srv.address().port}/pv`);
  await pg.evaluate(async (L) => { const m = await import('/js/learnViz.js'); g.innerHTML = L.map((x) => `<div class="card" style="margin:0"><b>${x.id}</b><h3 style="margin:4px 0">${x.title}</h3><p style="margin:0">${x.lead}</p>${m.artHtml(x.art)}${m.vizHtml(x.visual)}</div>`).join('');
    document.querySelectorAll('.lv *').forEach((e) => { if (e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline' && e.clientWidth) console.log('はみ出し', e.className, e.textContent.slice(0, 40)); }); }, L);
  await pg.waitForTimeout(1200);
  await pg.screenshot({ path: process.argv[3], fullPage: true }); await b.close(); srv.close();
})();
