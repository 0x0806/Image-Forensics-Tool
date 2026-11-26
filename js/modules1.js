/* Image Forensics Tool – analysis modules, part 1: core, metadata, histogram, ELA, steganography, compression */
(function (g) {
  'use strict';
  const FX = g.FX, U = FX.ui, h = FX.h;

  /* ================= shared state ================= */
  const S = (FX.S = {
    items: [], cur: null, prnuRefs: [],
    params: { ela: { q: 90, scale: 0, mode: 'gray', mark: true }, hist: { r: 1, g: 1, b: 1, l: 0, log: 0 }, cm: { block: 8, sim: 0.95 }, stego: { ch: 'gray', bit: 0 } },
    settings: { cropMax: 2560, scaledMax: 1024, autoRun: true, theme: 'auto' },
  });
  FX.modules = [];
  const def = (m) => { FX.modules.push(m); return m; };
  FX.byKey = (k) => FX.modules.find((m) => m.key === k);

  /* ================= pixel access ================= */
  FX.getNative = function (it, cap) {
    cap = cap || S.settings.cropMax;
    const key = 'n' + cap;
    if (it.cache[key]) return it.cache[key];
    const W = it.w, H = it.h, cw = Math.min(W, cap), ch = Math.min(H, cap);
    const ox = ((W - cw) >> 1) & ~7, oy = ((H - ch) >> 1) & ~7;
    const img = it.canvas.getContext('2d', { willReadFrequently: true }).getImageData(ox, oy, cw, ch);
    return (it.cache[key] = { img, ox, oy, fullW: W, fullH: H, cropped: cw < W || ch < H });
  };
  FX.getScaled = function (it, maxDim) {
    const key = 's' + maxDim;
    if (it.cache[key]) return it.cache[key];
    const sc = Math.min(1, maxDim / Math.max(it.w, it.h)), w = Math.max(1, Math.round(it.w * sc)), hh = Math.max(1, Math.round(it.h * sc));
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(it.canvas, 0, 0, w, hh);
    return (it.cache[key] = { img: x.getImageData(0, 0, w, hh), scale: sc, w, h: hh, canvas: c });
  };
  /** Luma of the whole image, box-downscaled by an integer factor f, read in strips to bound memory. */
  FX.grayBoxDown = function (it, f) {
    const W = it.w, H = it.h, nw = Math.floor(W / f), nh = Math.floor(H / f), out = new Float32Array(nw * nh), k = 1 / (f * f);
    const ctx = it.canvas.getContext('2d', { willReadFrequently: true }), rowsPer = Math.max(1, Math.floor(1048576 / Math.max(1, W * f))) * f;
    for (let y0 = 0; y0 < nh * f; y0 += rowsPer) {
      const hh = Math.min(rowsPer, nh * f - y0), d = ctx.getImageData(0, y0, W, hh).data;
      for (let yy = 0; yy < hh; yy++) {
        const oy = ((y0 + yy) / f) | 0, r = yy * W * 4;
        for (let x = 0; x < nw * f; x++) { const j = r + x * 4; out[oy * nw + ((x / f) | 0)] += (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) * k; }
      }
    }
    return { plane: out, w: nw, h: nh };
  };
  FX.imgToCanvas = (img) => U.toCanvas(img, img.width, img.height);
  FX.flatten = function (img) {
    const out = new ImageData(img.width, img.height), d = img.data, o = out.data;
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3] / 255;
      o[i] = d[i] * a + 255 * (1 - a); o[i + 1] = d[i + 1] * a + 255 * (1 - a); o[i + 2] = d[i + 2] * a + 255 * (1 - a); o[i + 3] = 255;
    }
    return out;
  };
  FX.recompressJPEG = async function (img, q) {
    const src = FX.imgToCanvas(img);
    const flat = document.createElement('canvas'); flat.width = img.width; flat.height = img.height;
    const fx = flat.getContext('2d'); fx.fillStyle = '#fff'; fx.fillRect(0, 0, flat.width, flat.height); fx.drawImage(src, 0, 0);
    const blob = await new Promise((r) => flat.toBlob(r, 'image/jpeg', q / 100));
    if (!blob) throw new Error('Browser could not encode JPEG');
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const cx = c.getContext('2d', { willReadFrequently: true }); cx.drawImage(bmp, 0, 0); bmp.close && bmp.close();
    return { img: cx.getImageData(0, 0, c.width, c.height), bytes: blob.size, flat: fx.getImageData(0, 0, flat.width, flat.height) };
  };
  const finish = (findings, ok, data) => {
    const sev = findings.reduce((m, f) => Math.max(m, f.sev), 0);
    const top = findings.slice().sort((a, b) => b.sev - a.sev)[0];
    return { sev, summary: top ? top.text : ok, findings, data: data || {} };
  };
  FX.finish = finish;
  FX.ensure = async function (it, key) {
    if (!it.res[key]) await FX.runModule(FX.byKey(key), it);
    return it.res[key];
  };
  const nativeNote = (n) => (n.cropped ? h('p', { class: 'note' }, `ℹ Analysed the central ${n.img.width}×${n.img.height} px region at native resolution (image is ${n.fullW}×${n.fullH}). Change the limit in Settings.`) : null);

  /* ================= METADATA ================= */
  const EDIT_RE = /photoshop|lightroom|gimp|paint\.net|affinity|pixelmator|snapseed|picsart|canva|capture one|darktable|luminar|facetune|faceapp|meitu|fireworks|imagemagick|irfanview|xnview|acdsee|pixlr|fotor|vsco|polarr|apple photos|windows photo|microsoft photos/i;
  const rawTag = (info, name) => { if (!info.exif) return undefined; for (const k in info.exif.sections) { const t = info.exif.sections[k].find((x) => x.name === name); if (t) return t.value; } return undefined; };
  const first = (v) => (Array.isArray(v) ? v[0] : v);

  async function thumbnailCheck(it) {
    const t = (it.info.exif && it.info.exif.thumbnail) || (it.info.psd && it.info.psd.thumbnail);
    if (!t || it.noPixels) return null;
    try {
      const bmp = await createImageBitmap(new Blob([new Uint8Array(it.buf, t.offset, t.length)], { type: 'image/jpeg' }));
      const tw = bmp.width, th = bmp.height;
      const sm = FX.getScaled(it, 256);
      const mg = FX.toGray(sm.img);
      const mainHash = FX.hashes(mg, sm.w, sm.h).pHash;
      let best = 64;
      for (let rot = 0; rot < 4; rot++) {
        const sw = rot % 2 ? th : tw, sh = rot % 2 ? tw : th;
        const c = document.createElement('canvas'); c.width = sw; c.height = sh;
        const x = c.getContext('2d', { willReadFrequently: true });
        x.translate(sw / 2, sh / 2); x.rotate((rot * Math.PI) / 2); x.drawImage(bmp, -tw / 2, -th / 2);
        const id = x.getImageData(0, 0, sw, sh);
        best = Math.min(best, FX.hamming(FX.hashes(FX.toGray(id), sw, sh).pHash, mainHash));
      }
      const ta = tw / th, ma = it.w / it.h;
      const aspectOk = Math.abs(ta - ma) / ma < 0.04 || Math.abs(1 / ta - ma) / ma < 0.04;
      bmp.close && bmp.close();
      return { tw, th, distance: best, aspectOk };
    } catch (e) { return { error: e.message }; }
  }

  def({
    key: 'metadata', title: 'Metadata & File Structure', icon: '🧾', weight: 0.9, hard: true, auto: true, pixels: false,
    desc: 'Real EXIF/XMP/ICC parsing, container structure, hidden trailing data, editing-software and AI-provenance traces.',
    async run(it) {
      const info = it.info, f = [];
      const exif = info.exif;
      for (const w of info.warnings) f.push({ sev: /truncat|extends past|No End|No IEND|No GIF/i.test(w) ? 1 : 2, text: w });
      if (it.noPixels) f.push({ sev: 0, text: `Pixels could not be decoded: ${it.decodeError} Only structure, metadata and hashes were analysed.` });
      if (it.dec && it.dec.preview) f.push({ sev: 0, text: `Pixel tests use the embedded preview (${it.w}×${it.h}, ${it.dec.codec}), not the full-resolution main image data.` });
      if (it.dec && it.dec.partial) f.push({ sev: 1, text: 'Image could only be partially decoded (damaged or truncated file).' });
      if (it.dec && it.dec.note && !it.dec.preview && !it.dec.partial) f.push({ sev: 0, text: it.dec.note });
      if (info.raw) f.push({ sev: 0, text: `Camera RAW container: ${info.raw}.` });
      if (info.svg) {
        const sv = info.svg;
        if (sv.script || sv.handlers || sv.foreign) f.push({ sev: 2, text: `SVG contains active content (${[sv.script && '<script>', sv.handlers && sv.handlers + ' event handler(s)', sv.foreign && '<foreignObject>'].filter(Boolean).join(', ')}). It can run code when opened directly in a browser – a common phishing/XSS vector. (Not executed here.)` });
        if (sv.external) f.push({ sev: 1, text: `SVG references ${sv.external} external or javascript: URL(s) – opening it can contact other servers.` });
        if (sv.embeddedImages) f.push({ sev: 0, text: `SVG embeds ${sv.embeddedImages} raster image(s) as data URLs.` });
      }
      if (info.psd && info.psd.layers) f.push({ sev: 0, text: `Photoshop document with ${info.psd.layers} layer(s) – the file itself is an editing project; the analysed pixels are the merged composite.` });
      if (info.trailing && info.trailing.length > 0) {
        const kind = info.trailing.kind;
        if (info.trailing.benign) f.push({ sev: 0, text: `${FX.fmtBytes(info.trailing.length)} after the image end marker: ${info.trailing.benign}.` });
        else if (info.trailing.length <= 16 && /^[\x00\s]*$/.test(FX.ascii(new Uint8Array(it.buf), info.trailing.offset, info.trailing.length))) f.push({ sev: 0, text: `${info.trailing.length} padding byte(s) after the end marker (harmless).` });
        else {
          const hard = /archive|executable|image|PDF|GZIP|video/.test(kind);
          f.push({ sev: hard ? 3 : info.trailing.length > 32 ? 2 : 1, text: `${FX.fmtBytes(info.trailing.length)} of data appended after the image end marker (${kind}). Hidden/embedded payloads are commonly stored this way.` });
        }
      }
      for (const ind of info.indicators) {
        if (ind.kind === 'ai') f.push({ sev: 3, text: `AI-generation marker found in the file: ${ind.label}.` });
        else if (ind.kind === 'edit') f.push({ sev: 1, text: `Editing software trace: ${ind.label}.` });
        else if (ind.kind === 'provenance') f.push({ sev: 0, text: `${ind.label} present – verify its signature with an official C2PA validator.` });
      }
      if (!exif) {
        if (info.format === 'JPEG') f.push({ sev: 0, text: 'No EXIF block – metadata was stripped (social media, messaging apps, privacy tools or editors) or never existed. Not evidence of editing on its own.' });
      } else {
        const sw = String(exif.flat.Software || ''), tools = EDIT_RE.exec(sw);
        if (tools && !info.indicators.some((i) => i.kind === 'edit' && i.label.toLowerCase().includes(tools[0].toLowerCase()))) f.push({ sev: 1, text: `EXIF Software tag names an editor: "${sw}".` });
        const dto = FX.parseExifDate(exif.flat.DateTimeOriginal), dt = FX.parseExifDate(exif.flat.DateTime), dtd = FX.parseExifDate(exif.flat.DateTimeDigitized);
        if (dto && dt && Math.abs(dt.ms - dto.ms) > 60000) f.push({ sev: 1, text: `Modified after capture: DateTime (${exif.flat.DateTime}) differs from DateTimeOriginal (${exif.flat.DateTimeOriginal}).` });
        if (dto && dtd && Math.abs(dtd.ms - dto.ms) > 60000) f.push({ sev: 1, text: 'DateTimeDigitized and DateTimeOriginal differ.' });
        if (dto && dto.ms > Date.now() + 864e5) f.push({ sev: 2, text: `Capture date ${exif.flat.DateTimeOriginal} is in the future.` });
        const px = first(rawTag(info, 'PixelXDimension')), py = first(rawTag(info, 'PixelYDimension'));
        if (px && py && it.w && !it.dec?.preview && !((px === it.w && py === it.h) || (px === it.h && py === it.w))) f.push({ sev: 2, text: `EXIF pixel dimensions (${px}×${py}) do not match the real image size (${it.w}×${it.h}) – resized or cropped after capture.` });
        const make = exif.flat.Make;
        if (make && info.format === 'JPEG' && info.qualityInfo && info.qualityInfo.luma && info.qualityInfo.luma.exact && !info.jpeg.photoshop)
          f.push({ sev: 1, text: `Camera EXIF (${make}) but the JPEG uses standard libjpeg (IJG) quantisation tables at quality ${info.qualityInfo.luma.quality}. Camera files normally use vendor tables – the image was probably re-saved by software.` });
        const th = await thumbnailCheck(it);
        it.d.thumb = th;
        if (th && !th.error && (!th.aspectOk || th.distance > 18)) f.push({ sev: 2, text: `Embedded EXIF thumbnail does not match the main image (${th.aspectOk ? '' : 'aspect ratio differs, '}perceptual distance ${th.distance}/64). The picture was edited but the thumbnail was not regenerated.` });
        if (exif.gps) f.push({ sev: 0, text: `GPS location embedded: ${exif.gps.lat.toFixed(5)}, ${exif.gps.lon.toFixed(5)} (privacy-sensitive).` });
        if (!exif.flat.Make && !exif.flat.Model && !dto && info.format === 'JPEG') f.push({ sev: 0, text: 'EXIF block exists but has no camera make/model or capture time.' });
      }
      if (info.xmpSummary && info.xmpSummary.DerivedFrom) f.push({ sev: 1, text: 'XMP says this file was derived from another document (editing history).' });
      if (info.png && info.png.text.some((t) => /^(parameters|prompt|workflow|Dream|sd-metadata|Comment)$/i.test(t.keyword) && /steps|sampler|seed|cfg|prompt/i.test(t.text))) f.push({ sev: 3, text: 'PNG text chunks contain generation parameters (prompt / sampler / seed) typical of AI image generators.' });
      if (info.jpeg && info.jpeg.comments.some((c) => /steps:|sampler|stable diffusion|midjourney/i.test(c))) f.push({ sev: 3, text: 'JPEG comment contains AI generation parameters.' });
      return finish(f, 'No structural or metadata anomalies found.', { hasExif: !!exif, gps: exif && exif.gps, software: exif && exif.flat.Software });
    },
    render(it, root) {
      const info = it.info, r = it.res.metadata, exif = info.exif, nodes = [];
      nodes.push(U.card('Findings', U.findings(r.findings, 'No structural or metadata anomalies found.')));
      const j = info.jpeg, p = info.png;
      nodes.push(U.card('File', U.kv([
        ['Name', it.file.name], ['Real format', info.format + (info.declaredType ? ` (declared ${info.declaredType})` : '')],
        ['Size', `${FX.fmtBytes(info.size)} (${info.size.toLocaleString()} bytes)`], ['Dimensions', it.noPixels ? 'not decodable' : `${it.w} × ${it.h} px · ${(it.w * it.h / 1e6).toFixed(2)} MP`],
        info.raw && ['RAW container', info.raw], it.dec && ['Decoded with', it.dec.codec], it.noPixels && ['Decode error', it.decodeError],
        info.psd && ['Photoshop', `${info.psd.width}×${info.psd.height}, ${info.psd.channels} channel(s), ${info.psd.depth}-bit, mode ${info.psd.mode}${info.psd.layers ? ', ' + info.psd.layers + ' layer(s)' : ''}, ${info.psd.resources.length} image resources`],
        info.svg && ['SVG', `${info.svg.width || '?'}×${info.svg.height || '?'}${info.svg.viewBox ? ' · viewBox ' + info.svg.viewBox : ''} · script: ${info.svg.script ? 'YES' : 'no'} · event handlers: ${info.svg.handlers}`],
        info.ico && ['Icon entries', `${info.ico.entries}: ${info.ico.sizes.join(', ')}`], info.tga && ['TGA', `type ${info.tga.type}, ${info.tga.bpp}-bit${info.tga.software ? ' · ' + info.tga.software : ''}${info.tga.id ? ' · id "' + info.tga.id + '"' : ''}`],
        info.pnm && info.pnm.comments.length && ['PNM comments', info.pnm.comments.join(' | ')], info.hdrHeader && ['HDR header', info.hdrHeader.replace(/\n/g, ' | ')], info.exrAttrs && ['EXR attributes', info.exrAttrs.join(', ')],
        ['Last modified (filesystem)', new Date(it.file.lastModified).toLocaleString()],
        ['MD5', it.hashes.md5, { copy: true, mono: true }], ['SHA-256', it.hashes.sha256, { copy: true, mono: true }],
        j && ['JPEG type', `${j.progressive ? 'Progressive' : 'Baseline'} · ${j.sof ? j.sof.precision + '-bit · ' + j.sof.subsampling : ''} · ${j.scans} scan(s)${j.restart ? ' · restart interval ' + j.restart : ''}`],
        j && j.jfif && ['JFIF', `v${j.jfif.version}, density ${j.jfif.xd}×${j.jfif.yd}`], j && j.adobe && ['Adobe marker', `transform ${j.adobe.transform}`],
        j && ['App segments', [...new Set(j.appMarkers)].join(', ') + (j.mpf ? ' (multi-picture)' : '') + (j.photoshop ? ' · Photoshop resources' : '') + (j.jumbf ? ' · JUMBF/C2PA' : '')],
        p && p.ihdr && ['PNG header', `${p.ihdr.width}×${p.ihdr.height}, ${p.ihdr.depth}-bit, colour type ${p.ihdr.colorType}${p.ihdr.interlace ? ', interlaced' : ''}${p.animated ? ', animated' : ''}`],
        p && p.time && ['PNG tIME', p.time], info.gif && ['GIF', `${info.gif.version}, ${info.gif.frames} frame(s)`],
        info.webp && ['WebP', `${info.webp.lossless ? 'lossless' : 'lossy'}${info.webp.animated ? ', animated' : ''}`],
        info.icc && ['ICC profile', info.icc.description || info.icc.name || `${info.icc.colorSpace || ''} ${info.icc.class || ''}`.trim()],
      ])));
      if (exif) {
        const g = exif.gps;
        const secs = Object.keys(exif.sections).filter((k) => exif.sections[k].length);
        const filter = h('input', { type: 'search', placeholder: 'Filter tags…', 'aria-label': 'Filter EXIF tags' });
        const tableHost = h('div');
        const build = () => {
          const q = filter.value.toLowerCase();
          tableHost.replaceChildren(...secs.map((s) => {
            const rows = exif.sections[s].filter((t) => !q || t.name.toLowerCase().includes(q) || t.display.toLowerCase().includes(q));
            if (!rows.length) return null;
            return h('div', { class: 'exif-sec' }, h('h4', { text: { IFD0: 'Main image (IFD0)', Exif: 'Exif', GPS: 'GPS', Interop: 'Interoperability', IFD1: 'Thumbnail (IFD1)' }[s] || s }),
              U.table(['Tag', 'Value', 'ID'], rows.map((t) => [t.name, t.display.length > 300 ? t.display.slice(0, 300) + '…' : t.display, '0x' + t.tag.toString(16).padStart(4, '0')])));
          }));
        };
        filter.addEventListener('input', build); build();
        nodes.push(U.card(`EXIF (${exif.tagCount} tags · ${exif.byteOrder})`, [h('div', { class: 'toolbar' }, filter), tableHost,
          exif.makerNote ? h('p', { class: 'note' }, 'ℹ A vendor MakerNote exists (' + FX.fmtBytes(exif.makerNote.size) + '); its proprietary content is not decoded.') : null], { class: 'wide' }));
        if (g) nodes.push(U.card('GPS', [U.kv([['Latitude', g.lat.toFixed(6)], ['Longitude', g.lon.toFixed(6)], g.alt !== undefined && ['Altitude', g.alt.toFixed(1) + ' m'], g.date && ['GPS date', g.date], g.time && ['GPS time (UTC)', g.time.map((x) => String(x).padStart(2, '0')).join(':')], g.direction !== undefined && ['Camera heading', g.direction.toFixed(0) + '°']]),
          h('p', null, h('a', { href: `https://www.openstreetmap.org/?mlat=${g.lat}&mlon=${g.lon}#map=15/${g.lat}/${g.lon}`, target: '_blank', rel: 'noopener noreferrer' }, 'Open in OpenStreetMap ↗'), ' · see the Geolocation tab for sun/weather checks.')]));
        const th = it.d.thumb;
        if (th) nodes.push(U.card('EXIF thumbnail', th.error ? h('p', { class: 'muted' }, 'Could not decode: ' + th.error) : U.kv([['Thumbnail size', `${th.tw}×${th.th}`], ['Aspect matches image', th.aspectOk ? 'yes' : 'NO'], ['Perceptual distance', th.distance + ' / 64 bits']])));
      } else nodes.push(U.card('EXIF', h('p', { class: 'muted' }, 'No EXIF metadata present.')));
      if (info.xmp || info.xmpSummary) nodes.push(U.card('XMP', [info.xmpSummary && Object.keys(info.xmpSummary).length ? U.kv(Object.entries(info.xmpSummary).map(([k, v]) => [k, v])) : null,
        info.xmp ? U.collapsible('Raw XMP packet (' + info.xmp.length + ' chars)', h('pre', { class: 'code', text: info.xmp.slice(0, 20000) })) : null]));
      if (p) {
        if (p.text.length) nodes.push(U.card('PNG text chunks', U.table(['Keyword', 'Text'], p.text.map((t) => [t.keyword, t.text.length > 400 ? t.text.slice(0, 400) + '…' : t.text]))));
        nodes.push(U.card('PNG chunks', U.collapsible(`${p.chunks.length} chunks · ${p.idat} IDAT`, U.table(['Type', 'Length', 'Offset', 'CRC'], p.chunks.map((c) => [c.type, c.length, c.offset, c.crcOk ? 'ok' : h('b', { class: 'bad', text: 'BAD' })])))));
      }
      if (j) {
        nodes.push(U.card('JPEG segments', U.collapsible(`${j.segments.length} segments`, U.table(['Marker', 'Offset', 'Length'], j.segments.map((s) => ['FF' + s.marker.toString(16).toUpperCase(), s.offset, s.length])))));
        if (j.comments.length) nodes.push(U.card('JPEG comments', j.comments.map((c) => h('pre', { class: 'code', text: c.slice(0, 2000) }))));
      }
      if (info.indicators.length) nodes.push(U.card('Embedded software / provenance strings', U.table(['Type', 'Marker', 'Offset', 'Context'], info.indicators.map((i) => [i.kind, i.label, i.offset, h('code', { text: i.context })]))));
      if (info.trailing && info.trailing.length) nodes.push(U.card('Data after end of image', [U.kv([['Offset', info.trailing.offset], ['Length', FX.fmtBytes(info.trailing.length)], ['Detected as', info.trailing.kind]]), h('pre', { class: 'code', text: info.trailing.preview })]));
      nodes.push(U.card('File header (hex)', h('pre', { class: 'code', text: FX.hexdump(new Uint8Array(it.buf), 0, 192) })));
      root.append(h('div', { class: 'grid' }, nodes));
    },
  });

  /* ================= HISTOGRAM ================= */
  function drawHist(canvas, H, P) {
    const W = 700, Hh = 280, ml = 44, mb = 24, mt = 8, mr = 8;
    const ctx = U.prepCanvas(canvas, W, Hh);
    ctx.clearRect(0, 0, W, Hh);
    const val = (x) => (P.log ? Math.log10(x + 1) : x);
    const chans = [['r', '#ef4444'], ['g', '#22c55e'], ['b', '#3b82f6'], ['l', U.cssVar('--text')]].filter(([k]) => P[k]);
    let max = 1;
    chans.forEach(([k]) => { for (let i = 0; i < 256; i++) max = Math.max(max, val(H[k][i])); });
    const fg = U.cssVar('--muted'), grid = U.cssVar('--border');
    ctx.font = '11px system-ui'; ctx.fillStyle = fg; ctx.strokeStyle = grid;
    for (let i = 0; i <= 4; i++) { const y = mt + (i / 4) * (Hh - mt - mb); ctx.beginPath(); ctx.moveTo(ml, y); ctx.lineTo(W - mr, y); ctx.stroke(); }
    for (const t of [0, 64, 128, 192, 255]) { const x = ml + (t / 255) * (W - ml - mr); ctx.textAlign = 'center'; ctx.fillText(t, x, Hh - 8); }
    ctx.textAlign = 'right'; ctx.fillText(P.log ? '10^' + max.toFixed(1) : max >= 1000 ? (max / 1000).toFixed(0) + 'k' : max, ml - 6, mt + 10);
    chans.forEach(([k, col]) => {
      ctx.beginPath();
      for (let i = 0; i < 256; i++) { const x = ml + (i / 255) * (W - ml - mr), y = mt + (1 - val(H[k][i]) / max) * (Hh - mt - mb); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.strokeStyle = col; ctx.lineWidth = 1.4; ctx.stroke();
      ctx.lineTo(W - mr, Hh - mb); ctx.lineTo(ml, Hh - mb); ctx.closePath(); ctx.globalAlpha = 0.14; ctx.fillStyle = col; ctx.fill(); ctx.globalAlpha = 1;
    });
    canvas._geo = { ml, mr, W };
  }
  def({
    key: 'histogram', title: 'Histogram & Tonal Statistics', icon: '📈', weight: 0.25, auto: true,
    desc: 'Channel histograms, moments, clipping and comb (gap) detection that reveals levels/curves/contrast edits.',
    async run(it) {
      const n = FX.getNative(it, 4096);
      const r = FX.histogramAnalysis(n.img);
      it.d.histogram = r;
      return finish(r.findings, 'Tonal distribution looks natural.', { stats: r.stats, uniqueColors: r.uniqueColors, gapAvg: r.gapAvg });
    },
    render(it, root) {
      const r = it.d.histogram, P = S.params.hist;
      const canvas = h('canvas', { class: 'chart' });
      const tip = h('div', { class: 'tip muted', text: 'Hover the chart to read bin values.' });
      const redraw = () => drawHist(canvas, r.hist, P);
      const tg = (k, label, color) => { const cb = h('input', { type: 'checkbox', checked: !!P[k] }); cb.addEventListener('change', () => { P[k] = cb.checked ? 1 : 0; redraw(); }); return h('label', { class: 'chk' }, cb, h('span', { class: 'dot', style: { background: color } }), label); };
      const controls = h('div', { class: 'toolbar' }, tg('r', 'Red', '#ef4444'), tg('g', 'Green', '#22c55e'), tg('b', 'Blue', '#3b82f6'), tg('l', 'Luminance', 'var(--text)'), tg('log', 'Log scale', 'var(--muted)'));
      canvas.addEventListener('pointermove', (e) => {
        const b = canvas.getBoundingClientRect(), g_ = canvas._geo; if (!g_) return;
        const x = ((e.clientX - b.left) / b.width) * g_.W, bin = FX.clamp(Math.round(((x - g_.ml) / (g_.W - g_.ml - g_.mr)) * 255), 0, 255);
        tip.textContent = `Level ${bin} — R ${r.hist.r[bin]} · G ${r.hist.g[bin]} · B ${r.hist.b[bin]} · L ${r.hist.l[bin]}`;
      });
      redraw();
      const st = r.stats, f = (v, d) => v.toFixed(d === undefined ? 2 : d);
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(r.findings, 'Tonal distribution looks natural.')),
        U.card('Histogram', [controls, canvas, tip], { class: 'wide' }),
        U.card('Statistics', U.table(['', 'Red', 'Green', 'Blue', 'Luma'], [
          ['Mean', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].mean))], ['Median', ...['r', 'g', 'b', 'l'].map((k) => st[k].median)], ['Std dev', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].std))],
          ['Skewness', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].skew))], ['Excess kurtosis', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].kurt))],
          ['Min / Max', ...['r', 'g', 'b', 'l'].map((k) => st[k].min + ' / ' + st[k].max)], ['Clipped black %', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].clipLow))], ['Clipped white %', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].clipHigh))],
          ['Empty levels in range %', ...['r', 'g', 'b', 'l'].map((k) => f(st[k].gapRatio * 100, 1))],
        ])),
        U.card('Colour census', U.kv([['Unique colours', r.uniqueColors.toLocaleString() + (r.sampled ? ' (sampled)' : '')], ['Pixels analysed', r.pixels.toLocaleString()]]))));
    },
  });

  /* ================= ELA ================= */
  def({
    key: 'ela', title: 'Error Level Analysis', icon: '⚡', weight: 0.45, auto: true,
    desc: 'Re-compresses the image as JPEG and amplifies the difference. Regions edited at a different compression history stand out. Best on JPEGs.',
    async run(it) {
      const P = S.params.ela, n = FX.getNative(it);
      const rc = await FX.recompressJPEG(n.img, P.q);
      const base = rc.flat;
      const r = FX.elaCompute(base, rc.img);
      // ELA compares JPEG error levels: on a file that is not JPEG and shows no trace of earlier JPEG compression,
      // differences only reflect content, so findings are reported as notes and not used as splicing evidence
      const g0 = FX.toGray(n.img), noJpegHistory = it.info.format !== 'JPEG' && !FX.isLossy(it.info) && !FX.blockiness(g0, n.img.width, n.img.height).present;
      it.d.ela = { r, base, native: n, q: P.q, bytes: rc.bytes, capped: noJpegHistory };
      const f = [];
      // only a LOCALISED group of high-error tiles is evidence; error that is uneven everywhere is a property of the content
      if (r.outlierFrac > 0.12) f.push({ sev: 0, text: `Error level varies strongly across large parts of the image (${(r.outlierFrac * 100).toFixed(0)}% of tiles) – typical of screenshots, graphics, text or mixed content; not localised evidence.` });
      else if (r.cluster >= 6) f.push({ sev: 2, text: `A connected area of ${r.cluster} tiles shows error levels far above comparable texture elsewhere – a region with a different compression history, e.g. pasted or retouched.` });
      else if (r.cluster >= 3) f.push({ sev: 1, text: `${r.cluster} neighbouring tiles have unusually high error level compared with the rest of the image.` });
      if (noJpegHistory) f.forEach((x) => { if (x.sev) { x.sev = 0; x.text += ' (This file has no JPEG history, so ELA differences reflect content, not editing.)'; } });
      if (it.info.format !== 'JPEG') f.push({ sev: 0, text: `ELA is designed for JPEG files; this ${it.info.format} only reveals prior JPEG history, if any.` });
      return finish(f, 'Error levels are uniform across the image.', { quality: P.q, mean: r.mean, std: r.std, p99: r.p99, outlierTiles: r.outliers.length, largestCluster: r.cluster });
    },
    controls(it, rerun) {
      const P = S.params.ela;
      const q = U.slider('JPEG quality', 50, 100, 1, P.q, null, (v) => v + '%');
      q.input.addEventListener('change', () => { P.q = +q.input.value; rerun(); });
      return h('div', { class: 'toolbar' }, q.el);
    },
    render(it, root) {
      const P = S.params.ela, d = it.d.ela, r = d.r;
      const view = h('div'), meta = h('div');
      const draw = () => {
        const auto = Math.max(1, Math.min(60, 255 / Math.max(r.p99 * 1.6, 4)));
        const scale = P.scale || auto;
        const rgba = FX.elaRender(r.mag, r.w, r.h, scale, P.mode);
        const cEla = U.toCanvas(new ImageData(rgba, r.w, r.h), r.w, r.h);
        if (P.mark) {
          const x = cEla.getContext('2d'); x.strokeStyle = '#ff2d55'; x.lineWidth = Math.max(2, r.w / 400);
          r.outliers.forEach((o) => x.strokeRect(o.tx * r.tile, o.ty * r.tile, r.tile, r.tile));
          x.strokeStyle = '#ffe600'; r.clusterTiles.forEach(([tx, ty]) => x.strokeRect(tx * r.tile + 3, ty * r.tile + 3, r.tile - 6, r.tile - 6));
        }
        view.replaceChildren(U.overlay(FX.imgToCanvas(d.base), cEla, 'Original ⟷ ELA (drag to wipe)', { mode: 'wipe', value: 0 }));
        sc.textContent = scale.toFixed(1) + '×';
      };
      const sc = h('output');
      const scale = U.slider('Amplification', 0, 60, 1, P.scale, (v) => { P.scale = v; draw(); }, (v) => (v ? v + '×' : 'auto'));
      const mode = U.select('Palette', [['gray', 'Grayscale'], ['heat', 'Heat map']], P.mode, (v) => { P.mode = v; draw(); });
      const mark = h('input', { type: 'checkbox', checked: !!P.mark }); mark.addEventListener('change', () => { P.mark = mark.checked; draw(); });
      meta.append(U.kv([['Re-save quality', d.q + '%'], ['Re-saved size', FX.fmtBytes(d.bytes)], ['Mean error', r.mean.toFixed(2)], ['Std dev', r.std.toFixed(2)], ['99th percentile', r.p99.toFixed(1)], ['Max', r.max.toFixed(0)],
        ['Tile size', r.tile + ' px'], ['Outlier tiles', r.outliers.length + ' / ' + r.gw * r.gh], ['Largest connected group', r.cluster + ' tiles']]));
      draw();
      root.append(h('div', { class: 'grid' }, U.card('Findings', U.findings(it.res.ela.findings, 'Error levels are uniform across the image.')),
        U.card('ELA viewer', [h('div', { class: 'toolbar' }, scale.el, mode.el, h('label', { class: 'chk' }, mark, 'Outline suspicious tiles')), nativeNote(d.native), view], { class: 'wide' }),
        U.card('Statistics', meta),
        U.card('How to read this', h('div', { class: 'prose' }, h('p', null, 'Uniformly edited or untouched areas converge to a similar error level. A pasted or retouched region saved with a different history typically stays brighter or darker than its surroundings. High-contrast edges and noise always glow – look for flat areas that glow, or textured areas that are unusually dark.'),
          h('p', null, 'ELA is circumstantial: resaving, resizing and screenshots can create false signals. Combine with the other tests.')))));
    },
  });

  /* ================= STEGANOGRAPHY ================= */
  def({
    key: 'stego', title: 'Steganography Detection', icon: '🔐', weight: 0.8, hard: true, auto: true,
    desc: 'Chi-square pairs-of-values, RS analysis, LSB payload extraction and bit-plane inspection on native pixels.',
    async run(it) {
      const n = FX.getNative(it, 4096);
      await FX.tick();
      const r = FX.stegoAnalysis(n.img);
      it.d.stego = { r, native: n };
      const lossy = FX.isLossy(it.info);
      // LSB statistics are meaningless after lossy compression: keep them as notes, but a real file signature still counts
      const f = r.findings.map((x) => (lossy && !/signature|printable/.test(x.text) ? { sev: 0, text: x.text + ' (Not meaningful for a lossy file – shown for completeness.)' } : x));
      if (lossy) f.push({ sev: 0, text: `${it.info.format} is lossy, so pixel LSBs carry no embedded data; DCT-domain tools (F5, OutGuess, jsteg, Steghide) are not covered by these tests.` });
      if (!r.enough) f.push({ sev: 0, text: 'Image is too small for reliable χ² / RS statistics.' });
      return finish(f, 'No LSB embedding signatures found.', { rsMax: r.rsMax, channels: r.channels.map((c) => ({ name: c.name, onesRatio: c.onesRatio, rs: c.rsEstimate, chiP: c.chiFull.p })), extract: { likelyHidden: r.extract.likelyHidden, magic: r.extract.magicType } });
    },
    render(it, root) {
      const { r, native } = it.d.stego, P = S.params.stego;
      const ch = r.channels;
      const chart = h('canvas', { class: 'chart' });
      U.lineChart(chart, { width: 640, height: 240, ymin: 0, ymax: 1, xmin: 10, xmax: 100, xLabel: '% of image scanned (raster order)', yLabel: 'p-value',
        series: ch.map((c, i) => ({ label: c.name, color: ['#ef4444', '#22c55e', '#3b82f6'][i], data: c.chiProgress.map((q) => [q.frac * 100, isNaN(q.p) ? 0 : q.p]), dots: true })), xFmt: (v) => Math.round(v) + '%' });
      const planeHost = h('div');
      const drawPlane = () => {
        const ch_ = P.ch === 'gray' ? 'gray' : +P.ch;
        const rgba = FX.bitPlane(native.img, ch_, P.bit);
        planeHost.replaceChildren(U.figure(U.toCanvas(new ImageData(rgba, native.img.width, native.img.height), native.img.width, native.img.height), `Bit plane ${P.bit} – ${P.ch === 'gray' ? 'luminance' : ['Red', 'Green', 'Blue'][P.ch]}`));
      };
      const sel = U.select('Channel', [['gray', 'Luminance'], [0, 'Red'], [1, 'Green'], [2, 'Blue']], P.ch, (v) => { P.ch = v; drawPlane(); });
      const bit = U.slider('Bit plane (0 = LSB)', 0, 7, 1, P.bit, (v) => { P.bit = v; drawPlane(); });
      drawPlane();
      const ex = r.extract;
      root.append(h('div', { class: 'grid' },
        U.card('Findings', U.findings(it.res.stego.findings, 'No LSB embedding signatures found.')),
        U.card('Per-channel results', [nativeNote(native), U.table(['Channel', 'LSB ones', 'Neighbour LSB equal', 'RS payload est.', 'χ² p (all)', 'χ² p (first 10%)'], ch.map((c) => [c.name, (c.onesRatio * 100).toFixed(2) + '%', (c.adjacentSame * 100).toFixed(1) + '%', isNaN(c.rsEstimate) ? 'n/a' : (c.rsEstimate * 100).toFixed(1) + '%', isNaN(c.chiFull.p) ? 'n/a' : c.chiFull.p.toFixed(3), isNaN(c.chiProgress[0].p) ? 'n/a' : c.chiProgress[0].p.toFixed(3)])),
          h('p', { class: 'note' }, 'Natural images give χ² p ≈ 0 (value pairs are uneven). p near 1 means the pairs were equalised – sequential LSB embedding. RS analysis estimates the fraction of modified LSBs; small values (<10%) are noise.')]),
        U.card('Progressive χ² test', [chart, h('p', { class: 'note' }, 'A message hidden from the first pixel keeps p high until the payload ends, then drops.')]),
        U.card('LSB payload probe', [U.kv([['Printable ratio', (ex.printableRatio * 100).toFixed(0) + '%'], ['Known signature', ex.magicType || 'none'], ['Verdict', ex.likelyHidden ? 'Probably hidden data' : 'Looks like noise']]),
          h('pre', { class: 'code', text: FX.hexdump(ex.bytes, 0, 96) }), h('p', { class: 'note' }, 'First 2 KB of the R,G,B interleaved least-significant bits, read as bytes.')]),
        U.card('Bit-plane explorer', [h('div', { class: 'toolbar' }, sel.el, bit.el), planeHost, h('p', { class: 'note' }, 'Plane 0 of a clean photo looks like fine noise. Visible structure, text, or a rectangular region that looks different in the low planes suggests embedding or local editing.')], { class: 'wide' })));
    },
  });

  /* ================= COMPRESSION ================= */
  /** Expected grid phase of the last JPEG save in the decoded (orientation-corrected, cropped) pixels. */
  function expectedGrid(it, n) {
    const j = it.info.jpeg;
    if (!j || !j.sof) return [0, 0];
    const o = +first(rawTag(it.info, 'Orientation')) || 1, W = j.sof.width, H = j.sof.height;
    // browsers apply EXIF orientation; mirrored axes start at the far edge of the stored image
    const m = { 1: [0, 0], 2: [W % 8, 0], 3: [W % 8, H % 8], 4: [0, H % 8], 5: [0, 0], 6: [H % 8, 0], 7: [H % 8, W % 8], 8: [0, W % 8] }[o] || [0, 0];
    const rotated = o >= 5 && it.w === H && it.h === W;
    const e = o >= 5 && !rotated ? [0, 0] : m;
    return [(e[0] - n.ox + 64) & 7, (e[1] - n.oy + 64) & 7];
  }
  def({
    key: 'compression', title: 'Compression & JPEG History', icon: '🗜️', weight: 0.6, auto: true,
    desc: 'True quantisation-table quality, 8×8 grid phase, regional grid mismatch, double-quantisation test and JPEG ghosts.',
    async run(it) {
      const n = FX.getNative(it), img = n.img, w = img.width, hh = img.height;
      const gray = FX.toGray(img);
      const bl = FX.blockiness(gray, w, hh);
      const bm = FX.blockMap(gray, w, hh, 64);
      const qi = it.info.qualityInfo;
      let dq = null;
      const exp0 = expectedGrid(it, n);
      if (qi && qi.luma) { dq = FX.doubleQuant(gray, w, hh, qi.luma.natural, exp0[0], exp0[1]); }
      const rsm = FX.resamplingAnalysis(gray, w, hh);
      it.d.compression = { bl, bm, dq, rsm, native: n };
      const f = [];
      const gridStrength = bl.z;
      const jpegHistory = bl.present;
      // where the grid of the LAST save should be in the decoded pixels (browsers apply EXIF orientation)
      const exp = expectedGrid(it, n);
      it.d.compression.expected = exp;
      const offOk = bl.offsetX === exp[0] && bl.offsetY === exp[1];
      if (it.info.format === 'JPEG') {
        if (qi && qi.luma) f.push({ sev: 0, text: `JPEG quantisation tables correspond to quality ≈ ${qi.luma.quality}${qi.luma.exact ? ' (exact libjpeg/IJG tables)' : ' (custom tables, RMS fit error ' + qi.luma.rms.toFixed(1) + ')'}.` });
        if (it.info.jpeg.qt[0] && Object.keys(it.info.jpeg.qt).length === 1 && it.info.jpeg.sof && it.info.jpeg.sof.comps.length >= 3) f.push({ sev: 0, text: 'Only one quantisation table for a colour image (unusual, simple encoder).' });
        if (dq && dq.usable && dq.score > 0.7) f.push({ sev: 1, text: `Double-quantisation periodicity detected (score ${dq.score.toFixed(2)}; single-compressed ≈ 0.3–0.45). The image appears to have been JPEG-compressed more than once.` });
        if (jpegHistory && !offOk) f.push({ sev: 1, text: `The strongest 8×8 grid in the decoded pixels is at offset (${bl.offsetX}, ${bl.offsetY}) instead of (${exp[0]}, ${exp[1]}) – an earlier JPEG grid dominates, so the image was cropped or shifted before its last save.` });
      } else if (jpegHistory) {
        f.push({ sev: 1, text: `Decoded pixels show an 8×8 JPEG grid (z = ${gridStrength.toFixed(1)}) although the file is ${it.info.format}: the picture was JPEG-compressed earlier.` });
        if (bl.offsetX !== 0 || bl.offsetY !== 0) f.push({ sev: 2, text: `The old JPEG grid is offset by (${bl.offsetX}, ${bl.offsetY}) px → cropped or shifted after being compressed.` });
      }
      if (bm && jpegHistory && bm.cluster >= 3) {
        const sev = bm.cluster >= 6 ? 2 : 1, ph = bm.clusterKey ? ` (phase ${bm.clusterKey})` : '';
        f.push({ sev, text: `${bm.cluster} neighbouring ${bm.T} px tiles carry a JPEG grid at a different phase${ph} from the rest of the image – that area was probably compressed separately, e.g. pasted in from another picture.` });
      }
      if (rsm.score > 15) f.push({ sev: 1, text: `Periodic interpolation pattern found (strength ${rsm.score.toFixed(0)}, period ≈ ${(1 / rsm.freq).toFixed(2)} px): the image or a region was resized/up-scaled by a non-integer factor.` });
      return finish(f, jpegHistory || it.info.format === 'JPEG' ? 'JPEG structure is consistent.' : 'No JPEG compression history detected (lossless or never JPEG-compressed).', { quality: qi && qi.luma && qi.luma.quality, gridZ: gridStrength, offset: [bl.offsetX, bl.offsetY], expectedOffset: exp, mismatchCluster: bm ? bm.cluster : 0, doubleQuantScore: dq && dq.score, resamplingScore: rsm.score, tableHash: qi && qi.hash });
    },
    render(it, root) {
      const d = it.d.compression, qi = it.info.qualityInfo, nodes = [];
      nodes.push(U.card('Findings', U.findings(it.res.compression.findings, 'JPEG structure is consistent.')));
      if (qi) {
        const tab = (t, name) => {
          if (!t) return null;
          const nat = new Array(64); for (let i = 0; i < 64; i++) nat[FX.ZIGZAG[i]] = t[i];
          const mx = Math.max(...nat);
          return h('div', { class: 'qt' }, h('h4', { text: name }), h('table', { class: 'qtbl' }, h('tbody', null, [0, 1, 2, 3, 4, 5, 6, 7].map((y) => h('tr', null, [0, 1, 2, 3, 4, 5, 6, 7].map((x) => { const v = nat[y * 8 + x]; return h('td', { style: { background: `rgba(56,189,248,${0.08 + 0.55 * (v / mx)})` }, text: v }); }))))));
        };
        nodes.push(U.card('Quantisation tables', [U.kv([['Luminance quality (best IJG fit)', qi.luma ? `${qi.luma.quality}${qi.luma.exact ? ' – exact match' : ' – approximate (non-IJG tables)'}` : null], ['Chrominance quality', qi.chroma ? `${qi.chroma.quality}${qi.chroma.exact ? ' – exact' : ' – approximate'}` : null], ['Table fingerprint (MD5)', qi.hash, { copy: true, mono: true }], ['Chroma subsampling', it.info.jpeg.sof && it.info.jpeg.sof.subsampling]]),
          h('div', { class: 'qt-row' }, tab(qi.tables[0], 'Luminance (table 0)'), tab(qi.tables[1], 'Chrominance (table 1)')),
          h('p', { class: 'note' }, 'Cameras and editors use characteristic tables. The same fingerprint across suspicious files points to the same pipeline; a mismatch with the claimed camera is a red flag.')]));
      } else nodes.push(U.card('Quantisation tables', h('p', { class: 'muted' }, 'Not a JPEG file – no quantisation tables.')));
      const bl = d.bl;
      const bx = h('canvas', { class: 'chart' }), by = h('canvas', { class: 'chart' });
      U.barChart(bx, { data: bl.colProfile, ymin: Math.min(0, ...bl.colProfile), highlight: bl.offsetX, labels: [0, 1, 2, 3, 4, 5, 6, 7], xLabel: 'x mod 8 (excess boundary step)', width: 330, height: 170 });
      U.barChart(by, { data: bl.rowProfile, ymin: Math.min(0, ...bl.rowProfile), highlight: bl.offsetY, labels: [0, 1, 2, 3, 4, 5, 6, 7], xLabel: 'y mod 8', width: 330, height: 170 });
      nodes.push(U.card('8×8 grid detection', [nativeNote(d.native), h('div', { class: 'charts2' }, bx, by),
        U.kv([['Dominant grid offset', `x=${bl.offsetX}, y=${bl.offsetY}` + (d.expected ? ` (expected ${d.expected[0]}, ${d.expected[1]})` : '')], ['Grid significance (z)', `${bl.zX.toFixed(1)} / ${bl.zY.toFixed(1)} (below ≈ 5 = no grid; JPEG history usually > 10)`]]),
        h('p', { class: 'note' }, 'For an untouched JPEG the peak is at 0,0. A peak elsewhere means pixels were shifted (crop/paste) after compression.')]));
      if (d.bm) {
        const bm = d.bm, w = d.native.img.width, hh = d.native.img.height;
        const base = FX.imgToCanvas(d.native.img), top = document.createElement('canvas'); top.width = w; top.height = hh;
        const x = top.getContext('2d');
        bm.tiles.forEach((t) => { x.fillStyle = t.mismatch ? 'rgba(239,68,68,0.55)' : !t.ok ? 'rgba(148,163,184,0.25)' : 'rgba(34,197,94,0.30)'; x.fillRect(t.tx * bm.T, t.ty * bm.T, bm.T, bm.T); });
        x.strokeStyle = '#ffe600'; x.lineWidth = Math.max(2, w / 400); bm.clusterTiles.forEach(([tx, ty]) => x.strokeRect(tx * bm.T + 1, ty * bm.T + 1, bm.T - 2, bm.T - 2));
        nodes.push(U.card('Grid-phase map', [U.overlay(base, top, 'Green = grid matches the image · Red = foreign grid phase · Grey = no grid evidence', { mode: 'opacity', value: 70 }), U.kv([['Tiles with grid', `${bm.valid} / ${bm.tiles.length}`], ['Mismatching', `${bm.mismatched.length}`], ['Largest consistent cluster', bm.cluster + ' tiles' + (bm.clusterKey ? ' at phase ' + bm.clusterKey : '')]]), h('p', { class: 'note' }, 'Each tile is judged together with its 8 neighbours. Red = significant grid at a different phase than the image; yellow outline = largest cluster sharing one foreign phase.')], { class: 'wide' }));
      }
      if (d.dq) {
        const c = h('canvas', { class: 'chart' });
        const best = d.dq.perCoef.find((p) => !isNaN(p.ratio));
        if (best) U.lineChart(c, { width: 480, height: 190, series: [{ data: best.hist.map((v, i) => [i - 30, v]), color: U.cssVar('--accent'), fill: true }], xFmt: (v) => Math.round(v), xLabel: `quantised value of DCT coefficient (${best.u},${best.v}), step ${best.q}` });
        nodes.push(U.card('Double-quantisation test', [d.dq.usable ? U.kv([['Periodicity score', d.dq.score.toFixed(3)], ['Reference', 'single compression ≈ 0.30–0.45 · double with finer second pass ≈ 0.85+'], ['Blocks sampled', d.dq.blocks]]) : h('p', { class: 'muted' }, 'Too few usable coefficients.'), best ? c : null,
          h('p', { class: 'note' }, 'Experimental. It detects double compression when the last pass was at equal or higher quality than the first; images last saved at a lower quality than before cannot be flagged this way.')]));
      }
      nodes.push(U.card('Resampling test', [U.kv([['Interpolation periodicity', d.rsm.score.toFixed(1) + (d.rsm.score > 15 ? ' – resampled' : ' – none')], ['Strongest period', (1 / d.rsm.freq).toFixed(2) + ' px'], ['Reference', 'untouched images ≈ 3–7; up-scaled by 1.5× ≈ 200']]), h('p', { class: 'note' }, 'Interpolation leaves periodic correlations in the second derivative. Detects non-integer up-scaling; down-scaling, rotation and exact 2× are not reliably detected.')]));
      nodes.push(ghostCard(it));
      root.append(h('div', { class: 'grid' }, nodes));
    },
  });

  function ghostCard(it) {
    const host = h('div'), g0 = it.d.ghost;
    const run = async () => {
      host.replaceChildren(U.spinner('Re-compressing at 14 quality levels…'));
      try {
        const n = FX.getNative(it, 1024), img = n.img, qs = [];
        for (let q = 40; q <= 98; q += 4.5) qs.push(Math.round(q));
        const W = img.width, H = img.height, T = 32, gw = Math.floor(W / T), gh = Math.floor(H / T), series = [], maps = [];
        for (const q of qs) {
          const rc = await FX.recompressJPEG(img, q), a = rc.flat.data, b = rc.img.data;
          const tiles = new Float32Array(gw * gh); let tot = 0;
          for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
            let s = 0;
            for (let y = ty * T; y < (ty + 1) * T; y++) for (let x = tx * T; x < (tx + 1) * T; x++) { const i = (y * W + x) * 4; const dr = a[i] - b[i], dg = a[i + 1] - b[i + 1], db = a[i + 2] - b[i + 2]; s += dr * dr + dg * dg + db * db; }
            tiles[ty * gw + tx] = s / (T * T * 3); tot += tiles[ty * gw + tx];
          }
          series.push(tot / (gw * gh)); maps.push(tiles);
          await FX.tick();
        }
        it.d.ghost = { qs, series, maps, gw, gh, T, native: n };
        render();
      } catch (e) { host.replaceChildren(h('p', { class: 'bad', text: 'Failed: ' + e.message })); }
    };
    const render = () => {
      const gd = it.d.ghost;
      if (!gd) { host.replaceChildren(h('p', { class: 'muted' }, 'Finds the quality at which regions were previously saved: a region whose error dips at a different quality than the rest was compressed separately.'), U.btn('Run JPEG ghost analysis', run, 'primary')); return; }
      const chart = h('canvas', { class: 'chart' });
      let minI = 0; gd.series.forEach((v, i) => { if (v < gd.series[minI]) minI = i; });
      U.lineChart(chart, { width: 640, height: 220, series: [{ data: gd.series.map((v, i) => [gd.qs[i], v]), color: U.cssVar('--accent'), dots: true }], xmin: 40, xLabel: 'JPEG re-save quality', yLabel: 'mean squared difference' });
      const mapHost = h('div');
      const show = (i) => {
        const m = gd.maps[i], mx = Math.max(...m, 1e-6), mn = Math.min(...m);
        const base = FX.imgToCanvas(gd.native.img), top = document.createElement('canvas'); top.width = base.width; top.height = base.height;
        const x = top.getContext('2d');
        for (let ty = 0; ty < gd.gh; ty++) for (let tx = 0; tx < gd.gw; tx++) { const c = FX.heat(1 - (m[ty * gd.gw + tx] - mn) / (mx - mn + 1e-9)); x.fillStyle = `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`; x.fillRect(tx * gd.T, ty * gd.T, gd.T, gd.T); }
        mapHost.replaceChildren(U.overlay(base, top, `Ghost map @ quality ${gd.qs[i]} (bright = lowest difference)`, { mode: 'opacity', value: 65 }));
      };
      const sl = U.slider('Quality', 0, gd.qs.length - 1, 1, minI, show, (v) => gd.qs[v]);
      show(minI);
      host.replaceChildren(chart, h('p', { class: 'note' }, `Global minimum near quality ${gd.qs[minI]}. A clear dip hints at a previous save at that quality.`), h('div', { class: 'toolbar' }, sl.el), mapHost, U.btn('Re-run', run, 'ghost'));
    };
    render();
    return U.card('JPEG ghost analysis', host, { class: 'wide' });
  }
})(typeof window !== 'undefined' ? window : globalThis);
