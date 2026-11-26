/* Image Forensics Tool – application shell: loading, tabs, orchestration, overview, batch, report/export */
(function (g) {
  'use strict';
  const FX = g.FX, U = FX.ui, h = FX.h, S = FX.S;
  const $ = (id) => document.getElementById(id);
  const VERSION = '3.0.0';
  let idSeq = 1;
  S.tab = 'overview';

  /* ---------- settings ---------- */
  function loadSettings() { try { Object.assign(S.settings, JSON.parse(localStorage.getItem('fx-settings') || '{}')); } catch (_) { /* storage unavailable */ } }
  function saveSettings() { try { localStorage.setItem('fx-settings', JSON.stringify(S.settings)); } catch (_) { /* ignore */ } }
  function applyTheme() {
    const t = S.settings.theme;
    if (t === 'auto') document.documentElement.removeAttribute('data-theme'); else document.documentElement.setAttribute('data-theme', t);
    const meta = document.querySelector('meta[name="color-scheme"]'); if (meta) meta.content = t === 'auto' ? 'dark light' : t;
  }

  /* ---------- special (non-analysis) tabs ---------- */
  const SPECIAL = [
    { key: 'overview', title: 'Overview', icon: '🧭', desc: 'Combined assessment of every test, key facts and the most important findings.' },
  ];
  const TAIL = [
    { key: 'batch', title: 'Batch', icon: '🗂️', desc: 'All loaded images side by side: quick facts, suspicion index, near-duplicate detection.' },
    { key: 'report', title: 'Report & Export', icon: '📤', desc: 'Case details and export to JSON, HTML, PDF (print) or CSV.' },
  ];
  const SHORT = { histogram: 'Histogram', metadata: 'Metadata', ela: 'ELA', stego: 'Steganography', compression: 'Compression', noise: 'Noise / PRNU', splice: 'Splicing', copymove: 'Copy-Move', frequency: 'Frequency / AI', similarity: 'Similarity', geo: 'Geolocation', viewer: 'Viewer', report: 'Report' };
  const allTabs = () => SPECIAL.concat(FX.modules, TAIL);
  const tabMeta = (k) => allTabs().find((t) => t.key === k);

  /* ---------- scoring ---------- */
  const SEV_W = [0, 0.12, 0.45, 1];
  FX.suspicion = function (it) {
    let prod = 1, n = 0;
    const parts = [];
    for (const m of FX.modules) {
      const r = it.res[m.key];
      if (!r || !m.weight) continue;
      n++;
      const c = m.weight * SEV_W[r.sev];
      prod *= 1 - c;
      if (r.sev) parts.push({ key: m.key, title: m.title, sev: r.sev, contribution: c });
    }
    const index = Math.round((1 - prod) * 100);
    const label = !n ? 'Pending' : index < 20 ? 'Low' : index < 45 ? 'Moderate' : index < 70 ? 'Elevated' : 'High';
    return { index, label, parts, tests: n };
  };
  const idxColor = (i) => 'rgb(' + FX.risk(Math.min(1, i / 70)).join(',') + ')';

  /* ---------- progress ---------- */
  function progress(frac, label) {
    const bar = $('progress'), fill = bar.firstElementChild, txt = $('status');
    if (frac === null) { bar.classList.remove('on'); txt.textContent = ''; return; }
    bar.classList.add('on'); fill.style.width = Math.round(frac * 100) + '%'; txt.textContent = label || '';
  }

  /* ---------- loading ---------- */
  async function addFiles(list) {
    // every file is accepted: the real format is identified from its bytes, and files that cannot be decoded still get
    // hashes, structure and metadata analysis
    const files = Array.from(list).filter((f) => f.size > 0);
    const skipped = list.length - files.length;
    if (skipped) U.toast(`${skipped} empty file(s) skipped`, 'err');
    if (!files.length) return;
    if (files.length > 200) { U.toast('Only the first 200 files were added', 'err'); files.length = 200; }
    document.body.classList.add('has-items');
    const added = []; let picked = false;
    for (let i = 0; i < files.length; i++) {
      const it = { id: idSeq++, file: files[i], res: {}, d: {}, cache: {}, busy: {}, status: 'loading', hashes: {}, meta: { caseId: '', examiner: '', notes: '' } };
      S.items.push(it); added.push(it);
    }
    renderQueue();
    for (let i = 0; i < added.length; i++) {
      progress(i / added.length, `Reading ${added[i].file.name}…`);
      await loadItem(added[i], !picked);
      renderQueue();
      if (!picked && added[i].status === 'ready') { picked = true; await selectItem(added[i]); }
      else if (added[i].status === 'error') U.toast(`${added[i].file.name}: ${added[i].error}`, 'err');
      if (added[i].noPixels) U.toast(`${added[i].file.name}: ${added[i].decodeError} Metadata and structure are still analysed.`, 'err');
    }
    progress(null);
    renderTabs(); renderPanel();
  }
  async function decode(it) {
    if (it.canvas || it.noPixels) return;
    const r = await FX.decodeImage(it.buf, it.info, it.file);
    it.canvas = r.canvas; it.w = r.canvas.width; it.h = r.canvas.height;
    it.dec = { codec: r.codec, note: r.note, partial: r.partial, preview: r.preview, vector: r.vector };
    it.info.decode = it.dec;
  }
  async function loadItem(it, keep) {
    try {
      it.buf = await it.file.arrayBuffer();
      it.info = await FX.parseFile(it.buf, it.file);
      await FX.tick();
      const u8 = new Uint8Array(it.buf);
      it.hashes = { md5: FX.md5(u8), sha256: FX.sha256(u8) };
      await FX.tick();
      try { await decode(it); }
      catch (e) {
        // keep the file: metadata, structure and hashes do not need pixels
        console.warn(it.file.name, e.details || e);
        it.noPixels = true; it.decodeError = e.message; it.status = 'ready'; it.w = 0; it.h = 0;
        it.thumb = null; it.quick = null;
        return;
      }
      const sc = FX.getScaled(it, 512), th = document.createElement('canvas'), k = 72 / Math.max(sc.w, sc.h);
      th.width = Math.max(1, Math.round(sc.w * k)); th.height = Math.max(1, Math.round(sc.h * k));
      th.getContext('2d').drawImage(sc.canvas, 0, 0, th.width, th.height);
      it.thumb = th.toDataURL('image/jpeg', 0.7);
      const pv = FX.getScaled(it, 640).canvas; it.previewUrl = pv.toDataURL('image/jpeg', 0.85);
      it.quick = { pHash: FX.hashes(FX.toGray(sc.img), sc.w, sc.h).pHash };
      it.status = 'ready';
      if (!keep) releaseHeavy(it);
    } catch (e) {
      console.error(e);
      it.status = 'error';
      const fmt = it.info ? it.info.format : 'UNKNOWN';
      it.error = `Could not read ${fmt === 'UNKNOWN' ? 'this file' : 'this ' + fmt + ' file'}: ${e.message}`;
      if (it.info) it.hashes = it.hashes || {};
    }
  }
  function releaseHeavy(it) {
    it.snap = { sus: FX.suspicion(it), mods: Object.fromEntries(Object.entries(it.res).map(([k, v]) => [k, { sev: v.sev, summary: v.summary }])), top: topFinding(it) };
    it.canvas = null; it.cache = {}; it.d = {}; it.released = !it.noPixels;
  }
  function topFinding(it) {
    let best = null;
    for (const m of FX.modules) { const r = it.res[m.key]; if (!r) continue; for (const f of r.findings) if (f.sev > 0 && (!best || f.sev > best.sev)) best = { sev: f.sev, text: f.text, mod: m.title }; }
    return best;
  }

  async function selectItem(it) {
    if (!it || it.status !== 'ready') return;
    if (S.cur && S.cur !== it && S.items.length > 1) releaseHeavy(S.cur);
    S.cur = it;
    if (it.released) { try { await decode(it); } catch (e) { U.toast(e.message, 'err'); return; } it.res = {}; it.released = false; it.autoStarted = false; }
    if (it.noPixels && it.res && !it.autoStarted) it.res = {};
    document.body.classList.add('has-image');
    renderQueue(); renderSummaryBar(); renderTabs(); renderPanel();
    if (S.settings.autoRun && !it.autoStarted) runAll(it);
  }

  /* ---------- running ---------- */
  const DEPS = { ela: ['splice'], noise: ['splice', 'frequency'], compression: ['splice'] };
  FX.needsPixels = (m) => m.pixels !== false;
  FX.runModule = async function (m, it) {
    if (!m.run || (!it.canvas && FX.needsPixels(m))) return;
    if (it.busy[m.key]) return it.busy[m.key];
    const p = (async () => {
      try {
        it.res[m.key] = await m.run(it);
        // pixel statistics of a rasterised vector drawing say nothing about editing or cameras
        if (it.dec && it.dec.vector && FX.needsPixels(m) && it.res[m.key].sev) {
          const r = it.res[m.key]; r.findings.forEach((f) => { if (f.sev) { f.sev = 0; f.text += ' (Vector graphic: not meaningful.)'; } }); r.sev = 0;
        }
      }
      catch (e) { console.error(m.key, e); it.res[m.key] = { sev: 0, summary: 'Test failed: ' + e.message, findings: [{ sev: 0, text: 'This test failed to run: ' + e.message }], data: {}, error: true }; }
      finally { delete it.busy[m.key]; }
      FX.onResultChanged(it, m.key);
    })();
    it.busy[m.key] = p;
    if (S.cur === it) { renderTabs(); if (S.tab === m.key) renderPanel(); }
    return p;
  };
  async function rerun(key, it) {
    const m = FX.byKey(key);
    delete it.res[key]; delete it.d[key];
    await FX.runModule(m, it);
    for (const dep of DEPS[key] || []) if (it.res[dep]) { delete it.res[dep]; delete it.d[dep]; await FX.runModule(FX.byKey(dep), it); }
  }
  async function runAll(it, force) {
    it.autoStarted = true;
    const mods = FX.modules.filter((m) => m.run && (force || m.auto) && (!it.noPixels || !FX.needsPixels(m)));
    for (let i = 0; i < mods.length; i++) {
      if (it.released || (!it.canvas && !it.noPixels)) return;
      if (S.cur === it) progress(i / mods.length, `Analysing: ${mods[i].title}`);
      if (force || !it.res[mods[i].key]) { if (force) { delete it.res[mods[i].key]; delete it.d[mods[i].key]; } await FX.runModule(mods[i], it); }
      await FX.tick();
    }
    if (S.cur === it) progress(null);
    FX.onResultChanged(it);
  }
  FX.onResultChanged = function (it) {
    if (S.cur === it) { renderTabs(); renderSummaryBar(); if (S.tab === 'overview' || S.tab === 'batch') renderPanel(); }
    renderQueue();
  };

  /* ---------- queue (film strip) ---------- */
  function renderQueue() {
    const q = $('queue');
    q.replaceChildren(...S.items.map((it, n) => {
      const sus = it.status === 'ready' ? (it.released && it.snap ? it.snap.sus : FX.suspicion(it)) : null;
      return h('li', { class: 'frame' + (S.cur === it ? ' active' : '') + (it.status === 'error' ? ' err' : '') },
        h('button', { type: 'button', class: 'frame-btn', onclick: () => selectItem(it), 'aria-current': S.cur === it ? 'true' : null, title: it.file.name },
          it.thumb ? h('img', { src: it.thumb, alt: '', width: 64, height: 64 }) : h('span', { class: 'frame-ph', text: it.status === 'error' ? '!' : '…' }),
          h('span', { class: 'frame-name', text: it.file.name }),
          h('span', { class: 'frame-sub', text: it.status === 'error' ? 'Cannot read' : it.status === 'loading' ? 'Loading' : it.noPixels ? 'Metadata only' : sus && sus.tests ? `Index ${sus.index}` : `${it.w}×${it.h}` })),
        h('button', { type: 'button', class: 'frame-x', 'aria-label': 'Remove ' + it.file.name, title: 'Remove', onclick: () => removeItem(it) }, '×'));
    }));
    document.body.classList.toggle('multi', S.items.length > 1);
  }
  function removeItem(it) {
    const i = S.items.indexOf(it); if (i < 0) return;
    S.items.splice(i, 1); if (it.url) URL.revokeObjectURL(it.url);
    if (S.cur === it) { S.cur = null; const next = S.items.find((x) => x.status === 'ready'); if (next) selectItem(next); else { document.body.classList.remove('has-image'); if (!S.items.length) document.body.classList.remove('has-items'); renderQueue(); renderSummaryBar(); renderTabs(); renderPanel(); } }
    else renderQueue();
  }

  /* ---------- summary bar ---------- */
  function renderSummaryBar() {
    const bar = $('summaryBar'), it = S.cur;
    if (!it) { bar.replaceChildren(); return; }
    const sus = FX.suspicion(it), info = it.info;
    const q = info.qualityInfo && info.qualityInfo.luma ? 'JPEG Q≈' + info.qualityInfo.luma.quality : null;
    const thumb = it.noPixels ? h('div', { class: 'sb-thumb specimen nopix', title: it.decodeError, text: info.format }) : h('button', { type: 'button', class: 'sb-thumb specimen', 'aria-label': 'Enlarge image', onclick: () => U.lightbox(it.canvas, it.file.name) }, h('img', { src: it.thumb, alt: '' }));
    bar.replaceChildren(thumb,
      h('div', { class: 'sb-main' }, h('h2', { class: 'sb-name', title: it.file.name, text: it.file.name }),
        h('p', { class: 'sb-facts' }, [info.format + (info.raw ? ' · ' + info.raw : ''), it.noPixels ? 'not decodable – metadata only' : `${it.w} × ${it.h} px`, it.dec && (it.dec.preview || it.dec.partial) ? (it.dec.preview ? 'embedded preview' : 'partially decoded') : null, FX.fmtBytes(it.file.size), q, info.exif && info.exif.flat.Model, info.exif && info.exif.gps ? 'has GPS' : null].filter(Boolean).join('  ·  ')),
        h('div', { class: 'sb-actions' }, U.btn('Run all tests', () => runAll(it, true), 'primary', { title: 'Run every analysis again' }), U.btn('Report', () => switchTab('report'), 'ghost'))),
      h('div', { class: 'index', title: 'Weighted combination of all completed tests. Not a probability.' },
        h('div', { class: 'index-head' }, h('span', { class: 'index-num', text: sus.tests ? sus.index : '–' }), h('span', { class: 'index-lab' }, h('strong', { text: sus.label }), h('span', { text: sus.tests ? `suspicion index from ${sus.tests} tests` : 'tests running' }))),
        U.ruler(sus.tests ? sus.index : 0)));
  }

  /* ---------- tabs ---------- */
  const GROUPS = [[null, ['overview']], ['File', ['metadata', 'compression']], ['Pixels', ['histogram', 'ela', 'noise', 'stego', 'frequency']], ['Manipulation', ['splice', 'copymove']], ['Context', ['geo', 'similarity', 'viewer']], ['Output', ['batch', 'report']]];
  function renderTabs() {
    const nav = $('tabs'), it = S.cur, out = [];
    for (const [label, keys] of GROUPS) {
      const tabs = keys.map(tabMeta).filter((t) => t && !(t.key === 'batch' && S.items.length < 2) && !(it && it.noPixels && FX.modules.includes(t) && (t.noRun || FX.needsPixels(t))));
      if (!tabs.length) continue;
      if (label) out.push(h('div', { class: 'rail-group', role: 'presentation', text: label }));
      for (const t of tabs) {
        const r = it && it.res[t.key], busy = it && it.busy[t.key];
        out.push(h('button', { type: 'button', role: 'tab', id: 'tab-' + t.key, class: 'tab' + (S.tab === t.key ? ' active' : ''), 'aria-selected': S.tab === t.key ? 'true' : 'false', 'aria-controls': 'panel', tabindex: S.tab === t.key ? 0 : -1, onclick: () => switchTab(t.key), dataset: { key: t.key } },
          h('span', { class: 'tl', text: SHORT[t.key] || t.title }),
          busy ? h('span', { class: 'tag-mk busy', title: 'running' }) : r && t.run !== false && r.sev !== undefined && tabMeta(t.key).run ? h('span', { class: 'tag-mk sev' + r.sev, title: 'Severity: ' + U.sevName[r.sev], text: r.sev || '' }) : null));
      }
    }
    nav.replaceChildren(...out);
    $('panel').setAttribute('aria-labelledby', 'tab-' + S.tab);
  }
  function switchTab(key) {
    if (S.tab === key) return;
    S.tab = key; renderTabs(); renderPanel();
    const active = document.querySelector('#tabs .tab.active'); if (active) active.scrollIntoView({ block: 'nearest', inline: 'center' });
    window.scrollTo({ top: 0 });
    try { history.replaceState(null, '', '#' + key); } catch (_) { /* file:// */ }
  }

  /* ---------- panel ---------- */
  function renderPanel() {
    const panel = $('panel'), it = S.cur, tm = tabMeta(S.tab);
    if (!it) { panel.replaceChildren(); return; }
    let m = FX.byKey(S.tab);
    if (it.noPixels && m && (m.noRun || (m.run && FX.needsPixels(m)))) { S.tab = 'overview'; m = null; renderTabs(); }
    const tm2 = tabMeta(S.tab);
    const head = h('header', { class: 'panel-head' }, h('div', null, h('h2', null, tm2.title), h('p', { class: 'desc', text: tm2.desc })));
    const body = h('div', { class: 'panel-body' });
    const res = it.res[S.tab];
    if (m && m.run) {
      const actions = h('div', { class: 'panel-actions' });
      if (res) actions.append(U.badge(res.sev), U.btn('Re-run', async () => { await rerun(S.tab, it); }, 'ghost'));
      head.append(actions);
    }
    panel.replaceChildren(head);
    if (m && m.controls && (res || !m.run)) panel.append(h('div', { class: 'panel-controls' }, m.controls(it, () => rerun(m.key, it))));
    panel.append(body);
    try {
      if (S.tab === 'overview') renderOverview(it, body);
      else if (S.tab === 'batch') renderBatch(body);
      else if (S.tab === 'report') renderReport(it, body);
      else if (m.noRun) m.render(it, body);
      else if (it.busy[m.key]) body.append(U.spinner('Running ' + m.title + '…'));
      else if (res) {
        if (res.error) body.append(U.card('Error', h('p', { class: 'bad', text: res.summary })), U.btn('Try again', () => rerun(m.key, it), 'primary'));
        else m.render(it, body);
      } else body.append(h('div', { class: 'empty' }, h('p', null, 'This analysis has not been run yet.'), m.controls ? m.controls(it, () => rerun(m.key, it)) : null, U.btn('Run ' + m.title, () => FX.runModule(m, it), 'primary')));
    } catch (e) { console.error(e); body.replaceChildren(U.card('Display error', [h('p', { class: 'bad', text: e.message }), h('pre', { class: 'code', text: String(e.stack || '') })])); }
  }

  /* ---------- overview ---------- */
  function renderOverview(it, root) {
    const sus = FX.suspicion(it), mods = FX.modules.filter((m) => m.run && (!it.noPixels || !FX.needsPixels(m)));
    const pending = mods.filter((m) => !it.res[m.key]).length;
    const rows = mods.map((m) => {
      const r = it.res[m.key];
      return [h('button', { type: 'button', class: 'link', onclick: () => switchTab(m.key) }, m.title), r ? U.badge(r.sev) : it.busy[m.key] ? 'running…' : '–', r ? r.summary : 'not run', m.hard ? 'direct evidence' : 'statistical'];
    });
    const all = [];
    mods.forEach((m) => { const r = it.res[m.key]; if (r) r.findings.forEach((f) => { if (f.sev > 0) all.push({ ...f, mod: m }); }); });
    all.sort((a, b) => b.sev - a.sev);
    const info = it.info;
    root.append(h('div', { class: 'grid' },
      U.card('Assessment', [h('div', { class: 'big-gauge' }, h('div', { class: 'bg-num', text: sus.tests ? sus.index : '–' }),
        h('div', null, h('div', { class: 'bg-label', text: sus.label + (pending ? ' (partial)' : '') }), h('div', { class: 'muted', text: pending ? `${pending} test(s) pending` : `${sus.tests} tests completed` }))),
        U.ruler(sus.tests ? sus.index : 0),
        sus.parts.length ? h('p', { class: 'muted' }, 'Driven by: ' + sus.parts.sort((a, b) => b.contribution - a.contribution).slice(0, 3).map((p) => p.title).join(', ')) : (sus.tests ? h('p', { class: 'ok-line' }, '✔ No test raised a concern.') : null),
        h('p', { class: 'note' }, 'The index combines tests by reliability (hard evidence such as hidden data or AI metadata weighs far more than statistical heuristics). It is a triage aid, not a probability of forgery.')]),
      U.card('Image', [it.noPixels ? h('div', { class: 'nopix-box' }, h('strong', { text: 'Pixels not available' }), h('p', { text: it.decodeError + ' Only file structure, metadata and hashes were analysed.' }))
        : h('button', { type: 'button', class: 'preview-btn specimen', onclick: () => U.lightbox(it.canvas, it.file.name), 'aria-label': 'Enlarge image' }, h('img', { src: it.previewUrl, alt: 'Selected image', class: 'preview' })),
        it.dec && it.dec.note ? h('p', { class: 'note', text: 'ℹ ' + it.dec.note }) : null,
        U.kv([['Format', info.format + (info.raw ? ` (${info.raw})` : '')], ['Decoded with', it.dec && it.dec.codec], ['Dimensions', it.noPixels ? null : `${it.w} × ${it.h}`], ['Camera', info.exif && [info.exif.flat.Make, info.exif.flat.Model].filter(Boolean).join(' ')], ['Software', info.exif && info.exif.flat.Software], ['Captured', info.exif && info.exif.flat.DateTimeOriginal], ['SHA-256', it.hashes.sha256.slice(0, 20) + '…', { copy: false }]])]),
      U.card('Top findings', all.length ? U.findings(all.slice(0, 8).map((f) => ({ sev: f.sev, text: `[${f.mod.title.split(/ [&(]/)[0]}] ${f.text}` }))) : h('p', { class: 'ok-line' }, pending ? 'Analyses still running…' : '✔ No findings above "clean".'), { class: 'wide' }),
      U.card('All tests', U.table(['Test', 'Result', 'Summary', 'Evidence type'], rows), { class: 'wide' })));
    if (pending) root.append(h('p', { class: 'note' }, U.btn('Run remaining analyses', () => runAll(it, false), 'primary')));
  }

  /* ---------- batch ---------- */
  function renderBatch(root) {
    const items = S.items.filter((x) => x.status === 'ready');
    const run = U.btn('Analyse all images', async () => {
      const cur = S.cur;
      for (let i = 0; i < items.length; i++) {
        progress(i / items.length, `Batch ${i + 1}/${items.length}: ${items[i].file.name}`);
        const it = items[i];
        if (it.released) { try { await decode(it); it.released = false; it.res = {}; } catch (e) { continue; } }
        if (it.noPixels) it.autoStarted = false;
        await runAll(it, false);
        if (it !== S.cur) releaseHeavy(it);
        renderQueue();
      }
      progress(null);
      if (cur && cur.released) await selectItem(cur);
      renderPanel(); U.toast('Batch analysis finished', 'ok');
    }, 'primary');
    const rows = S.items.map((it) => {
      if (it.noPixels) return [h('button', { type: 'button', class: 'link', onclick: () => selectItem(it).then(() => switchTab('overview')) }, it.file.name), it.info.format, FX.fmtBytes(it.file.size), '–', '–', it.info.exif ? [it.info.exif.flat.Make, it.info.exif.flat.Model].filter(Boolean).join(' ') || 'EXIF' : 'none', 'metadata only', it.decodeError];
      const sus = it.status !== 'ready' ? null : it.released && it.snap ? it.snap.sus : FX.suspicion(it);
      const top = it.released && it.snap ? it.snap.top : topFinding(it);
      return [h('button', { type: 'button', class: 'link', onclick: () => selectItem(it).then(() => switchTab('overview')) }, it.file.name), it.info ? it.info.format : '–', FX.fmtBytes(it.file.size), it.w ? `${it.w}×${it.h}` : '–',
        it.info && it.info.qualityInfo && it.info.qualityInfo.luma ? 'Q≈' + it.info.qualityInfo.luma.quality : '–', it.info && it.info.exif ? [it.info.exif.flat.Make, it.info.exif.flat.Model].filter(Boolean).join(' ') || 'EXIF' : 'none',
        sus && sus.tests ? h('b', { style: { color: idxColor(sus.index) }, text: sus.index + ' ' + sus.label }) : it.status === 'error' ? 'error' : 'pending', top ? top.text.slice(0, 90) + (top.text.length > 90 ? '…' : '') : it.status === 'error' ? it.error : '–'];
    });
    const ready = items.filter((x) => x.quick);
    let matrix = null;
    if (ready.length > 1 && ready.length <= 24) {
      matrix = U.table([''].concat(ready.map((x, i) => '#' + (i + 1))), ready.map((a, i) => ['#' + (i + 1) + ' ' + a.file.name.slice(0, 22)].concat(ready.map((b) => { const d = FX.hamming(a.quick.pHash, b.quick.pHash); return a === b ? '–' : h('span', { class: d <= 5 ? 'bad' : d <= 12 ? 'warn' : '', text: d }); }))));
    }
    root.append(h('div', { class: 'grid' },
      U.card('Images', [h('div', { class: 'toolbar' }, run, U.btn('⭳ CSV', () => exportCSV(), 'ghost')), U.table(['File', 'Format', 'Size', 'Dimensions', 'Quality', 'Camera', 'Suspicion', 'Top finding'], rows)], { class: 'wide' }),
      matrix ? U.card('Near-duplicate matrix (pHash Hamming distance)', [matrix, h('p', { class: 'note' }, 'Red ≤ 5 bits: same picture. Orange ≤ 12: derived from the same source.')], { class: 'wide' }) : null));
  }

  /* ---------- report / export ---------- */
  function sanitize(v, depth) {
    depth = depth || 0;
    if (v === null || v === undefined) return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (typeof v === 'string' || typeof v === 'boolean') return v;
    if (ArrayBuffer.isView(v)) return v.length <= 64 ? Array.from(v) : `[${v.constructor.name} × ${v.length}]`;
    if (v instanceof Node || typeof v === 'function') return null;
    if (depth > 6) return '[…]';
    if (Array.isArray(v)) return v.length > 200 ? `[array × ${v.length}]` : v.map((x) => sanitize(x, depth + 1));
    if (typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = sanitize(v[k], depth + 1); return o; }
    return String(v);
  }
  function buildData(it) {
    const sus = FX.suspicion(it), info = it.info;
    return {
      tool: 'Advanced Image Forensics Tool', version: VERSION, generated: new Date().toISOString(),
      case: it.meta,
      file: { name: it.file.name, size: it.file.size, mime: it.file.type, detectedFormat: info.format, raw: info.raw || null, decodedWith: it.dec ? it.dec.codec : null, decodeNote: it.dec ? it.dec.note : it.decodeError || null, width: it.w, height: it.h, lastModified: new Date(it.file.lastModified).toISOString(), md5: it.hashes.md5, sha256: it.hashes.sha256 },
      suspicion: { index: sus.index, label: sus.label, testsCompleted: sus.tests, note: 'Triage aid, not a probability of forgery.' },
      metadata: { exif: info.exif ? sanitize(info.exif.flat) : null, gps: info.exif ? sanitize(info.exif.gps) : null, xmp: sanitize(info.xmpSummary), warnings: info.warnings, trailing: info.trailing ? { offset: info.trailing.offset, length: info.trailing.length, kind: info.trailing.kind } : null, indicators: info.indicators.map((i) => ({ kind: i.kind, label: i.label })) },
      jpeg: info.qualityInfo ? sanitize({ lumaQuality: info.qualityInfo.luma && info.qualityInfo.luma.quality, exactIJG: info.qualityInfo.luma && info.qualityInfo.luma.exact, chromaQuality: info.qualityInfo.chroma && info.qualityInfo.chroma.quality, tableMD5: info.qualityInfo.hash, subsampling: info.jpeg.sof && info.jpeg.sof.subsampling, progressive: info.jpeg.progressive }) : null,
      tests: Object.fromEntries(FX.modules.filter((m) => it.res[m.key]).map((m) => [m.key, { title: m.title, severity: it.res[m.key].sev, severityLabel: U.sevName[it.res[m.key].sev], summary: it.res[m.key].summary, findings: it.res[m.key].findings, data: sanitize(it.res[m.key].data) }])),
    };
  }
  function exportJSON(it) { U.download(new Blob([JSON.stringify(buildData(it), null, 2)], { type: 'application/json' }), safeName(it) + '_forensics.json'); }
  const safeName = (it) => it.file.name.replace(/\.[^.]+$/, '').replace(/[^\w.-]+/g, '_');
  function csvCell(v) { const s = String(v === undefined || v === null ? '' : v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  function exportCSV() {
    const rows = [['file', 'format', 'bytes', 'width', 'height', 'md5', 'sha256', 'jpeg_quality', 'camera', 'suspicion_index', 'label', 'top_finding']];
    for (const it of S.items) {
      if (it.status !== 'ready') { rows.push([it.file.name, '', it.file.size, '', '', '', '', '', '', '', 'error', it.error]); continue; }
      const sus = it.released && it.snap ? it.snap.sus : FX.suspicion(it), top = it.released && it.snap ? it.snap.top : topFinding(it);
      rows.push([it.file.name, it.info.format, it.file.size, it.w, it.h, it.hashes.md5, it.hashes.sha256, it.info.qualityInfo && it.info.qualityInfo.luma ? it.info.qualityInfo.luma.quality : '', it.info.exif ? [it.info.exif.flat.Make, it.info.exif.flat.Model].filter(Boolean).join(' ') : '', sus.tests ? sus.index : '', sus.label, top ? top.text : '']);
    }
    U.download(new Blob(['﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }), 'forensics_batch.csv');
  }
  /** Render every module into a detached element and harvest its figures as data URLs. */
  function harvestFigures(it, m) {
    const tmp = h('div');
    try { m.render(it, tmp); } catch (e) { return []; }
    const out = [];
    tmp.querySelectorAll('figure.fig').forEach((fig) => {
      try {
        const cap = (fig.querySelector('figcaption span') || {}).textContent || '';
        const stack = fig.querySelector('.stack'); let c;
        if (stack) {
          const [b, t] = stack.querySelectorAll('canvas'); c = document.createElement('canvas'); c.width = b.width; c.height = b.height;
          const x = c.getContext('2d'); x.drawImage(b, 0, 0);
          x.save(); const op = parseFloat(t.style.opacity); x.globalAlpha = isNaN(op) ? 1 : op;
          const clip = /inset\(0(?:px)? 0(?:px)? 0(?:px)? ([\d.]+)%\)/.exec(t.style.clipPath || ''); if (clip) { x.beginPath(); x.rect(c.width * (+clip[1] / 100), 0, c.width, c.height); x.clip(); x.globalAlpha = 1; }
          x.drawImage(t, 0, 0); x.restore();
        } else c = fig.querySelector('canvas');
        if (c && c.width) {
          const sc = Math.min(1, 900 / c.width), o = document.createElement('canvas'); o.width = Math.round(c.width * sc); o.height = Math.round(c.height * sc);
          o.getContext('2d').drawImage(c, 0, 0, o.width, o.height);
          out.push({ caption: cap, url: o.toDataURL('image/jpeg', 0.82) });
        }
      } catch (_) { /* skip figure */ }
    });
    tmp.querySelectorAll('canvas.chart').forEach((c) => { try { out.push({ caption: 'Chart', url: c.toDataURL('image/png') }); } catch (_) { /* skip */ } });
    return out;
  }
  function buildHTMLReport(it) {
    const d = buildData(it), esc = FX.esc, sus = d.suspicion;
    const sevCol = ['#16a34a', '#ca8a04', '#ea580c', '#dc2626'];
    const mods = FX.modules.filter((m) => it.res[m.key] && m.run);
    const sections = mods.map((m) => {
      const r = it.res[m.key], figs = harvestFigures(it, m);
      return `<section><h2>${esc(m.title)} <span class="b" style="background:${sevCol[r.sev]}">${esc(U.sevName[r.sev])}</span></h2>
        <ul>${r.findings.length ? r.findings.sort((a, b) => b.sev - a.sev).map((f) => `<li><span class="b" style="background:${sevCol[f.sev]}">${esc(U.sevName[f.sev])}</span> ${esc(f.text)}</li>`).join('') : '<li class="ok">No anomalies detected.</li>'}</ul>
        ${figs.map((f) => `<figure><img src="${f.url}" alt="${esc(f.caption)}"><figcaption>${esc(f.caption)}</figcaption></figure>`).join('')}</section>`;
    }).join('');
    const thumb = it.noPixels ? null : FX.getScaled(it, 520).canvas.toDataURL('image/jpeg', 0.85);
    const exifRows = it.info.exif ? Object.entries(it.info.exif.flat).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(String(v).slice(0, 300))}</td></tr>`).join('') : '';
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Forensics report – ${esc(it.file.name)}</title>
<style>body{font:14px/1.5 system-ui,Segoe UI,Roboto,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#111}h1{margin:0}h2{border-bottom:2px solid #e5e7eb;padding-bottom:4px;margin-top:28px;font-size:18px}
.b{display:inline-block;color:#fff;border-radius:99px;padding:1px 9px;font-size:11px;font-weight:600;vertical-align:middle}table{border-collapse:collapse;width:100%;font-size:12.5px}th,td{border:1px solid #e5e7eb;padding:4px 8px;text-align:left;vertical-align:top;word-break:break-word}th{background:#f3f4f6;width:30%}
figure{margin:12px 0;break-inside:avoid}figure img{max-width:100%;border:1px solid #e5e7eb;border-radius:6px}figcaption{font-size:12px;color:#555}li{margin:4px 0}.ok{color:#16a34a;list-style:none}.top{display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start}.score{font-size:48px;font-weight:700;color:${sus.index < 20 ? '#16a34a' : sus.index < 45 ? '#ca8a04' : '#dc2626'}}
.mono{font-family:ui-monospace,monospace;font-size:12px}.foot{margin-top:32px;font-size:12px;color:#666;border-top:1px solid #e5e7eb;padding-top:8px}@media print{section{break-inside:avoid-page}}</style></head><body>
<h1>Image Forensics Report</h1><p>Generated ${esc(new Date(d.generated).toLocaleString())} · Advanced Image Forensics Tool v${VERSION}</p>
<div class="top">${thumb ? `<img src="${thumb}" alt="Analysed image" style="max-width:300px;border-radius:8px;border:1px solid #e5e7eb">` : '<p><b>Pixels could not be decoded – metadata-only report.</b></p>'}<div><div class="score">${sus.index}<span style="font-size:16px;color:#555"> / 100 · ${esc(sus.label)}</span></div><p>Suspicion index – a weighted triage score, <b>not</b> a probability of forgery.</p>
<table><tr><th>File</th><td>${esc(d.file.name)}</td></tr><tr><th>Format</th><td>${esc(d.file.detectedFormat)} · ${it.noPixels ? 'not decodable' : d.file.width + '×' + d.file.height} · ${esc(FX.fmtBytes(d.file.size))}</td></tr>${d.file.decodedWith ? `<tr><th>Decoded with</th><td>${esc(d.file.decodedWith)}</td></tr>` : ''}<tr><th>MD5</th><td class="mono">${d.file.md5}</td></tr><tr><th>SHA-256</th><td class="mono">${d.file.sha256}</td></tr>
${d.case.caseId ? `<tr><th>Case ID</th><td>${esc(d.case.caseId)}</td></tr>` : ''}${d.case.examiner ? `<tr><th>Examiner</th><td>${esc(d.case.examiner)}</td></tr>` : ''}</table></div></div>
${d.case.notes ? `<h2>Examiner notes</h2><p style="white-space:pre-wrap">${esc(d.case.notes)}</p>` : ''}${sections}
${exifRows ? `<h2>EXIF metadata</h2><table>${exifRows}</table>` : ''}
<p class="foot">All analysis ran locally in the browser; the image was not uploaded. Automated indicators require expert interpretation and can produce false positives and false negatives. This report is not a legal determination of authenticity.</p></body></html>`;
  }
  function exportHTML(it) { U.download(new Blob([buildHTMLReport(it)], { type: 'text/html' }), safeName(it) + '_forensics_report.html'); }
  function exportPDF(it) {
    const html = buildHTMLReport(it);
    const frame = h('iframe', { style: { position: 'fixed', right: 0, bottom: 0, width: 0, height: 0, border: 0 }, 'aria-hidden': 'true' });
    document.body.appendChild(frame);
    frame.srcdoc = html;
    frame.onload = () => { setTimeout(() => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { U.toast('Print failed – use "Export HTML" and print that file', 'err'); } setTimeout(() => frame.remove(), 60000); }, 400); };
    U.toast('In the print dialog choose "Save as PDF"', 'ok');
  }
  function renderReport(it, root) {
    const m = it.meta;
    const inp = (label, key, type) => { const el = type === 'area' ? h('textarea', { rows: 5, 'aria-label': label }) : h('input', { type: 'text', 'aria-label': label }); el.value = m[key]; el.addEventListener('input', () => (m[key] = el.value)); return h('label', { class: 'field' }, h('span', { text: label }), el); };
    const sus = FX.suspicion(it);
    root.append(h('div', { class: 'grid' },
      U.card('Case details', [inp('Case / reference ID', 'caseId'), inp('Examiner', 'examiner'), inp('Notes (included in report)', 'notes', 'area')]),
      U.card('Export', [h('p', { class: 'muted' }, `${sus.tests} completed tests will be included. Run any pending analysis first for a complete report.`),
        h('div', { class: 'export-grid' },
          U.btn('JSON data', () => exportJSON(it), 'primary'), U.btn('HTML report (self-contained)', () => { try { exportHTML(it); } catch (e) { U.toast('Report failed: ' + e.message, 'err'); } }, 'primary'),
          U.btn('PDF (print dialog)', () => { try { exportPDF(it); } catch (e) { U.toast('Report failed: ' + e.message, 'err'); } }, 'primary'), U.btn('Copy summary', () => U.copy(textSummary(it)), 'ghost'),
          S.items.length > 1 ? U.btn('⭳ Batch CSV', exportCSV, 'ghost') : null),
        h('p', { class: 'note' }, 'Reports embed the generated visualisations. They never contain the original image file, only a 520 px preview.')]),
      U.card('Summary preview', h('pre', { class: 'code', text: textSummary(it) }), { class: 'wide' })));
  }
  function textSummary(it) {
    const d = buildData(it), lines = [`Image Forensics summary – ${d.file.name}`, `SHA-256: ${d.file.sha256}`, `${d.file.detectedFormat} ${d.file.width}x${d.file.height}, ${FX.fmtBytes(d.file.size)}`, `Suspicion index: ${d.suspicion.index}/100 (${d.suspicion.label})`, ''];
    for (const [k, t] of Object.entries(d.tests)) { lines.push(`[${t.severityLabel.toUpperCase()}] ${t.title}: ${t.summary}`); }
    return lines.join('\n');
  }

  /* ---------- dialogs, shortcuts, wiring ---------- */
  function settingsDialog() {
    const dlg = $('settings'), body = dlg.querySelector('.dlg-body');
    body.replaceChildren(
      U.select('Theme', [['auto', 'Follow system'], ['dark', 'Dark'], ['light', 'Light']], S.settings.theme, (v) => { S.settings.theme = v; applyTheme(); saveSettings(); renderPanel(); }).el,
      U.select('Native-pixel analysis region (largest side)', [[1536, '1536 px – fastest'], [2560, '2560 px (default)'], [4096, '4096 px – slow, high memory']], S.settings.cropMax, (v) => { S.settings.cropMax = +v; saveSettings(); }).el,
      U.select('Spatial analysis resolution (copy-move, splicing)', [[640, '640 px'], [1024, '1024 px (default)'], [1536, '1536 px – slow']], S.settings.scaledMax, (v) => { S.settings.scaledMax = +v; saveSettings(); }).el,
      h('label', { class: 'chk' }, (() => { const c = h('input', { type: 'checkbox', checked: !!S.settings.autoRun }); c.addEventListener('change', () => { S.settings.autoRun = c.checked; saveSettings(); }); return c; })(), 'Run all analyses automatically when an image opens'),
      h('p', { class: 'note' }, 'Changes to analysis resolution apply to the next run (use ↻ Re-run or ▶ Run all). Settings are stored only in this browser.'));
    dlg.showModal();
  }
  function wire() {
    loadSettings(); applyTheme();
    const fileInput = $('fileInput');
    const pick = () => fileInput.click();
    document.querySelectorAll('[data-action="open"]').forEach((b) => b.addEventListener('click', pick));
    fileInput.addEventListener('change', () => { if (fileInput.files.length) addFiles(fileInput.files); fileInput.value = ''; });
    $('btnSettings').addEventListener('click', settingsDialog);
    $('btnHelp').addEventListener('click', () => $('help').showModal());
    $('btnTheme').addEventListener('click', () => { const dark = document.documentElement.getAttribute('data-theme') ? document.documentElement.getAttribute('data-theme') === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches; S.settings.theme = dark ? 'light' : 'dark'; applyTheme(); saveSettings(); renderPanel(); });
    document.querySelectorAll('dialog [data-close]').forEach((b) => b.addEventListener('click', () => b.closest('dialog').close()));
    document.querySelectorAll('dialog').forEach((d) => d.addEventListener('click', (e) => { if (e.target === d) d.close(); }));
    // drag & drop (whole window)
    let depth = 0;
    const ov = $('dropOverlay');
    window.addEventListener('dragenter', (e) => { if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) { depth++; ov.classList.add('on'); } });
    window.addEventListener('dragleave', () => { depth = Math.max(0, depth - 1); if (!depth) ov.classList.remove('on'); });
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', (e) => { e.preventDefault(); depth = 0; ov.classList.remove('on'); if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files); });
    window.addEventListener('paste', (e) => { const files = [...(e.clipboardData ? e.clipboardData.files : [])]; if (files.length) { e.preventDefault(); addFiles(files); } });
    $('drop').addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    // tab keyboard navigation
    $('tabs').addEventListener('keydown', (e) => {
      const tabs = [...document.querySelectorAll('#tabs .tab')], i = tabs.findIndex((t) => t === document.activeElement);
      if (i < 0) return;
      let n = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') n = (i + 1) % tabs.length; else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') n = (i - 1 + tabs.length) % tabs.length; else if (e.key === 'Home') n = 0; else if (e.key === 'End') n = tabs.length - 1;
      if (n >= 0) { e.preventDefault(); switchTab(tabs[n].dataset.key); const t = document.querySelector('#tabs .tab.active'); if (t) t.focus(); }
    });
    document.addEventListener('keydown', (e) => {
      if (e.target.matches('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === '?') { $('help').showModal(); }
      else if (e.key === 'o') { pick(); }
      else if (/^[1-9]$/.test(e.key) && S.cur) { const tabs = [...document.querySelectorAll('#tabs .tab')]; if (tabs[+e.key - 1]) switchTab(tabs[+e.key - 1].dataset.key); }
    });
    window.addEventListener('hashchange', () => { const k = location.hash.slice(1); if (S.cur && tabMeta(k)) switchTab(k); });
    window.addEventListener('error', (e) => U.toast('Unexpected error: ' + e.message, 'err'));
    window.addEventListener('unhandledrejection', (e) => U.toast('Unexpected error: ' + (e.reason && e.reason.message ? e.reason.message : e.reason), 'err'));
    matchMedia('(prefers-color-scheme: dark)').addEventListener && matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (S.settings.theme === 'auto') renderPanel(); });
    renderTabs();
    FX.buildHTMLReport = buildHTMLReport; FX.buildData = buildData; FX.textSummary = textSummary; FX.exportCSV = exportCSV;
    FX.addFiles = addFiles; FX.selectItem = selectItem; FX.switchTab = switchTab;
  }
  document.addEventListener('DOMContentLoaded', wire);
  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => { /* offline mode unavailable */ }));
})(typeof window !== 'undefined' ? window : globalThis);
