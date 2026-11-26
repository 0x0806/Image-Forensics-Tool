// Interaction test: multi-file loading, fast switching mid-analysis, batch, compare, controls, exports, mobile layout.
// Usage: APP=http://127.0.0.1:8765/index.html node tests/interact.mjs <dir with images>
import { createRequire } from 'module';
import path from 'path';
const require = createRequire('/home/bug/.npm-global/lib/node_modules/');
const pw = require('@playwright/test');
const browserType = pw[process.env.BROWSER || 'chromium'];
const APP = process.env.APP || 'http://127.0.0.1:8765/index.html';
const dir = process.argv[2];
const files = ['clean_q90.jpg', 'copymove.png', 'stego_lsb.png', 'notimage.jpg'].map((f) => path.join(dir, f));
const results = [];
const ok = (name, cond, info) => { results.push({ name, ok: !!cond, info }); console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || info === undefined ? '' : '  ' + JSON.stringify(info))); };

const browser = await browserType.launch();
for (const vp of [{ width: 1400, height: 900, label: 'desktop' }, { width: 390, height: 844, label: 'phone' }]) {
  const page = await browser.newPage({ viewport: vp, acceptDownloads: true });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/could not be decoded/.test(m.text())) errs.push(m.text()); });
  await page.goto(APP);
  await page.setInputFiles('#fileInput', files);
  await page.waitForFunction(() => FX.S.items.length === 4 && FX.S.items.every((i) => i.status !== 'loading'), null, { timeout: 60000 });
  // switch quickly between images while analyses are still running
  for (let k = 0; k < 6; k++) { await page.evaluate((i) => FX.selectItem(FX.S.items[i % 3]), k); await page.waitForTimeout(120); }
  await page.evaluate(() => FX.selectItem(FX.S.items[1]));
  await page.waitForFunction(() => { const it = FX.S.cur; return it.autoStarted && !Object.keys(it.busy).length && FX.modules.filter((m) => m.auto).every((m) => it.res[m.key]); }, null, { timeout: 120000 });
  ok(`${vp.label}: analyses complete after fast switching`, true);
  ok(`${vp.label}: copy-move still detected after switching`, await page.evaluate(() => FX.S.cur.res.copymove.sev === 3));
  // metadata-only item is selectable and renders
  await page.evaluate(() => FX.selectItem(FX.S.items[3]));
  await page.waitForFunction(() => FX.S.cur.res.metadata, null, { timeout: 20000 });
  ok(`${vp.label}: metadata-only item renders`, await page.evaluate(() => FX.S.cur.noPixels && !!document.querySelector('.nopix-box') && document.querySelectorAll('#tabs .tab').length <= 5));
  // batch analysis of everything
  await page.evaluate(() => FX.selectItem(FX.S.items[0]));
  await page.evaluate(() => FX.switchTab('batch'));
  await page.click('text=Analyse all images');
  await page.waitForSelector('.toast:has-text("Batch analysis finished")', { timeout: 180000 });
  ok(`${vp.label}: batch finished, every pixel item scored`, await page.evaluate(() => FX.S.items.filter((i) => !i.noPixels).every((i) => (i.released && i.snap ? i.snap.sus.tests : FX.suspicion(i).tests) > 5)));
  ok(`${vp.label}: near-duplicate matrix shown`, await page.locator('text=Near-duplicate matrix').count() > 0);
  // similarity: compare with a released queue item, near-duplicate list
  await page.evaluate(() => FX.selectItem(FX.S.items[0]).then(() => FX.switchTab('similarity')));
  await page.waitForSelector('#panel select');
  const id = await page.evaluate(() => String(FX.S.items[1].id));
  await page.selectOption('#panel select', id);
  await page.waitForSelector('#panel dt:has-text("SSIM")', { timeout: 30000 });
  ok(`${vp.label}: compare with released queue item works`, true);
  ok(`${vp.label}: other-images card lists queue`, await page.locator('text=Other loaded images').count() > 0);
  // controls: ELA quality slider re-runs ELA and splice
  await page.evaluate(() => FX.switchTab('ela'));
  await page.waitForSelector('#panel input[type=range]');
  await page.evaluate(() => { const r = document.querySelector('.panel-controls input[type=range]'); r.value = 75; r.dispatchEvent(new Event('change')); });
  await page.waitForFunction(() => FX.S.cur.res.ela && FX.S.cur.res.ela.data.quality === 75 && FX.S.cur.res.splice, null, { timeout: 60000 });
  ok(`${vp.label}: ELA control re-runs`, true);
  // ghost analysis
  await page.evaluate(() => FX.switchTab('compression'));
  await page.click('text=Run JPEG ghost analysis');
  await page.waitForSelector('text=Global minimum near quality', { timeout: 60000 });
  ok(`${vp.label}: JPEG ghost analysis runs`, true);
  // every tab renders without display error
  const bad = await page.evaluate(async () => { const out = []; for (const t of [...document.querySelectorAll('#tabs .tab')].map((x) => x.dataset.key)) { FX.switchTab(t); await new Promise((r) => setTimeout(r, 40)); if ([...document.querySelectorAll('#panel h3')].some((h) => /Display error/.test(h.textContent))) out.push(t); } return out; });
  ok(`${vp.label}: all tabs render`, !bad.length, bad);
  // exports
  await page.evaluate(() => FX.switchTab('report'));
  for (const [label, ext] of [['JSON data', '.json'], ['HTML report (self-contained)', '.html']]) {
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click(`text=${label}`)]);
    ok(`${vp.label}: export ${ext}`, dl.suggestedFilename().endsWith(ext), dl.suggestedFilename());
  }
  const [csv] = await Promise.all([page.waitForEvent('download', { timeout: 30000 }), page.click('text=⭳ Batch CSV')]);
  ok(`${vp.label}: export CSV`, csv.suggestedFilename().endsWith('.csv'));
  // remove an item
  await page.evaluate(() => document.querySelectorAll('.frame-x')[2].click());
  ok(`${vp.label}: remove item`, await page.evaluate(() => FX.S.items.length === 3));
  // layout: no horizontal page scroll
  ok(`${vp.label}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]));
  ok(`${vp.label}: no runtime errors`, !errs.length, errs.slice(0, 5));
  await page.close();
}
await browser.close();
const fail = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - fail}/${results.length} interaction checks passed`);
process.exit(fail ? 1 : 0);
