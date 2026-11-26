import { createRequire } from 'module'; const require = createRequire('/home/bug/.npm-global/lib/node_modules/'); const { chromium } = require('@playwright/test');
const b = await chromium.launch();
for (const f of process.argv.slice(2)) {
  const p = await b.newPage(); await p.goto('http://127.0.0.1:8765/index.html');
  await p.evaluate(() => { FX.S.settings.autoRun = false; });
  await p.setInputFiles('#fileInput', f);
  await p.waitForFunction(() => FX.S.cur && FX.S.cur.canvas);
  const t = await p.evaluate(async () => { const it = FX.S.cur, out = {}; for (const m of FX.modules.filter((m) => m.run && m.auto)) { const t0 = performance.now(); await FX.runModule(m, it); out[m.key] = Math.round(performance.now() - t0) + 'ms s' + it.res[m.key].sev + ' ' + (it.res[m.key].findings.filter((x) => x.sev).map((x) => x.text.slice(0, 90)).join(' | ')); } return out; });
  console.log(f, t); await p.close();
}
await b.close();
