// End-to-end harness: loads each corpus file into the real app, waits for all analyses,
// renders every tab, builds reports, and prints per-module results + any errors.
import { createRequire } from 'module';
const require = createRequire('/home/bug/.npm-global/lib/node_modules/');
const pw = require('@playwright/test'); const chromium = pw[process.env.BROWSER || 'chromium'];
import fs from 'fs';
import path from 'path';

const URL_ = process.env.APP || 'http://127.0.0.1:8765/index.html';
const dir = process.argv[2];
const only = process.argv.slice(3);
const files = (only.length ? only : fs.readdirSync(dir)).map((f) => path.join(dir, f));

const browser = await chromium.launch();
const out = {};
for (const file of files) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  await page.goto(URL_);
  const t0 = Date.now();
  await page.setInputFiles('#fileInput', file);
  // wait until item is ready or errored and nothing busy
  try {
    await page.waitForFunction(() => {
      const S = window.FX && window.FX.S; if (!S || !S.items.length) return false;
      const it = S.items[0];
      if (it.status === 'error') return true;
      if (it.status !== 'ready' || !it.autoStarted) return false;
      if (Object.keys(it.busy).length) return false;
      return window.FX.modules.filter((m) => m.auto && (!it.noPixels || m.pixels === false)).every((m) => it.res[m.key]);
    }, null, { timeout: 180000, polling: 250 });
  } catch (e) { errs.push('TIMEOUT waiting for analyses'); }
  const ms = Date.now() - t0;
  const res = await page.evaluate(async () => {
    const FX = window.FX, it = FX.S.items[0];
    const r = { status: it.status, error: it.error, noPixels: it.noPixels, decodeError: it.decodeError, codec: it.dec && it.dec.codec, dims: it.w + 'x' + it.h, toasts: [...document.querySelectorAll('.toast')].map((t) => t.textContent) };
    if (it.status !== 'ready') return r;
    r.sus = FX.suspicion(it);
    // flagged regions in full-image pixel coordinates, for location checks against ground truth
    const reg = r.regions = {};
    const tilesToRects = (tiles, T, ox, oy) => tiles.map(([tx, ty]) => [ox + tx * T, oy + ty * T, T, T]);
    try { const c = it.d.copymove; if (c) reg.copymove = c.r.shifts.flatMap((s) => s.bbox ? [s.bbox.map((v) => v * c.scaled.factor), [(s.bbox[0] + s.dx) * c.scaled.factor, (s.bbox[1] + s.dy) * c.scaled.factor, s.bbox[2] * c.scaled.factor, s.bbox[3] * c.scaled.factor]] : []); } catch (e) {}
    try { const n = it.d.noise; if (n) reg.noise = tilesToRects(n.r.clusterTiles, n.r.T, n.native.ox, n.native.oy); } catch (e) {}
    try { const e = it.d.ela; if (e) reg.ela = tilesToRects(e.r.clusterTiles, e.r.tile, e.native.ox, e.native.oy); } catch (e) {}
    try { const cp = it.d.compression; if (cp && cp.bm) reg.compression = tilesToRects(cp.bm.clusterTiles, cp.bm.T, cp.native.ox, cp.native.oy); } catch (e) {}
    try { const sp = it.d.splice; if (sp) { const cw = it.w / sp.GX, ch = it.h / sp.GY; reg.splice = sp.flagged.map((c) => [c.gx * cw, c.gy * ch, cw, ch]); } } catch (e) {}
    r.mods = Object.fromEntries(Object.entries(it.res).map(([k, v]) => [k, { sev: v.sev, err: !!v.error, findings: v.findings.map((f) => f.sev + ' ' + f.text.slice(0, 160)) }]));
    // render every tab, collect display errors
    r.renderErrors = [];
    const tabs = [...document.querySelectorAll('#tabs .tab')].map((t) => t.dataset.key);
    for (const k of tabs) {
      FX.switchTab(k);
      await new Promise((r_) => setTimeout(r_, 30));
      const bad = document.querySelector('#panel .card .bad, #panel pre.code');
      const de = [...document.querySelectorAll('#panel h3')].find((x) => /Display error|Error/.test(x.textContent));
      if (de) r.renderErrors.push(k + ': ' + de.closest('.card').textContent.slice(0, 300));
    }
    try { const html = FX.buildHTMLReport(it); r.reportLen = html.length; r.reportFigs = (html.match(/<figure>/g) || []).length; } catch (e) { r.reportErr = e.message + e.stack; }
    try { JSON.stringify(FX.buildData(it)); } catch (e) { r.jsonErr = e.message; }
    return r;
  });
  res.ms = ms; res.errs = errs;
  out[path.basename(file)] = res;
  console.log('\n=== ' + path.basename(file) + ` (${ms} ms) status=${res.status} ${res.error || ''} ${res.noPixels ? 'METADATA-ONLY: ' + res.decodeError : ''} codec=${res.codec} ${res.dims}`);
  if (res.sus) console.log(`  index ${res.sus.index} ${res.sus.label}`);
  for (const [k, v] of Object.entries(res.mods || {})) { console.log(`  [${v.sev}]${v.err ? ' ERR' : ''} ${k}`); v.findings.forEach((f) => console.log('       ' + f)); }
  for (const e of [...errs, ...(res.renderErrors || []), res.reportErr, res.jsonErr].filter(Boolean)) console.log('  !! ' + e);
  if (res.reportLen) console.log(`  report ${res.reportLen} bytes, ${res.reportFigs} figures`);
  await page.close();
}
fs.writeFileSync(path.join(path.dirname(dir), 'e2e_out.json'), JSON.stringify(out, null, 1));
await browser.close();
