/* Image Forensics Tool – analysis modules, part 2: noise/PRNU, splice, copy-move, frequency/AI, similarity, geolocation, viewer */
(function (g) {
  'use strict';
  const FX = g.FX, U = FX.ui, h = FX.h, S = FX.S, finish = FX.finish;
  const def = (m) => { FX.modules.push(m); return m; };
  const note = (n) => (n.cropped ? h('p', { class: 'note' }, `ℹ Analysed the central ${n.img.width}×${n.img.height} px region at native resolution (image is ${n.fullW}×${n.fullH}).`) : null);

  /** Decode any supported file (same chain as the main loader) into a canvas. */
  async function bitmapFromFile(file) {
    const buf = await file.arrayBuffer();
    return (await FX.decodeImage(buf, await FX.parseFile(buf, file), file)).canvas;
  }
  FX.bitmapFromFile = bitmapFromFile;

  /* ================= NOISE + PRNU ================= */
  def({
    key: 'noise', title: 'Noise & Sensor Fingerprint (PRNU)', icon: '📡', weight: 0.5, auto: true,
    desc: 'Immerkaer noise estimation, local noise-consistency map, and camera fingerprint correlation against reference photos.',
    async run(it) {
      const n = FX.getNative(it);
      const r = FX.noiseAnalysis(n.img);
      it.d.noise = { r, native: n };
      const f = [];
      if (r.sigma < 0.3 || r.usableTiles < 12) f.push({ sev: 0, text: `Too little measurable noise (σ ≈ ${r.sigma.toFixed(2)}) or too few flat areas to compare regions reliably – typical for screenshots, graphics and heavily compressed or smoothed images.` });
      else if (r.cluster >= 6) f.push({ sev: 2, text: `A connected area of ${r.cluster} tiles has a noise level clearly different from comparable areas of the same brightness – typical of pasted, retouched, blurred or denoised regions.` });
      else if (r.cluster >= 4) f.push({ sev: 1, text: `${r.cluster} neighbouring tiles deviate in noise level from comparable areas of the image.` });
      if (r.sigma < 0.5 && r.usableTiles >= 12) f.push({ sev: 0, text: `Global noise is very low (σ ≈ ${r.sigma.toFixed(2)}): heavily denoised/compressed, downscaled, rendered or AI-generated imagery all look like this.` });
      const ch = r.chSigma;
      if (Math.max(...ch) / Math.max(1e-6, Math.min(...ch)) > 2.5) f.push({ sev: 0, text: 'Noise level differs strongly between colour channels (typical for sensor noise in the blue channel or after colour processing).' });
      return finish(f, 'Noise is consistent across the image.', { sigma: r.sigma, channelSigma: r.chSigma, medianTileSigma: r.medianSigma, outlierTiles: r.outliers.length, largestCluster: r.cluster });
    },
    render(it, root) {
      const { r, native } = it.d.noise;
      const w = native.img.width, hh = native.img.height;
      const base = FX.imgToCanvas(native.img), top = document.createElement('canvas'); top.width = w; top.height = hh;
      const x = top.getContext('2d');
      const lo = Math.log(0.2), hiL = Math.log(Math.max(r.medianSigma * 3, 2));
      for (let ty = 0; ty < r.gh; ty++) for (let tx = 0; tx < r.gw; tx++) {
        const i = ty * r.gw + tx, c = FX.heat((Math.log(r.tileSigma[i] + 0.2) - lo) / (hiL - lo));
        x.fillStyle = r.tileValid[i] ? `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})` : 'rgba(120,120,120,0.6)'; x.fillRect(tx * r.T, ty * r.T, r.T, r.T);
      }
      x.strokeStyle = '#00e5ff'; x.lineWidth = Math.max(2, w / 400);
      r.outliers.forEach((o) => x.strokeRect(o.tx * r.T + 1, o.ty * r.T + 1, r.T - 2, r.T - 2));
      x.strokeStyle = '#ffe600'; r.clusterTiles.forEach(([tx, ty]) => x.strokeRect(tx * r.T + 3, ty * r.T + 3, r.T - 6, r.T - 6));
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(it.res.noise.findings, 'Noise is consistent across the image.')),
        U.card('Local noise map', [note(native), U.overlay(base, top, 'Noise level per tile (bright = noisier) · cyan = outlier tile · yellow = largest connected group', { mode: 'opacity', value: 75 })], { class: 'wide' }),
        U.card('Noise statistics', U.kv([['Global σ (luma)', r.sigma.toFixed(3)], ['σ red / green / blue', r.chSigma.map((v) => v.toFixed(2)).join(' / ')], ['Median tile σ', r.medianSigma.toFixed(3)], ['Tile size', r.T + ' px'], ['Outlier tiles', `${r.outliers.length} / ${r.usableTiles} usable`], ['Largest connected group', r.cluster + ' tiles']])),
        prnuCard(it)));
    },
  });

  function prnuCard(it) {
    const host = h('div');
    const draw = () => {
      const refsOk = S.prnuRefs.filter((r) => r.fw === it.w && r.fh === it.h);
      const input = h('input', { type: 'file', accept: 'image/*', multiple: true, 'aria-label': 'Reference photos from the suspected camera' });
      input.addEventListener('change', async () => {
        host.replaceChildren(U.spinner('Extracting noise residuals…'));
        for (const f of input.files) {
          try {
            const c = await bitmapFromFile(f), cap = 1536;
            const cw = Math.min(c.width, cap), ch = Math.min(c.height, cap), ox = ((c.width - cw) >> 1) & ~7, oy = ((c.height - ch) >> 1) & ~7;
            const id = c.getContext('2d').getImageData(ox, oy, cw, ch);
            const res = FX.noiseResidual(id);
            S.prnuRefs.push({ name: f.name, fw: c.width, fh: c.height, W: res.W, I: res.I, w: cw, h: ch });
            await FX.tick();
          } catch (e) { U.toast('Could not read ' + f.name, 'err'); }
        }
        draw();
      });
      const out = h('div');
      const correlate = async () => {
        out.replaceChildren(U.spinner('Correlating…'));
        await FX.tick();
        const n = FX.getNative(it, 1536), usable = S.prnuRefs.filter((r) => r.fw === it.w && r.fh === it.h);
        const K = FX.prnuFingerprint(usable, usable[0].w, usable[0].h);
        const res = FX.noiseResidual(n.img);
        const c = FX.prnuCorrelate(res, K, res.w, res.h);
        it.d.prnu = c;
        it.res.noise.data.prnu = { ncc: c.ncc, z: c.z, references: usable.length };
        const match = c.z > 6, weak = c.z > 3;
        out.replaceChildren(U.kv([['Reference images used', usable.length], ['Normalised correlation', c.ncc.toFixed(5)], ['Significance (z)', c.z.toFixed(1)], ['Verdict', match ? 'Fingerprint MATCH – likely the same sensor' : weak ? 'Weak / inconclusive' : 'No match – different sensor, or image was resized/cropped/re-processed']]), U.meter(FX.clamp(c.z / 12, 0, 1), match ? 'match' : 'no match'),
          usable.length < 5 ? h('p', { class: 'note' }, 'With fewer than ~10 reference photos (ideally bright flat scenes) the fingerprint is noisy; weak results are expected.') : null);
        if (FX.onResultChanged) FX.onResultChanged(it);
      };
      const list = S.prnuRefs.length ? h('div', null, h('p', null, `${S.prnuRefs.length} reference image(s) loaded · ${refsOk.length} match this image's size (${it.w}×${it.h})`),
        h('ul', { class: 'refs' }, S.prnuRefs.map((r) => h('li', { class: r.fw === it.w && r.fh === it.h ? '' : 'bad' }, `${r.name} (${r.fw}×${r.fh})${r.fw === it.w && r.fh === it.h ? '' : ' – size differs, ignored'}`))),
        h('div', { class: 'toolbar' }, U.btn('Correlate this image', correlate, 'primary', refsOk.length ? {} : { disabled: true }), U.btn('Clear references', () => { S.prnuRefs.length = 0; draw(); }, 'ghost'))) : null;
      host.replaceChildren(h('p', { class: 'muted' }, 'Add photos taken with the suspected camera (same resolution, un-resized). A multiplicative sensor fingerprint is estimated from their noise residuals and correlated with this image. Everything stays in your browser.'),
        h('div', { class: 'toolbar' }, input), list, out);
      if (it.d.prnu && list) out.append(h('p', { class: 'muted' }, `Last result: z = ${it.d.prnu.z.toFixed(1)}`));
    };
    draw();
    return U.card('PRNU camera fingerprint', host, { class: 'wide' });
  }

  /* ================= SPLICE ================= */
  const ev = (z) => FX.clamp((Math.abs(z) - 2.5) / 3.5, 0, 1);
  def({
    key: 'splice', title: 'Splicing & Local Inconsistency', icon: '✂️', weight: 0.5, auto: true,
    desc: 'Fuses noise, ELA, JPEG-grid, focus/edge and illumination cues into one inconsistency map; individual cues shown below.',
    async run(it) {
      await FX.ensure(it, 'noise'); await FX.ensure(it, 'compression'); await FX.ensure(it, 'ela');
      const sc = FX.getScaled(it, 640);
      const il = FX.illuminationAnalysis(sc.img), ed = FX.edgeAnalysis(FX.getScaled(it, 800).img);
      const GX = 16, GY = FX.clamp(Math.round((GX * it.h) / it.w), 4, 24);
      const cells = [], nz = it.d.noise, cp = it.d.compression, el = it.d.ela;
      const nat = (u, v, n) => { const x = u * it.w - n.ox, y = v * it.h - n.oy; return x >= 0 && y >= 0 && x < n.img.width && y < n.img.height ? [x, y] : null; };
      for (let gy = 0; gy < GY; gy++) for (let gx = 0; gx < GX; gx++) {
        const u = (gx + 0.5) / GX, v = (gy + 0.5) / GY, cues = {};
        let p = nat(u, v, nz.native);
        if (p) { const tx = Math.min(nz.r.gw - 1, Math.floor(p[0] / nz.r.T)), ty = Math.min(nz.r.gh - 1, Math.floor(p[1] / nz.r.T)), i = ty * nz.r.gw + tx; if (nz.r.tileValid[i] && nz.r.sigma >= 0.3) cues.noise = ev(nz.r.tileZ[i]); }
        p = el.capped ? null : nat(u, v, el.native);
        if (p) { const tx = Math.min(el.r.gw - 1, Math.floor(p[0] / el.r.tile)), ty = Math.min(el.r.gh - 1, Math.floor(p[1] / el.r.tile)); cues.ela = ev(Math.max(0, el.r.tileZ[ty * el.r.gw + tx])); }
        if (cp.bm) { p = nat(u, v, cp.native); if (p) { const tx = Math.min(cp.bm.gw - 1, Math.floor(p[0] / cp.bm.T)), ty = Math.min(cp.bm.gh - 1, Math.floor(p[1] / cp.bm.T)), t = cp.bm.tiles[ty * cp.bm.gw + tx]; if (t && t.ok) cues.grid = t.mismatch ? 1 : 0; } }
        { const t = ed.tiles[Math.min(ed.gh - 1, Math.floor(v * ed.gh)) * ed.gw + Math.min(ed.gw - 1, Math.floor(u * ed.gw))]; if (t && t.density > 0.005) cues.focus = ev(t.focusZ); }
        { const t = il.tiles[Math.min(il.gh - 1, Math.floor(v * il.gh)) * il.gw + Math.min(il.gw - 1, Math.floor(u * il.gw))]; if (t) cues.light = t.outlier ? 1 : t.castOutlier ? 0.7 : 0; }
        let prod = 1, count = 0;
        for (const k in cues) { prod *= 1 - cues[k] * 0.85; if (cues[k] > 0.5) count++; }
        // focus and lighting differ legitimately between objects: agreement only counts with a compression/noise cue
        const strong = ['noise', 'ela', 'grid'].some((k) => cues[k] > 0.5);
        if (!strong) count = Math.min(count, 1);
        cells.push({ gx, gy, score: 1 - prod, cues, count });
      }
      const flagged = cells.filter((c) => c.count >= 2);
      // largest connected cluster of flagged cells
      const set = new Set(flagged.map((c) => c.gx + ',' + c.gy)), seen = new Set(); let biggest = 0;
      for (const c of flagged) {
        const k = c.gx + ',' + c.gy; if (seen.has(k)) continue;
        let size = 0; const st = [[c.gx, c.gy]]; seen.add(k);
        while (st.length) { const [a, b] = st.pop(); size++; for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) { const kk = a + dx + ',' + (b + dy); if (set.has(kk) && !seen.has(kk)) { seen.add(kk); st.push([a + dx, b + dy]); } }
        }
        biggest = Math.max(biggest, size);
      }
      it.d.splice = { il, ed, cells, GX, GY, flagged, biggest, scaled: sc };
      const f = [];
      if (biggest >= 5) f.push({ sev: 2, text: `A connected area of ${biggest} grid cells is flagged by two or more independent cues (noise, ELA, JPEG grid, focus, lighting).` });
      else if (biggest >= 3) f.push({ sev: 1, text: `A small connected area of ${biggest} grid cells is flagged by two or more independent cues.` });
      else if (flagged.length >= 1) f.push({ sev: 0, text: `${flagged.length} isolated cell(s) are flagged by multiple cues (isolated hits are common in natural scenes).` });
      if (il.dirOutliers >= 3 && il.concentration > 0.3) f.push({ sev: 0, text: `${il.dirOutliers} regions have a dominant shading direction opposite to the rest of the scene (lighting inconsistency).` });
      if (ed.outliers >= 3) f.push({ sev: 0, text: `${ed.outliers} tiles have focus/sharpness that is inconsistent with the rest of the image.` });
      return finish(f, 'No consistent local anomalies found.', { flaggedCells: flagged.length, largestCluster: biggest, lightingConsistency: il.consistency, edgeOutlierTiles: ed.outliers });
    },
    render(it, root) {
      const d = it.d.splice, sc = d.scaled;
      const base = FX.imgToCanvas(sc.img), top = document.createElement('canvas'); top.width = sc.w; top.height = sc.h;
      const x = top.getContext('2d'), cw = sc.w / d.GX, ch = sc.h / d.GY;
      d.cells.forEach((c) => { const col = FX.heat(c.score); x.fillStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${0.15 + 0.7 * c.score})`; x.fillRect(c.gx * cw, c.gy * ch, cw, ch); if (c.count >= 2) { x.strokeStyle = '#fff'; x.lineWidth = 2; x.strokeRect(c.gx * cw + 1, c.gy * ch + 1, cw - 2, ch - 2); } });
      // illumination arrows
      const ib = FX.imgToCanvas(sc.img), ix = ib.getContext('2d'), il = d.il;
      ix.lineWidth = 2;
      il.tiles.forEach((t) => {
        const cx = (t.tx + 0.5) * il.tw, cy = (t.ty + 0.5) * il.th, len = Math.min(il.tw, il.th) * (0.25 + 0.7 * Math.min(1, t.coherence * 2));
        if (!t.usable) { ix.fillStyle = 'rgba(150,150,150,0.35)'; ix.fillRect(t.tx * il.tw, t.ty * il.th, il.tw, il.th); return; }
        ix.strokeStyle = ix.fillStyle = t.outlier ? '#ff2d55' : '#22d3ee';
        const ex = cx + Math.cos(t.angle) * len, ey = cy + Math.sin(t.angle) * len;
        ix.beginPath(); ix.moveTo(cx, cy); ix.lineTo(ex, ey); ix.stroke();
        ix.beginPath(); ix.arc(ex, ey, 3, 0, 7); ix.fill();
      });
      // edge map
      const ed = d.ed, ec = document.createElement('canvas'); ec.width = ed.w; ec.height = ed.h;
      const eid = new ImageData(ed.w, ed.h);
      for (let i = 0; i < ed.edge.length; i++) { const v = ed.edge[i] ? 255 : 18; eid.data[i * 4] = eid.data[i * 4 + 1] = eid.data[i * 4 + 2] = v; eid.data[i * 4 + 3] = 255; }
      ec.getContext('2d').putImageData(eid, 0, 0);
      const ex2 = ec.getContext('2d'); ex2.strokeStyle = '#ff2d55'; ex2.lineWidth = Math.max(2, ed.w / 300);
      ed.tiles.forEach((t) => { if (t.outlier) ex2.strokeRect(t.tx * ed.tw + 1, t.ty * ed.th + 1, ed.tw - 2, ed.th - 2); });
      const names = { noise: 'noise', ela: 'ELA', grid: 'JPEG grid', focus: 'focus', light: 'lighting' };
      const rows = d.flagged.sort((a, b) => b.score - a.score).slice(0, 12).map((c) => [`(${c.gx + 1}, ${c.gy + 1})`, (c.score * 100).toFixed(0) + '%', Object.keys(c.cues).filter((k) => c.cues[k] > 0.5).map((k) => names[k]).join(', ')]);
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(it.res.splice.findings, 'No consistent local anomalies found.')),
        U.card('Combined inconsistency map', [U.overlay(base, top, 'Heat = combined evidence · white outline = ≥2 cues agree', { mode: 'opacity', value: 70 }),
          rows.length ? U.table(['Cell (col,row)', 'Evidence', 'Agreeing cues'], rows) : null,
          h('p', { class: 'note' }, 'Each cue is a robust outlier test (median/MAD) against the rest of the same image, so the map highlights what is different, not what is "fake". Natural scenes with several materials produce isolated hits – only clusters of agreeing cues matter.')], { class: 'wide' }),
        U.card('Illumination direction', [U.figure(ib, 'Mean shading-gradient direction per tile (red = deviates)'), U.kv([['Usable tiles', il.usable], ['Direction concentration', il.concentration.toFixed(2)], ['Opposite-direction tiles', il.dirOutliers], ['Colour-cast outliers', il.castOutliers], ['Consistency', isNaN(il.consistency) ? 'n/a (few edges)' : (il.consistency * 100).toFixed(0) + '%']]),
          h('p', { class: 'note' }, 'Weak evidence: object shape, reflections and multiple lights legitimately vary the direction.')]),
        U.card('Edge & focus consistency', [U.figure(ec, 'Strong edges (red box = tile with unusual sharpness)'), U.kv([['Edge density', (ed.edgeDensity * 100).toFixed(1) + '%'], ['Edge threshold', ed.threshold.toFixed(0)], ['Sharpness outlier tiles', ed.outliers]])])));
    },
  });

  /* ================= COPY-MOVE ================= */
  /** Several kept shifts that are integer multiples of the shortest one = periodic structure (text lines, tiles). */
  function isPeriodic(shifts) {
    if (shifts.length >= 6) return true; // genuine clones produce one or a few vectors; many = repeated content
    if (shifts.length < 3) return false;
    // all vectors along one direction = stripes / linear pattern
    const ang = shifts.map((v) => Math.atan2(v.dy, v.dx));
    if (ang.every((a) => Math.abs(Math.sin(a - ang[0])) < 0.09)) return true;
    const s = shifts.slice().sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy)), b0 = s[0];
    let mult = 0;
    for (const v of s.slice(1)) { const k = Math.round(Math.hypot(v.dx, v.dy) / Math.hypot(b0.dx, b0.dy)); if (k >= 2 && Math.abs(v.dx - k * b0.dx) <= 3 && Math.abs(v.dy - k * b0.dy) <= 3) mult++; }
    return mult >= 2;
  }
  def({
    key: 'copymove', title: 'Copy-Move Forgery', icon: '📋', weight: 0.8, hard: false, auto: true,
    desc: 'DCT block matching with lexicographic sorting and shift-vector voting. Finds cloned regions (translation only).',
    async run(it) {
      const P = S.params.cm;
      // work at native resolution up to the pixel budget; beyond that, box-downscale by an INTEGER factor
      // (arbitrary-ratio resampling destroys the exact sample correspondence a clone leaves behind)
      const budget = S.settings.cmPixels || 4.2e6, f = Math.max(1, Math.ceil(Math.sqrt((it.w * it.h) / budget)));
      const ds = FX.grayBoxDown(it, f);
      await FX.tick();
      const B = P.block;
      const r = FX.copyMove(ds.plane, ds.w, ds.h, { block: B, similarity: P.sim });
      const periodic = isPeriodic(r.shifts);
      const sc = { w: ds.w, h: ds.h, scale: 1 / f, factor: f, plane: ds.plane };
      it.d.copymove = { r, scaled: sc, params: Object.assign({}, P), periodic };
      const f_ = [];
      const top = r.shifts[0];
      if (r.shifts.length && periodic) f_.push({ sev: 0, text: `Duplicated blocks appear at ${r.shifts.length} different displacements (e.g. ${r.shifts.slice(0, 3).map((s_) => s_.dx * f + ',' + s_.dy * f).join(' / ')} px) – repeated content such as text, tiles or a pattern, not a single clone.` });
      else if (r.shifts.length && ds.w * ds.h < 120000) f_.push({ sev: 1, text: `Duplicated blocks found (shift ${top.dx * f}, ${top.dy * f} px), but the image is too small (${ds.w}×${ds.h}) to tell cloning from repeated icon/graphic elements.` });
      else if (r.shifts.length && r.coverage >= 0.02 && r.shifts.length <= 4) f_.push({ sev: 3, text: `${(r.coverage * 100).toFixed(1)}% of the image is covered by duplicated regions sharing ${r.shifts.length} consistent displacement vector(s) (main shift ${top.dx * f}, ${top.dy * f} px) – strong evidence of copy-move cloning.` });
      else if (r.shifts.length && r.coverage >= 0.003) f_.push({ sev: 2, text: `A duplicated region was found (${(r.coverage * 100).toFixed(2)}% of the area) with a consistent displacement of ${top.dx * f}, ${top.dy * f} px.` });
      else if (r.shifts.length) f_.push({ sev: 1, text: `A small duplicated area was found (shift ${top.dx * f}, ${top.dy * f} px) – could be cloning or a repeating texture.` });
      return finish(f_, 'No cloned regions detected.', { blocks: r.blocks, shifts: r.shifts.slice(0, 5).map((s_) => ({ dx: s_.dx * f, dy: s_.dy * f, votes: s_.count, regionPx: Math.round(s_.region * f * f) })), coverage: r.coverage, block: B, similarity: P.sim, downscale: f, periodic });
    },
    controls(it, rerun) {
      const P = S.params.cm;
      const b = U.select('Block size', [[8, '8 px (fine)'], [12, '12 px'], [16, '16 px'], [24, '24 px'], [32, '32 px (coarse)']], P.block, (v) => { P.block = +v; rerun(); });
      const s = U.slider('Similarity', 0.85, 0.99, 0.01, P.sim, null, (v) => (v * 100).toFixed(0) + '%');
      s.input.addEventListener('change', () => { P.sim = +s.input.value; rerun(); });
      return h('div', { class: 'toolbar' }, b.el, s.el);
    },
    render(it, root) {
      const { r, scaled } = it.d.copymove;
      const base = document.createElement('canvas'); base.width = scaled.w; base.height = scaled.h;
      base.getContext('2d').drawImage(it.canvas, 0, 0, scaled.w, scaled.h);
      const top = document.createElement('canvas'); top.width = scaled.w; top.height = scaled.h;
      const x = top.getContext('2d'), id = x.createImageData(scaled.w, scaled.h);
      for (let i = 0; i < r.mask.length; i++) { if (r.mask[i]) { id.data[i * 4] = r.mask[i] === 1 ? 255 : 30; id.data[i * 4 + 1] = r.mask[i] === 1 ? 45 : 140; id.data[i * 4 + 2] = r.mask[i] === 1 ? 60 : 255; id.data[i * 4 + 3] = 150; } }
      x.putImageData(id, 0, 0);
      x.lineWidth = Math.max(1, scaled.w / 700); x.strokeStyle = 'rgba(255,230,0,0.65)';
      const step = Math.max(1, Math.floor(r.matches.length / 250));
      for (let i = 0; i < r.matches.length; i += step) { const m = r.matches[i]; x.beginPath(); x.moveTo(m.x1 + r.B / 2, m.y1 + r.B / 2); x.lineTo(m.x2 + r.B / 2, m.y2 + r.B / 2); x.stroke(); }
      const inv = 1 / scaled.scale;
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(it.res.copymove.findings, 'No cloned regions detected.')),
        U.card('Match map', [U.overlay(base, top, 'Red = source · Blue = copy · Yellow = displacement', { mode: 'opacity', value: 85 }),
          h('p', { class: 'note' }, 'Detects translation-only clones. Rotated/scaled/flipped clones, and clones blurred beyond the similarity threshold, may escape. Repeating architecture, tiles and foliage cause legitimate matches.')], { class: 'wide' }),
        U.card('Details', [U.kv([['Blocks compared', r.blocks.toLocaleString()], ['Candidate pairs', r.pairs.toLocaleString()], ['Coverage', (r.coverage * 100).toFixed(2) + '%'], ['Block / stride', `${r.B} px / ${r.stride} px`], ['Working size', `${scaled.w}×${scaled.h}` + (scaled.factor > 1 ? ` (1/${scaled.factor} box-downscaled)` : ' (native)')], ['Min. votes per vector', r.minCount], ['Min. connected region', Math.round(r.minRegion) + ' px²']]),
          r.shifts.length ? U.table(['Displacement (px, original scale)', 'Matching blocks', 'Connected region'], r.shifts.slice(0, 8).map((s) => [`${Math.round(s.dx * inv)}, ${Math.round(s.dy * inv)}`, s.count, Math.round(s.region * inv * inv).toLocaleString() + ' px²'])) : null])));
    },
  });

  /* ================= FREQUENCY / AI ================= */
  def({
    key: 'frequency', title: 'Frequency Domain & AI Cues', icon: '🌀', weight: 0.45, auto: true,
    desc: 'Real 2-D FFT: radial spectrum slope, periodic upsampling peaks, plus explicit AI-generation metadata. Indicative only.',
    async run(it) {
      const n = FX.getNative(it, 1024);
      const sp = FX.spectrumAnalysis(n.img);
      const nz = await FX.ensure(it, 'noise');
      const sigma = nz.data.sigma;
      it.d.frequency = { sp, native: n };
      const ev_ = [];
      const aiMeta = it.info.indicators.filter((i) => i.kind === 'ai');
      let pts = 0;
      if (sp.nonGridPeaks >= 4) { pts += 2; ev_.push({ label: 'Periodic spectral peaks', detail: `${sp.nonGridPeaks} strong narrow peaks outside the JPEG/2× grid (typical of transposed-convolution upsampling in GANs/diffusion decoders).`, pts: 2 }); }
      else if (sp.nonGridPeaks >= 2) { pts += 1; ev_.push({ label: 'Some periodic spectral peaks', detail: `${sp.nonGridPeaks} peaks outside the JPEG grid.`, pts: 1 }); }
      if (sp.slope < -3.8 || sp.slope > -1.0) { pts += 1; ev_.push({ label: 'Atypical spectral slope', detail: `Log-log slope ${sp.slope.toFixed(2)} (natural photos are usually −1.5 … −3.5).`, pts: 1 }); }
      if (sigma < 0.3 && nz.data.largestCluster !== undefined) { pts += 1; ev_.push({ label: 'Almost no sensor noise', detail: `σ = ${sigma.toFixed(2)}; real camera images carry measurable noise.`, pts: 1 }); }
      const hasCam = it.info.exif && (it.info.exif.flat.Make || it.info.exif.flat.Model);
      if (!hasCam) { pts += 0.5; ev_.push({ label: 'No camera identity in metadata', detail: 'Make/model absent (also true for any stripped image).', pts: 0.5 }); }
      if (aiMeta.length) ev_.unshift({ label: 'AI-generation marker in file', detail: aiMeta.map((a) => a.label).join(', '), pts: 99 });
      const score = aiMeta.length ? 1 : FX.clamp(pts / 5, 0, 1);
      it.d.frequency.evidence = ev_; it.d.frequency.score = score;
      const f = [];
      if (aiMeta.length) f.push({ sev: 3, text: `File metadata names an AI generator: ${aiMeta.map((a) => a.label).join(', ')}.` });
      else if (pts >= 3.5) f.push({ sev: 2, text: 'Several statistical cues are consistent with synthetic imagery (periodic spectral peaks, atypical spectrum, absence of sensor noise).' });
      else if (pts >= 2.5) f.push({ sev: 1, text: 'A few weak cues resemble synthetic or heavily processed imagery. Not conclusive.' });
      return finish(f, 'No spectral signs of synthetic generation.', { slope: sp.slope, nonGridPeaks: sp.nonGridPeaks, gridPeaks: sp.gridPeaks, hfFraction: sp.hfFraction, noiseSigma: sigma, score });
    },
    render(it, root) {
      const { sp, native, evidence, score } = it.d.frequency, N = sp.N;
      let lo = Infinity, hi = -Infinity;
      const sorted = Float32Array.from(sp.logp).sort();
      lo = sorted[Math.floor(sorted.length * 0.02)]; hi = sorted[Math.floor(sorted.length * 0.9985)];
      const cs = U.toCanvas(null, N, N), id = new ImageData(N, N);
      for (let i = 0; i < N * N; i++) { const c = FX.heat((sp.logp[i] - lo) / (hi - lo)); id.data[i * 4] = c[0]; id.data[i * 4 + 1] = c[1]; id.data[i * 4 + 2] = c[2]; id.data[i * 4 + 3] = 255; }
      cs.getContext('2d').putImageData(id, 0, 0);
      const cr = U.toCanvas(null, N, N), rid = new ImageData(N, N);
      for (let i = 0; i < N * N; i++) { const v = FX.clamp(sp.residual[i] / (sp.sigma * 8), -1, 1); rid.data[i * 4] = v > 0 ? 255 * v : 0; rid.data[i * 4 + 1] = 40 + 20 * (1 - Math.abs(v)); rid.data[i * 4 + 2] = v < 0 ? -255 * v : 0; rid.data[i * 4 + 3] = 255; }
      const rx = cr.getContext('2d'); rx.putImageData(rid, 0, 0);
      rx.strokeStyle = '#00ff9d'; rx.lineWidth = 1.5;
      sp.peaks.forEach((p) => { rx.beginPath(); rx.arc(p.x + 0.5, p.y + 0.5, p.onGrid ? 5 : 7, 0, 7); rx.strokeStyle = p.onGrid ? '#facc15' : '#00ff9d'; rx.stroke(); });
      const chart = h('canvas', { class: 'chart' });
      const rad = sp.radial.map((v, i) => [Math.log10(i + 1), v]).slice(1);
      U.lineChart(chart, { width: 560, height: 220, series: [{ data: rad, color: U.cssVar('--accent'), label: 'log₁₀ power' }], xFmt: (v) => Math.round(Math.pow(10, v)), xLabel: 'spatial frequency (cycles per window, log axis)' });
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(it.res.frequency.findings, 'No spectral signs of synthetic generation.')),
        U.card('Synthetic-image indicators', [U.meter(score, score >= 0.7 ? 'strong indication' : score >= 0.35 ? 'some indication' : 'weak / none'),
          evidence.length ? h('ul', { class: 'evidence' }, evidence.map((e) => h('li', null, h('strong', { text: e.label + ': ' }), e.detail))) : h('p', { class: 'muted' }, 'No indicators triggered.'),
          h('p', { class: 'note' }, '⚠ Statistical cues cannot prove an image is AI-generated or real. Modern generators, JPEG recompression, resizing and denoising all change these numbers. Treat explicit metadata (C2PA, prompts) as stronger evidence than any pixel statistic.')]),
        U.card('Power spectrum', [note(native), U.figure(cs, 'Log power spectrum (centre = low frequency)')]),
        U.card('Spectral peaks', [U.figure(cr, 'Residual vs radial mean – green = non-grid peak, yellow = grid peak'), U.kv([['Non-grid peaks', sp.nonGridPeaks], ['Grid-aligned peaks (JPEG / 2×)', sp.gridPeaks], ['Window', `${N}×${N} centre crop`]])]),
        U.card('Radial profile', [chart, U.kv([['Log-log slope', sp.slope.toFixed(3)], ['Energy beyond ½ Nyquist', (sp.hfFraction * 100).toFixed(3) + '%']])])));
    },
  });

  /* ================= SIMILARITY ================= */
  def({
    key: 'similarity', title: 'Similarity & Reverse Search', icon: '🔗', weight: 0, auto: true,
    desc: 'Perceptual hashes (aHash, dHash, DCT pHash), SSIM/PSNR comparison with another image, near-duplicate search among loaded files.',
    async run(it) {
      const sc = FX.getScaled(it, 512);
      const hs = FX.hashes(FX.toGray(sc.img), sc.w, sc.h);
      it.d.similarity = { hashes: hs };
      return finish([], 'Hashes computed.', hs);
    },
    render(it, root) {
      const hs = it.d.similarity.hashes;
      const out = h('div');
      const compareWith = async (canvasB, label) => {
        out.replaceChildren(U.spinner('Comparing…'));
        await FX.tick();
        const A = FX.getScaled(it, 1024).img;
        const sb = Math.min(1, 1024 / Math.max(canvasB.width, canvasB.height));
        const cb = document.createElement('canvas'); cb.width = Math.round(canvasB.width * sb); cb.height = Math.round(canvasB.height * sb);
        const bx = cb.getContext('2d', { willReadFrequently: true }); bx.imageSmoothingQuality = 'high'; bx.drawImage(canvasB, 0, 0, cb.width, cb.height);
        const B = bx.getImageData(0, 0, cb.width, cb.height);
        const r = FX.compareImages(A, B);
        it.d.similarity.last = { label, ssim: r.ssim, psnr: r.psnr, dist: r.dist };
        const dm = U.toCanvas(null, r.S, r.S), did = new ImageData(r.S, r.S);
        for (let i = 0; i < r.diff.length; i++) { const c = FX.heat(r.diff[i] / 64); did.data[i * 4] = c[0]; did.data[i * 4 + 1] = c[1]; did.data[i * 4 + 2] = c[2]; did.data[i * 4 + 3] = 255; }
        dm.getContext('2d').putImageData(did, 0, 0);
        const ca = U.toCanvas(null, r.S, r.S), cbb = U.toCanvas(null, r.S, r.S);
        ca.getContext('2d').drawImage(FX.getScaled(it, 1024).canvas, 0, 0, r.S, r.S); cbb.getContext('2d').drawImage(cb, 0, 0, r.S, r.S);
        const p = r.dist.pHash, verdict = p <= 5 ? 'Same image or near-identical copy' : p <= 12 ? 'Visually similar – likely derived from the same source' : p <= 22 ? 'Weak similarity' : 'Different images';
        out.replaceChildren(U.kv([['Compared with', label], ['Verdict', verdict], ['pHash distance', p + ' / 64 bits'], ['aHash / dHash distance', r.dist.aHash + ' / ' + r.dist.dHash], ['SSIM', r.ssim.toFixed(4)], ['PSNR', isFinite(r.psnr) ? r.psnr.toFixed(2) + ' dB' : '∞ (identical)'], ['MSE', r.mse.toFixed(2)], ['Histogram correlation', r.histCorr.toFixed(3)],
          Math.abs(r.aspectA - r.aspectB) / r.aspectA > 0.02 ? ['Aspect ratio', `differs (${r.aspectA.toFixed(2)} vs ${r.aspectB.toFixed(2)}) – crop/resize detected or different image`] : null]),
          h('div', { class: 'charts2' }, U.overlay(ca, cbb, 'Wipe: this image ⟷ other image', { mode: 'wipe', value: 50 }), U.figure(dm, 'Absolute difference (heat)')));
      };
      const fileIn = h('input', { type: 'file', accept: 'image/*', 'aria-label': 'Image to compare with' });
      fileIn.addEventListener('change', async () => { if (fileIn.files[0]) { try { const fb = fileIn.files[0], buf = await fb.arrayBuffer(); await compareWith((await FX.decodeImage(buf, await FX.parseFile(buf, fb), fb)).canvas, fb.name); } catch (e) { out.replaceChildren(h('p', { class: 'bad', text: 'Could not read image: ' + e.message })); } } });
      const others = S.items.filter((o) => o !== it && o.status === 'ready' && !o.noPixels);
      // non-current items have released their pixels: decode them again on demand
      const canvasOf = async (o) => o.canvas || (await FX.decodeImage(o.buf, o.info, o.file)).canvas;
      const sel = others.length ? U.select('…or an image from the queue', [['', 'Select…']].concat(others.map((o) => [o.id, o.file.name])), '', async (v) => {
        const o = S.items.find((x) => String(x.id) === v); if (!o) return;
        out.replaceChildren(U.spinner('Decoding ' + o.file.name + '…'));
        try { await compareWith(await canvasOf(o), o.file.name); } catch (e) { out.replaceChildren(h('p', { class: 'bad', text: 'Could not compare: ' + e.message })); }
      }) : null;
      // near duplicates (quick pHash is kept for every loaded image)
      const near = others.filter((o) => o.quick && o.quick.pHash).map((o) => ({ o, d: FX.hamming(hs.pHash, o.quick.pHash) })).sort((a, b) => a.d - b.d);
      const q = encodeURIComponent(it.file.name);
      root.append(h('div', { class: 'grid' },
        U.card('Perceptual hashes', [U.kv([['aHash (average)', hs.aHash, { copy: true, mono: true }], ['dHash (gradient)', hs.dHash, { copy: true, mono: true }], ['pHash (DCT)', hs.pHash, { copy: true, mono: true }], ['SHA-256 (exact file)', it.hashes.sha256, { copy: true, mono: true }]]),
          h('p', { class: 'note' }, 'Hamming distance ≤ 5 of 64 bits between pHashes ≈ the same picture even after resizing, recompression or mild edits.')]),
        U.card('Reverse image search', [h('p', { class: 'muted' }, 'Browsers cannot upload files to search engines for you, and this tool never sends your image anywhere. Open an engine, then drag the image in (or paste it with Ctrl+V).'),
          h('div', { class: 'toolbar' }, [['Google Lens', 'https://lens.google.com/'], ['TinEye', 'https://tineye.com/'], ['Bing Visual Search', 'https://www.bing.com/visualsearch'], ['Yandex Images', 'https://yandex.com/images/'], ['Baidu', 'https://graph.baidu.com/']].map(([t, u]) => h('a', { class: 'btn ghost', href: u, target: '_blank', rel: 'noopener noreferrer' }, t + ' ↗')))]),
        U.card('Compare with another image', [h('div', { class: 'toolbar' }, fileIn, sel ? sel.el : null), out], { class: 'wide' }),
        near.length ? U.card('Other loaded images (by pHash distance)', U.table(['Image', 'Distance', 'Match'], near.slice(0, 12).map((n) => [n.o.file.name, n.d, n.d <= 5 ? 'duplicate' : n.d <= 12 ? 'similar' : '–']))) : null));
    },
  });

  /* ================= GEOLOCATION ================= */
  const WX = { 0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast', 45: 'Fog', 48: 'Rime fog', 51: 'Light drizzle', 53: 'Drizzle', 55: 'Dense drizzle', 61: 'Light rain', 63: 'Rain', 65: 'Heavy rain', 71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 80: 'Rain showers', 81: 'Rain showers', 82: 'Violent showers', 95: 'Thunderstorm', 96: 'Thunderstorm + hail', 99: 'Thunderstorm + heavy hail' };
  function captureTime(it) {
    const ex = it.info.exif; if (!ex) return null;
    const d = FX.parseExifDate(ex.flat.DateTimeOriginal || ex.flat.DateTime); if (!d) return null;
    const offs = ex.flat.OffsetTimeOriginal || ex.flat.OffsetTime, m = /^([+-])(\d{2}):(\d{2})/.exec(offs || '');
    return { local: d, offsetMin: m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) : null };
  }
  def({
    key: 'geo', title: 'Geolocation, Sun & Shadows', icon: '🌍', weight: 0.4, auto: true,
    desc: 'GPS extraction, astronomical sun position for the claimed time/place, shadow-direction analysis, optional weather cross-check.',
    async run(it) {
      const gps = it.info.exif && it.info.exif.gps, ct = captureTime(it);
      const sc = FX.getScaled(it, 480);
      const shadows = FX.shadowAnalysis(sc.img), sky = FX.skyCues(sc.img);
      let lum = 0; for (let i = 0; i < sc.img.data.length; i += 4) lum += 0.299 * sc.img.data[i] + 0.587 * sc.img.data[i + 1] + 0.114 * sc.img.data[i + 2];
      lum /= sc.img.data.length / 4;
      it.d.geo = { gps, ct, shadows, sky, meanLum: lum, scaled: sc };
      const f = [];
      if (gps) f.push({ sev: 0, text: `GPS present: ${gps.lat.toFixed(5)}, ${gps.lon.toFixed(5)}.` });
      const sun = sunFor(it, gps, ct, null);
      if (sun) {
        it.d.geo.sun = sun;
        if (sun.pos.elevation < -6 && lum > 110 && sky.blueSky + sky.cloudWhite > 0.25) f.push({ sev: 2, text: `At the recorded time/place the sun was ${Math.abs(sun.pos.elevation).toFixed(0)}° below the horizon, yet the picture looks daylit. Timestamp or location may be wrong.` });
        else if (sun.pos.elevation > 10 && lum < 25 && sky.dark > 0.6) f.push({ sev: 1, text: 'Recorded time is daytime but the image is almost black (indoors / night mode / wrong clock).' });
      }
      if (shadows.elongated.length >= 3 && shadows.concentration < 0.35) f.push({ sev: 1, text: `Elongated shadows point in scattered directions (concentration ${shadows.concentration.toFixed(2)}). Perspective can explain this, multiple light sources or compositing can too.` });
      return finish(f, 'No geolocation / lighting contradictions detected.', { gps, sun: sun && { elevation: sun.pos.elevation, azimuth: sun.pos.azimuth, assumedTimezone: sun.assumedTz }, shadows: { elongated: shadows.elongated.length, concentration: shadows.concentration } });
    },
    render(it, root) {
      const d = it.d.geo, gps = d.gps, ct = d.ct;
      const nodes = [U.card('Findings', U.findings(it.res.geo.findings, 'No geolocation / lighting contradictions detected.'))];
      /* sun calculator */
      const defLat = gps ? +gps.lat.toFixed(6) : '', defLon = gps ? +gps.lon.toFixed(6) : '';
      const dtv = ct ? `${ct.local.y}-${String(ct.local.mo).padStart(2, '0')}-${String(ct.local.d).padStart(2, '0')}T${String(ct.local.h).padStart(2, '0')}:${String(ct.local.mi).padStart(2, '0')}` : '';
      const lat = h('input', { type: 'number', step: 'any', value: defLat, placeholder: 'e.g. 48.8584', 'aria-label': 'Latitude' }), lon = h('input', { type: 'number', step: 'any', value: defLon, placeholder: 'e.g. 2.2945', 'aria-label': 'Longitude' });
      const dt = h('input', { type: 'datetime-local', value: dtv, 'aria-label': 'Local date and time' });
      const tz = h('input', { type: 'number', step: '0.25', value: ct && ct.offsetMin !== null ? ct.offsetMin / 60 : gps ? Math.round(gps.lon / 15) : '', placeholder: 'UTC offset (h)', 'aria-label': 'UTC offset in hours' });
      const sunOut = h('div'), compass = h('canvas', { class: 'compass' });
      const calc = () => {
        const la = parseFloat(lat.value), lo = parseFloat(lon.value), tzv = parseFloat(tz.value);
        if (!isFinite(la) || !isFinite(lo) || !dt.value || !isFinite(tzv)) { sunOut.replaceChildren(h('p', { class: 'muted' }, 'Enter latitude, longitude, local date-time and UTC offset.')); return; }
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(dt.value);
        const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - tzv * 3600000;
        const p = FX.sunPosition(utc, la, lo);
        const dir = gps && gps.direction !== undefined ? gps.direction : null;
        sunOut.replaceChildren(U.kv([['Sun elevation', p.elevation.toFixed(1) + '°' + (p.elevation < 0 ? ' (below horizon – night)' : p.elevation < 6 ? ' (twilight / golden hour)' : '')], ['Sun azimuth', p.azimuth.toFixed(1) + '° from north'], ['Shadow direction', ((p.azimuth + 180) % 360).toFixed(0) + '° from north'], ['Shadow length / object height', isFinite(p.shadowRatio) ? p.shadowRatio.toFixed(2) : 'no direct sun'],
          dir !== null ? ['Camera heading (EXIF)', dir.toFixed(0) + '° → sun is ' + ((((p.azimuth - dir) % 360) + 360) % 360 > 180 ? 'left' : 'right') + ' of view axis by ' + Math.min(((p.azimuth - dir + 360) % 360), 360 - ((p.azimuth - dir + 360) % 360)).toFixed(0) + '°'] : null]));
        drawCompass(compass, p.azimuth, p.elevation, dir);
      };
      [lat, lon, dt, tz].forEach((e) => e.addEventListener('input', calc));
      calc();
      nodes.push(U.card('Sun position check', [h('div', { class: 'form-grid' }, h('label', null, 'Latitude', lat), h('label', null, 'Longitude', lon), h('label', null, 'Local time', dt), h('label', null, 'UTC offset (h)', tz)),
        !ct ? h('p', { class: 'note' }, 'No capture time in EXIF – enter the claimed date and time.') : ct.offsetMin === null ? h('p', { class: 'note' }, 'EXIF has no time-zone offset; the UTC offset is estimated from longitude – adjust it if needed.') : null,
        h('div', { class: 'sun-row' }, sunOut, compass),
        h('p', { class: 'note' }, 'NOAA solar-position algorithm (±0.1°). Compare the expected shadow direction and length with what the picture shows; a long shadow at noon in summer, or the sun in the wrong half of the sky, contradicts the claim.')], { class: 'wide' }));
      /* map + place + weather (opt-in network) */
      const net = h('div');
      const mapBtn = U.btn('Load map preview (contacts openstreetmap.org)', () => {
        const la = parseFloat(lat.value), lo = parseFloat(lon.value); if (!isFinite(la) || !isFinite(lo)) { U.toast('Enter coordinates first', 'err'); return; }
        const b = 0.01; net.replaceChildren(h('iframe', { class: 'map', title: 'Map', loading: 'lazy', referrerpolicy: 'no-referrer', src: `https://www.openstreetmap.org/export/embed.html?bbox=${lo - b},${la - b},${lo + b},${la + b}&layer=mapnik&marker=${la},${lo}` }));
      }, 'ghost');
      const wxOut = h('div'), place = h('input', { type: 'text', placeholder: 'Claimed place name (optional if coordinates are set)', 'aria-label': 'Claimed place' });
      const wxBtn = U.btn('Check historical weather (contacts open-meteo.com)', async () => {
        let la = parseFloat(lat.value), lo = parseFloat(lon.value);
        const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2})/.exec(dt.value || '');
        if (!m) { wxOut.replaceChildren(h('p', { class: 'bad', text: 'Enter the date and time first.' })); return; }
        wxOut.replaceChildren(U.spinner('Querying Open-Meteo…'));
        try {
          if ((!isFinite(la) || !isFinite(lo)) && place.value.trim()) {
            const gj = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(place.value.trim()))).json();
            if (!gj.results || !gj.results.length) throw new Error('Place not found'); la = gj.results[0].latitude; lo = gj.results[0].longitude;
          }
          if (!isFinite(la) || !isFinite(lo)) throw new Error('Need coordinates or a place name');
          const day = `${m[1]}-${m[2]}-${m[3]}`;
          const j = await (await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${la}&longitude=${lo}&start_date=${day}&end_date=${day}&hourly=temperature_2m,cloud_cover,precipitation,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,sunrise,sunset,sunshine_duration&timezone=auto`)).json();
          if (j.error) throw new Error(j.reason || 'API error');
          const hr = Math.min(23, +m[4]), hv = j.hourly, dv = j.daily;
          const cloud = hv.cloud_cover[hr], precip = hv.precipitation[hr], code = hv.weather_code[hr], sky = d.sky;
          const notes = [];
          let verdict = 'consistent';
          if ((precip > 0.5 || [51, 53, 55, 61, 63, 65, 80, 81, 82, 95, 96, 99].includes(code)) && sky.blueSky > 0.35) { verdict = 'questionable'; notes.push('Records show precipitation at that hour, but the upper part of the picture is mostly blue sky.'); }
          if (cloud < 15 && sky.overcastGray > 0.5) { verdict = 'questionable'; notes.push('Records show a clear sky, but the picture has a heavy grey overcast.'); }
          if (cloud > 85 && sky.blueSky > 0.4) { verdict = 'questionable'; notes.push('Records show full cloud cover, but the picture shows blue sky.'); }
          if ([71, 73, 75].includes(code) && sky.blueSky > 0.45) { verdict = 'questionable'; notes.push('Snowfall recorded but sky looks clear.'); }
          wxOut.replaceChildren(U.kv([['Location', `${la.toFixed(3)}, ${lo.toFixed(3)}`], ['Day summary', `${WX[dv.weather_code[0]] || 'code ' + dv.weather_code[0]}, ${dv.temperature_2m_min[0]}…${dv.temperature_2m_max[0]} °C, rain ${dv.precipitation_sum[0]} mm`], ['Sunrise / sunset', `${dv.sunrise[0].slice(11)} / ${dv.sunset[0].slice(11)} (local)`], ['Sunshine', (dv.sunshine_duration[0] / 3600).toFixed(1) + ' h'],
            [`At ${String(hr).padStart(2, '0')}:00`, `${WX[code] || 'code ' + code}, cloud ${cloud}%, ${hv.temperature_2m[hr]} °C, precipitation ${precip} mm`], ['Image sky cues', `blue ${(sky.blueSky * 100).toFixed(0)}% · white cloud ${(sky.cloudWhite * 100).toFixed(0)}% · grey overcast ${(sky.overcastGray * 100).toFixed(0)}% (upper 40%)`], ['Plausibility', verdict]]),
            notes.length ? h('ul', { class: 'findings' }, notes.map((t) => h('li', { class: 'sev1' }, U.badge(1), t))) : h('p', { class: 'ok-line' }, '✔ No obvious contradiction between recorded weather and the sky in the picture (coarse heuristic).'));
          if (it.res.geo) { it.res.geo.data.weather = { verdict, code, cloud, precip }; if (verdict !== 'consistent' && !it.res.geo.findings.some((x) => x.text.startsWith('Recorded weather'))) { it.res.geo.findings.push({ sev: 1, text: 'Recorded weather contradicts the sky in the picture: ' + notes[0] }); it.res.geo.sev = Math.max(it.res.geo.sev, 1); if (FX.onResultChanged) FX.onResultChanged(it); } }
        } catch (e) { wxOut.replaceChildren(h('p', { class: 'bad', text: 'Weather lookup failed: ' + e.message + ' (are you offline, or is the date in the future?)' })); }
      }, 'ghost');
      nodes.push(U.card('Place & weather (optional online lookups)', [h('p', { class: 'note' }, '🔒 Nothing is sent unless you click a button below. Clicking sends only the coordinates/place name and date to the named service.'), h('div', { class: 'toolbar' }, place, mapBtn, wxBtn), net, wxOut], { class: 'wide' }));
      /* shadows */
      const sh = d.shadows, base = FX.imgToCanvas(d.scaled.img), bx = base.getContext('2d');
      bx.lineWidth = 2;
      sh.components.forEach((c) => {
        const good = c.elong >= 2;
        bx.strokeStyle = good ? '#ffe600' : 'rgba(255,255,255,0.35)';
        bx.beginPath(); bx.ellipse(c.cx, c.cy, Math.max(2, c.major), Math.max(1.5, c.minor), c.angle, 0, 7); bx.stroke();
      });
      nodes.push(U.card('Shadow analysis', [U.figure(base, 'Dark regions (yellow = elongated, usable as shadows)'),
        U.kv([['Dark regions', sh.components.length], ['Elongated (shadow-like)', sh.elongated.length], ['Axis concentration', isNaN(sh.consistent) ? 'n/a (fewer than 3)' : sh.consistent.toFixed(2) + ' (1 = all parallel)'], ['Mean axis', sh.elongated.length ? (((sh.meanAxis * 180 / Math.PI) + 180) % 180).toFixed(0) + '° in image plane' : 'n/a']]),
        h('p', { class: 'note' }, 'Cast shadows of upright objects converge towards a vanishing point, so slight spread is normal. Shadows that point in clearly different directions, or that disagree with the computed sun azimuth, are suspicious.')]));
      root.append(h('div', { class: 'grid' }, nodes));
    },
  });
  function sunFor(it, gps, ct) {
    if (!gps) return null;
    let utc = null, assumed = false;
    if (gps.date && gps.time) { const m = /^(\d{4}):(\d{2}):(\d{2})/.exec(gps.date); if (m) utc = Date.UTC(+m[1], +m[2] - 1, +m[3], gps.time[0], gps.time[1], gps.time[2]); }
    if (utc === null && ct) { let off = ct.offsetMin; if (off === null) { off = Math.round(gps.lon / 15) * 60; assumed = true; } utc = ct.local.ms - off * 60000; }
    if (utc === null) return null;
    return { pos: FX.sunPosition(utc, gps.lat, gps.lon), assumedTz: assumed, utc };
  }
  function drawCompass(canvas, az, el, heading) {
    const S_ = 170, ctx = U.prepCanvas(canvas, S_, S_), c = S_ / 2, r = 70;
    ctx.clearRect(0, 0, S_, S_);
    ctx.strokeStyle = U.cssVar('--border'); ctx.fillStyle = U.cssVar('--muted'); ctx.lineWidth = 1.5; ctx.font = '12px system-ui'; ctx.textAlign = 'center';
    ctx.beginPath(); ctx.arc(c, c, r, 0, 7); ctx.stroke();
    [['N', 0], ['E', 90], ['S', 180], ['W', 270]].forEach(([t, a]) => ctx.fillText(t, c + Math.sin(a * Math.PI / 180) * (r + 12), c - Math.cos(a * Math.PI / 180) * (r + 12) + 4));
    const pt = (a, rad) => [c + Math.sin(a * Math.PI / 180) * rad, c - Math.cos(a * Math.PI / 180) * rad];
    if (heading !== null && heading !== undefined) { const [x, y] = pt(heading, r); ctx.strokeStyle = U.cssVar('--accent'); ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(x, y); ctx.stroke(); }
    const [sx, sy] = pt(az, r * (1 - Math.max(0, el) / 90 * 0.85));
    ctx.fillStyle = el > 0 ? '#facc15' : '#64748b'; ctx.beginPath(); ctx.arc(sx, sy, 8, 0, 7); ctx.fill();
    const [tx, ty] = pt((az + 180) % 360, r * 0.8); ctx.strokeStyle = '#94a3b8'; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(c, c); ctx.lineTo(tx, ty); ctx.stroke(); ctx.setLineDash([]);
  }

  /* ================= VIEWER ================= */
  const VP = (S.params.viewer = { bright: 0, contrast: 1, gamma: 1, invert: 0, channel: 'rgb', filter: 'none' });
  function applyFilter(src, name, channel) {
    const w = src.width, hh = src.height, n = w * hh, out = new ImageData(w, hh), s = src.data, o = out.data;
    const gray = () => FX.toGray(src);
    const put = (plane, scale, off) => { for (let i = 0; i < n; i++) { const v = FX.clamp(plane[i] * scale + off, 0, 255); o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v; o[i * 4 + 3] = 255; } };
    if (name === 'none') { o.set(s); }
    else if (name === 'equalize') {
      for (let c = 0; c < 3; c++) { const hist = new Uint32Array(256); for (let i = 0; i < n; i++) hist[s[i * 4 + c]]++; const lut = new Uint8Array(256); let acc = 0, mn = hist.find((v) => v) || 0; for (let k = 0; k < 256; k++) { acc += hist[k]; lut[k] = Math.round(((acc - mn) / Math.max(1, n - mn)) * 255); } for (let i = 0; i < n; i++) o[i * 4 + c] = lut[s[i * 4 + c]]; }
      for (let i = 0; i < n; i++) o[i * 4 + 3] = 255;
    } else if (name === 'sharpen') {
      for (let c = 0; c < 3; c++) { const pl = new Float32Array(n); for (let i = 0; i < n; i++) pl[i] = s[i * 4 + c]; const b = FX.blur(pl, w, hh, 1.5); for (let i = 0; i < n; i++) o[i * 4 + c] = FX.clamp(pl[i] + 1.8 * (pl[i] - b[i]), 0, 255); }
      for (let i = 0; i < n; i++) o[i * 4 + 3] = 255;
    } else if (name === 'highpass') { const gr = gray(), b = FX.blur(gr, w, hh, 2); const d = new Float32Array(n); for (let i = 0; i < n; i++) d[i] = gr[i] - b[i]; put(d, 4, 128); }
    else if (name === 'noise') {
      for (let c = 0; c < 3; c++) { const pl = new Float32Array(n); for (let i = 0; i < n; i++) pl[i] = s[i * 4 + c]; const b = FX.blur(pl, w, hh, 1); for (let i = 0; i < n; i++) o[i * 4 + c] = FX.clamp((pl[i] - b[i]) * 12 + 128, 0, 255); }
      for (let i = 0; i < n; i++) o[i * 4 + 3] = 255;
    } else if (name === 'edges') { const { mag } = FX.sobel(gray(), w, hh); put(mag, 0.7, 0); }
    else if (name === 'saturate') { for (let i = 0; i < n; i++) { const r = s[i * 4], g_ = s[i * 4 + 1], b = s[i * 4 + 2], l = 0.299 * r + 0.587 * g_ + 0.114 * b; o[i * 4] = FX.clamp(l + (r - l) * 3, 0, 255); o[i * 4 + 1] = FX.clamp(l + (g_ - l) * 3, 0, 255); o[i * 4 + 2] = FX.clamp(l + (b - l) * 3, 0, 255); o[i * 4 + 3] = 255; } }
    else if (name === 'luma-grad') { const { gx, gy, mag } = FX.sobel(FX.blur(gray(), w, hh, 1), w, hh); for (let i = 0; i < n; i++) { const a = Math.atan2(gy[i], gx[i]), m = Math.min(1, mag[i] / 120), c = FX.heat((a + Math.PI) / (2 * Math.PI)); o[i * 4] = c[0] * m; o[i * 4 + 1] = c[1] * m; o[i * 4 + 2] = c[2] * m; o[i * 4 + 3] = 255; } }
    if (channel !== 'rgb') {
      for (let i = 0; i < n; i++) {
        let v;
        if (channel === 'r') v = o[i * 4]; else if (channel === 'g') v = o[i * 4 + 1]; else if (channel === 'b') v = o[i * 4 + 2];
        else if (channel === 'luma') v = 0.299 * o[i * 4] + 0.587 * o[i * 4 + 1] + 0.114 * o[i * 4 + 2];
        else if (channel === 'cb') v = 128 - 0.1687 * o[i * 4] - 0.3313 * o[i * 4 + 1] + 0.5 * o[i * 4 + 2];
        else v = 128 + 0.5 * o[i * 4] - 0.4187 * o[i * 4 + 1] - 0.0813 * o[i * 4 + 2];
        o[i * 4] = o[i * 4 + 1] = o[i * 4 + 2] = v;
      }
    }
    return out;
  }
  def({
    key: 'viewer', title: 'Forensic Viewer', icon: '🔬', weight: 0, noRun: true,
    desc: 'Interactive enhancement: channel isolation, levels, equalisation, sharpening, noise amplification, gradients, and an 8× loupe.',
    render(it, root) {
      const sc = FX.getScaled(it, 1600), W = sc.w, H = sc.h;
      const canvas = h('canvas', { class: 'viewer-canvas' }); canvas.width = W; canvas.height = H;
      const ctx = canvas.getContext('2d');
      let filtered = null, key = '';
      const loupe = h('canvas', { class: 'loupe', width: 160, height: 160 }), readout = h('div', { class: 'readout muted', text: 'Hover the image for pixel values.' });
      const draw = () => {
        const k = VP.filter + '|' + VP.channel;
        if (k !== key) { filtered = applyFilter(sc.img, VP.filter, VP.channel); key = k; }
        const id = new ImageData(new Uint8ClampedArray(filtered.data), W, H), d = id.data;
        const lut = new Uint8ClampedArray(256);
        for (let i = 0; i < 256; i++) { let v = i / 255; v = Math.pow(v, 1 / VP.gamma); v = (v - 0.5) * VP.contrast + 0.5 + VP.bright / 255; v = FX.clamp(v, 0, 1) * 255; lut[i] = VP.invert ? 255 - v : v; }
        for (let i = 0; i < d.length; i += 4) { d[i] = lut[d[i]]; d[i + 1] = lut[d[i + 1]]; d[i + 2] = lut[d[i + 2]]; }
        ctx.putImageData(id, 0, 0);
      };
      let raf = 0; const sched = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(draw); };
      const sl = (lab, k, min, max, step) => U.slider(lab, min, max, step, VP[k], (v) => { VP[k] = v; sched(); }, (v) => (+v).toFixed(step < 1 ? 2 : 0));
      const chan = U.select('Channel', [['rgb', 'RGB'], ['r', 'Red'], ['g', 'Green'], ['b', 'Blue'], ['luma', 'Luminance'], ['cb', 'Chroma Cb'], ['cr', 'Chroma Cr']], VP.channel, (v) => { VP.channel = v; sched(); });
      const filt = U.select('Filter', [['none', 'None'], ['equalize', 'Histogram equalise'], ['sharpen', 'Sharpen (unsharp)'], ['highpass', 'High-pass detail'], ['noise', 'Noise amplifier ×12'], ['edges', 'Edges (Sobel)'], ['saturate', 'Saturation ×3'], ['luma-grad', 'Gradient direction']], VP.filter, (v) => { VP.filter = v; sched(); });
      const inv = h('input', { type: 'checkbox', checked: !!VP.invert }); inv.addEventListener('change', () => { VP.invert = inv.checked ? 1 : 0; sched(); });
      const reset = U.btn('Reset', () => { Object.assign(VP, { bright: 0, contrast: 1, gamma: 1, invert: 0, channel: 'rgb', filter: 'none' }); root.replaceChildren(); FX.byKey('viewer').render(it, root); }, 'ghost');
      canvas.addEventListener('pointermove', (e) => {
        const b = canvas.getBoundingClientRect(), x = Math.floor(((e.clientX - b.left) / b.width) * W), y = Math.floor(((e.clientY - b.top) / b.height) * H);
        if (x < 0 || y < 0 || x >= W || y >= H) return;
        const lx = loupe.getContext('2d'); lx.imageSmoothingEnabled = false; lx.clearRect(0, 0, 160, 160); lx.drawImage(canvas, x - 10, y - 10, 20, 20, 0, 0, 160, 160);
        lx.strokeStyle = '#ff2d55'; lx.strokeRect(72, 72, 8, 8);
        const p = ctx.getImageData(x, y, 1, 1).data, o = sc.img.data[(y * W + x) * 4];
        readout.textContent = `x ${Math.round(x / sc.scale)}, y ${Math.round(y / sc.scale)} · shown RGB ${p[0]}, ${p[1]}, ${p[2]} · #${[p[0], p[1], p[2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      });
      draw();
      root.append(h('div', { class: 'viewer-layout' },
        h('div', { class: 'viewer-main' }, U.zoomable(canvas, 'Enhanced view')),
        h('aside', { class: 'viewer-side' }, h('div', { class: 'card' }, h('div', { class: 'card-body' }, chan.el, filt.el, sl('Brightness', 'bright', -128, 128, 1).el, sl('Contrast', 'contrast', 0.2, 6, 0.05).el, sl('Gamma', 'gamma', 0.2, 4, 0.05).el, h('label', { class: 'chk' }, inv, 'Invert'), h('div', { class: 'toolbar' }, reset, U.btn('⭳ PNG', () => U.downloadCanvas(canvas, 'enhanced.png'), 'ghost')), loupe, readout)))));
    },
  });
})(typeof window !== 'undefined' ? window : globalThis);
