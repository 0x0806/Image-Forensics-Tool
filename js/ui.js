/* Image Forensics Tool – UI helpers */
(function (g) {
  'use strict';
  const FX = g.FX;
  const U = (FX.ui = {});

  /** hyperscript helper */
  FX.h = function (tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v === null || v === undefined || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  };
  function append(el, kid) {
    if (kid === null || kid === undefined || kid === false) return;
    if (Array.isArray(kid)) kid.forEach((k) => append(el, k));
    else if (kid instanceof Node) el.appendChild(kid);
    else el.appendChild(document.createTextNode(String(kid)));
  }
  const h = FX.h;

  U.cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
  U.sevName = ['Clean', 'Low', 'Medium', 'High'];
  U.badge = (sev, text) => h('span', { class: 'badge sev' + sev, title: 'Severity: ' + U.sevName[sev] }, text || U.sevName[sev]);
  U.btn = (label, onclick, cls, attrs) => h('button', Object.assign({ type: 'button', class: 'btn ' + (cls || ''), onclick }, attrs || {}), label);

  U.card = function (title, body, opts) {
    opts = opts || {};
    const head = h('div', { class: 'card-head' }, h('h3', { text: title }), opts.actions ? h('div', { class: 'card-actions' }, opts.actions) : null);
    return h('section', { class: 'card ' + (opts.class || '') }, head, h('div', { class: 'card-body' }, body));
  };
  U.kv = function (rows, cls) {
    const dl = h('dl', { class: 'kv ' + (cls || '') });
    for (const r of rows) {
      if (!r) continue;
      const [k, v, o] = r;
      if (v === undefined || v === null || v === '') continue;
      const dd = h('dd', null, v instanceof Node ? v : String(v));
      if (o && o.copy) dd.appendChild(U.btn('Copy', () => U.copy(String(v)), 'mini ghost', { 'aria-label': 'Copy ' + k }));
      if (o && o.mono) dd.classList.add('mono');
      dl.appendChild(h('div', { class: 'kv-row' }, h('dt', { text: k }), dd));
    }
    return dl;
  };
  U.findings = function (list, emptyText) {
    if (!list || !list.length) return h('p', { class: 'muted ok-line' }, '✔ ' + (emptyText || 'No anomalies detected by this test.'));
    const sorted = list.slice().sort((a, b) => b.sev - a.sev);
    return h('ol', { class: 'findings' }, sorted.map((f, i) => h('li', { class: 'sev' + f.sev }, h('span', { class: 'mk', 'aria-hidden': 'true', text: i + 1 }), h('div', { class: 'f-body' }, U.badge(f.sev, f.sev === 0 ? 'Note' : undefined), h('span', { text: f.text })))));
  };
  /** graduated scale with pointer – value 0..100 */
  U.ruler = function (value, ticks) {
    const v = FX.clamp(value, 0, 100);
    return h('div', { class: 'ruler', role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(v), 'aria-label': 'Suspicion index' },
      h('div', { class: 'ruler-track' }, h('span', { class: 'ruler-ptr', style: { left: v + '%' } })),
      ticks === false ? null : h('div', { class: 'ruler-labels', 'aria-hidden': 'true' }, ['0', 'low', '20', 'moderate', '45', 'elevated', '70', 'high', '100'].filter((_, i) => i % 2 === 0).map((t) => h('span', { text: t }))));
  };
  U.meter = function (value, label, cls) {
    const v = FX.clamp(value, 0, 1);
    return h('div', { class: 'meter ' + (cls || ''), role: 'meter', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': Math.round(v * 100), 'aria-label': label || 'score' },
      h('div', { class: 'meter-fill', style: { width: v * 100 + '%', background: 'rgb(' + FX.risk(v).join(',') + ')' } }),
      label ? h('span', { class: 'meter-label', text: label }) : null);
  };
  U.collapsible = function (summary, content, open) {
    const d = h('details', { class: 'collapsible' }, h('summary', { text: summary }), h('div', { class: 'collapsible-body' }, content));
    if (open) d.open = true;
    return d;
  };
  U.table = function (headers, rows, cls) {
    return h('div', { class: 'table-wrap' }, h('table', { class: 'tbl ' + (cls || '') },
      h('thead', null, h('tr', null, headers.map((x) => h('th', { scope: 'col', text: x })))),
      h('tbody', null, rows.map((r) => h('tr', null, r.map((c) => h('td', null, c instanceof Node ? c : String(c === undefined || c === null ? '–' : c))))))));
  };
  U.slider = function (label, min, max, step, value, onInput, fmt) {
    const out = h('output', { text: fmt ? fmt(value) : value });
    const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label });
    input.addEventListener('input', () => { out.textContent = fmt ? fmt(+input.value) : input.value; if (onInput) onInput(+input.value); });
    return { el: h('label', { class: 'ctl' }, h('span', { class: 'ctl-label', text: label }), input, out), input };
  };
  U.select = function (label, options, value, onChange) {
    const sel = h('select', { 'aria-label': label }, options.map(([v, t]) => h('option', { value: v, selected: String(v) === String(value) }, t)));
    sel.addEventListener('change', () => onChange(sel.value));
    return { el: h('label', { class: 'ctl' }, h('span', { class: 'ctl-label', text: label }), sel), select: sel };
  };
  U.placeholder = (text) => h('div', { class: 'placeholder' }, text);
  U.spinner = (text) => h('div', { class: 'busy', role: 'status' }, h('span', { class: 'spin' }), h('span', { text: text || 'Working…' }));

  /* ---------- canvases ---------- */
  U.toCanvas = function (rgba, w, h_, cls) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h_;
    if (rgba) c.getContext('2d').putImageData(rgba instanceof ImageData ? rgba : new ImageData(rgba, w, h_), 0, 0);
    if (cls) c.className = cls;
    return c;
  };
  U.zoomable = function (canvas, label) {
    canvas.classList.add('zoomable');
    canvas.tabIndex = 0;
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', (label || 'Analysis image') + ' – activate to enlarge');
    const open = () => U.lightbox(canvas, label);
    canvas.addEventListener('click', open);
    canvas.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    return canvas;
  };
  U.figure = function (canvas, caption, opts) {
    opts = opts || {};
    U.zoomable(canvas, caption);
    const fig = h('figure', { class: 'fig' }, canvas);
    const bar = h('figcaption', null, h('span', { text: caption || '' }));
    if (opts.download !== false) bar.appendChild(U.btn('⭳ PNG', () => U.downloadCanvas(canvas, (caption || 'image').replace(/\W+/g, '_') + '.png'), 'mini ghost', { title: 'Download as PNG' }));
    fig.appendChild(bar);
    return fig;
  };
  /** base + overlay stack with wipe / opacity slider */
  U.overlay = function (baseCanvas, topCanvas, caption, opts) {
    opts = opts || {};
    const mode = opts.mode || 'opacity';
    const stack = h('div', { class: 'stack' }, baseCanvas, topCanvas);
    topCanvas.classList.add('top');
    const init = opts.value === undefined ? (mode === 'opacity' ? 60 : 50) : opts.value;
    const apply = (v) => {
      if (mode === 'opacity') topCanvas.style.opacity = v / 100;
      else topCanvas.style.clipPath = `inset(0 0 0 ${v}%)`;
    };
    apply(init);
    const slider = h('input', { type: 'range', min: 0, max: 100, value: init, 'aria-label': mode === 'opacity' ? 'Overlay opacity' : 'Wipe position' });
    slider.addEventListener('input', () => apply(+slider.value));
    const figure = h('figure', { class: 'fig' }, stack,
      h('figcaption', null, h('span', { text: caption || '' }),
        h('label', { class: 'ctl inline' }, h('span', { class: 'ctl-label', text: mode === 'opacity' ? 'Overlay' : 'Wipe' }), slider),
        U.btn('⭳ PNG', () => {
          const c = document.createElement('canvas'); c.width = baseCanvas.width; c.height = baseCanvas.height;
          const x = c.getContext('2d'); x.drawImage(baseCanvas, 0, 0);
          x.save(); x.globalAlpha = mode === 'opacity' ? +slider.value / 100 : 1;
          if (mode === 'wipe') { x.beginPath(); x.rect(c.width * (+slider.value / 100), 0, c.width, c.height); x.clip(); }
          x.drawImage(topCanvas, 0, 0); x.restore();
          U.downloadCanvas(c, (caption || 'overlay').replace(/\W+/g, '_') + '.png');
        }, 'mini ghost')));
    stack.classList.add('zoomable');
    stack.addEventListener('click', () => {
      const c = document.createElement('canvas'); c.width = baseCanvas.width; c.height = baseCanvas.height;
      const x = c.getContext('2d'); x.drawImage(baseCanvas, 0, 0);
      x.save(); x.globalAlpha = mode === 'opacity' ? +slider.value / 100 : 1;
      if (mode === 'wipe') { x.beginPath(); x.rect(c.width * (+slider.value / 100), 0, c.width, c.height); x.clip(); }
      x.drawImage(topCanvas, 0, 0); x.restore();
      U.lightbox(c, caption);
    });
    return figure;
  };
  U.downloadCanvas = function (canvas, name) {
    canvas.toBlob((b) => b && U.download(b, name), 'image/png');
  };
  U.download = function (blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  };
  U.copy = async function (text) {
    try { await navigator.clipboard.writeText(text); U.toast('Copied to clipboard', 'ok'); }
    catch (_) {
      const ta = h('textarea', { style: { position: 'fixed', opacity: 0 } }); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); U.toast('Copied to clipboard', 'ok'); } catch (e) { U.toast('Copy failed', 'err'); }
      ta.remove();
    }
  };
  U.toast = function (msg, kind) {
    const box = document.getElementById('toasts');
    if (!box) return;
    const t = h('div', { class: 'toast ' + (kind || '') , text: msg });
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, kind === 'err' ? 6000 : 3000);
  };

  /* ---------- lightbox ---------- */
  U.lightbox = function (source, title) {
    const dlg = document.getElementById('lightbox');
    if (!dlg) return;
    const body = dlg.querySelector('.lb-body'), t = dlg.querySelector('.lb-title');
    body.innerHTML = '';
    t.textContent = title || '';
    const c = document.createElement('canvas');
    c.width = source.width; c.height = source.height;
    c.getContext('2d').drawImage(source, 0, 0);
    body.appendChild(c);
    let zoom = 0; // 0 = fit
    const setZoom = (z) => {
      zoom = z;
      if (!z) { c.style.width = ''; c.style.maxWidth = '100%'; c.style.maxHeight = '100%'; }
      else { c.style.maxWidth = 'none'; c.style.maxHeight = 'none'; c.style.width = c.width * z + 'px'; }
    };
    setZoom(0);
    dlg.querySelector('[data-z="fit"]').onclick = () => setZoom(0);
    dlg.querySelector('[data-z="1"]').onclick = () => setZoom(1);
    dlg.querySelector('[data-z="in"]').onclick = () => setZoom(Math.min(16, (zoom || Math.min(1, body.clientWidth / c.width)) * 1.5));
    dlg.querySelector('[data-z="out"]').onclick = () => setZoom(Math.max(0.05, (zoom || Math.min(1, body.clientWidth / c.width)) / 1.5));
    dlg.querySelector('[data-z="save"]').onclick = () => U.downloadCanvas(c, (title || 'image').replace(/\W+/g, '_') + '.png');
    body.onwheel = (e) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(FX.clamp((zoom || Math.min(1, body.clientWidth / c.width)) * (e.deltaY < 0 ? 1.15 : 0.87), 0.05, 16)); } };
    let drag = null;
    body.onpointerdown = (e) => { drag = { x: e.clientX, y: e.clientY, sl: body.scrollLeft, st: body.scrollTop }; body.setPointerCapture(e.pointerId); body.classList.add('grab'); };
    body.onpointermove = (e) => { if (drag) { body.scrollLeft = drag.sl - (e.clientX - drag.x); body.scrollTop = drag.st - (e.clientY - drag.y); } };
    body.onpointerup = () => { drag = null; body.classList.remove('grab'); };
    if (!dlg.open) dlg.showModal();
  };

  /* ---------- charts ---------- */
  U.prepCanvas = function (canvas, w, h_) {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = w * dpr; canvas.height = h_ * dpr;
    canvas.style.aspectRatio = w + ' / ' + h_;
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  };
  /** series: [{data:[y...] | [[x,y]...], color, label, fill, dashed}] */
  U.lineChart = function (canvas, o) {
    const W = o.width || 640, H = o.height || 260, ml = 48, mr = 12, mt = 14, mb = 34;
    const ctx = U.prepCanvas(canvas, W, H);
    const fg = U.cssVar('--muted'), grid = U.cssVar('--border');
    ctx.clearRect(0, 0, W, H);
    const pts = o.series.map((s) => s.data.map((d, i) => (Array.isArray(d) ? d : [i, d])));
    let xmin = o.xmin !== undefined ? o.xmin : Math.min(...pts.map((p) => Math.min(...p.map((q) => q[0]))));
    let xmax = o.xmax !== undefined ? o.xmax : Math.max(...pts.map((p) => Math.max(...p.map((q) => q[0]))));
    let ymax = o.ymax !== undefined ? o.ymax : Math.max(1e-9, ...pts.map((p) => Math.max(...p.map((q) => q[1]))));
    let ymin = o.ymin !== undefined ? o.ymin : Math.min(0, ...pts.map((p) => Math.min(...p.map((q) => q[1]))));
    const ty = (v) => (o.log ? Math.log10(Math.max(v, 1) ) : v);
    const lo = ty(ymin), hi = ty(ymax) || 1;
    const X = (x) => ml + ((x - xmin) / (xmax - xmin || 1)) * (W - ml - mr);
    const Y = (y) => mt + (1 - (ty(y) - lo) / (hi - lo || 1)) * (H - mt - mb);
    ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = fg; ctx.strokeStyle = grid; ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const yy = mt + (i / 4) * (H - mt - mb);
      ctx.beginPath(); ctx.moveTo(ml, yy); ctx.lineTo(W - mr, yy); ctx.stroke();
      const val = o.log ? Math.pow(10, hi - (i / 4) * (hi - lo)) : ymax - (i / 4) * (ymax - ymin);
      ctx.textAlign = 'right'; ctx.fillText(o.yFmt ? o.yFmt(val) : (val >= 1000 ? (val / 1000).toFixed(1) + 'k' : val.toFixed(val < 10 && !o.log ? 2 : 0)), ml - 6, yy + 4);
    }
    ctx.textAlign = 'center';
    const xt = o.xTicks || 5;
    for (let i = 0; i <= xt; i++) {
      const xv = xmin + (i / xt) * (xmax - xmin), xx = X(xv);
      ctx.fillText(o.xFmt ? o.xFmt(xv) : Math.round(xv), xx, H - mb + 16);
    }
    if (o.xLabel) ctx.fillText(o.xLabel, ml + (W - ml - mr) / 2, H - 4);
    if (o.yLabel) { ctx.save(); ctx.translate(11, mt + (H - mt - mb) / 2); ctx.rotate(-Math.PI / 2); ctx.fillText(o.yLabel, 0, 0); ctx.restore(); }
    o.series.forEach((s, si) => {
      const p = pts[si];
      ctx.beginPath();
      p.forEach(([x, y], i) => (i ? ctx.lineTo(X(x), Y(y)) : ctx.moveTo(X(x), Y(y))));
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1.6; ctx.setLineDash(s.dashed ? [5, 4] : []);
      ctx.stroke(); ctx.setLineDash([]);
      if (s.fill) { ctx.lineTo(X(p[p.length - 1][0]), Y(ymin)); ctx.lineTo(X(p[0][0]), Y(ymin)); ctx.closePath(); ctx.globalAlpha = 0.18; ctx.fillStyle = s.color; ctx.fill(); ctx.globalAlpha = 1; }
      if (s.dots) { ctx.fillStyle = s.color; p.forEach(([x, y]) => { ctx.beginPath(); ctx.arc(X(x), Y(y), 3, 0, 7); ctx.fill(); }); }
    });
    if (o.markers) o.markers.forEach((m) => { ctx.strokeStyle = m.color || fg; ctx.setLineDash([4, 3]); ctx.beginPath(); ctx.moveTo(X(m.x), mt); ctx.lineTo(X(m.x), H - mb); ctx.stroke(); ctx.setLineDash([]); if (m.label) { ctx.fillStyle = m.color || fg; ctx.textAlign = 'left'; ctx.fillText(m.label, X(m.x) + 4, mt + 10); } });
    let lx = ml + 8;
    ctx.textAlign = 'left';
    o.series.forEach((s) => { if (!s.label) return; ctx.fillStyle = s.color; ctx.fillRect(lx, mt + 2, 10, 3); ctx.fillStyle = fg; ctx.fillText(s.label, lx + 14, mt + 8); lx += ctx.measureText(s.label).width + 30; });
    canvas._chart = { X, Y, xmin, xmax, W, H, ml, mr };
  };
  U.barChart = function (canvas, o) {
    const W = o.width || 420, H = o.height || 180, ml = 36, mb = 26, mt = 10;
    const ctx = U.prepCanvas(canvas, W, H);
    ctx.clearRect(0, 0, W, H);
    const fg = U.cssVar('--muted'), acc = o.color || U.cssVar('--accent');
    const max = Math.max(...o.data) || 1, bw = (W - ml - 8) / o.data.length;
    ctx.font = '11px system-ui, sans-serif'; ctx.fillStyle = fg;
    ctx.textAlign = 'right'; ctx.fillText(max.toFixed(1), ml - 4, mt + 8); ctx.fillText((o.ymin || 0).toFixed(1), ml - 4, H - mb);
    o.data.forEach((v, i) => {
      const hh = ((v - (o.ymin || 0)) / (max - (o.ymin || 0) || 1)) * (H - mt - mb);
      ctx.fillStyle = o.highlight === i ? U.cssVar('--sev2') : acc;
      ctx.fillRect(ml + i * bw + 3, H - mb - hh, bw - 6, hh);
      ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.fillText(o.labels ? o.labels[i] : i, ml + i * bw + bw / 2, H - mb + 14);
    });
    if (o.xLabel) { ctx.textAlign = 'center'; ctx.fillText(o.xLabel, ml + (W - ml) / 2, H - 2); }
  };

  /** Parse "YYYY:MM:DD HH:MM:SS" EXIF dates (no timezone) → {y,mo,d,h,mi,s} */
  FX.parseExifDate = function (s) {
    const m = /^(\d{4})[:\-](\d{2})[:\-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(String(s || ''));
    if (!m) return null;
    const o = { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +m[6] };
    if (!o.y || o.mo < 1 || o.mo > 12 || o.d < 1 || o.d > 31) return null;
    o.ms = Date.UTC(o.y, o.mo - 1, o.d, o.h, o.mi, o.s);
    return o;
  };
})(typeof window !== 'undefined' ? window : globalThis);
