/* Image Forensics Tool – decode chain: browser codec → pure-JS decoders → vendored WASM codecs → embedded preview.
 * Returns { canvas, codec, note, partial, preview, vector } or throws an Error whose message explains why. */
(function (g) {
  'use strict';
  const FX = g.FX;
  const D = FX.decoders;
  const MAX_PIXELS = 150e6;
  // decode with as little colour processing as possible: forensic tests need the stored sample values
  const BMP_OPTS = { colorSpaceConversion: 'none', premultiplyAlpha: 'none' };
  const MIME = { JPEG: 'image/jpeg', PNG: 'image/png', GIF: 'image/gif', WEBP: 'image/webp', BMP: 'image/bmp', ICO: 'image/x-icon', CUR: 'image/x-icon', AVIF: 'image/avif', HEIC: 'image/heic', JXL: 'image/jxl', TIFF: 'image/tiff', JP2: 'image/jp2', SVG: 'image/svg+xml' };

  async function bitmapToCanvas(bmp) {
    if (bmp.width * bmp.height > MAX_PIXELS) { bmp.close && bmp.close(); throw new Error(`Image is ${(bmp.width * bmp.height / 1e6).toFixed(0)} MP – too large for in-browser analysis (limit 150 MP)`); }
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0);
    bmp.close && bmp.close();
    return c;
  }
  function rgbaToCanvas(r) {
    const c = document.createElement('canvas'); c.width = r.width; c.height = r.height;
    c.getContext('2d', { willReadFrequently: true }).putImageData(new ImageData(r.data instanceof Uint8ClampedArray ? r.data : new Uint8ClampedArray(r.data.buffer, r.data.byteOffset, r.data.length), r.width, r.height), 0, 0);
    return c;
  }
  async function nativeBitmap(bytes, type) {
    const blob = new Blob([bytes], { type: type || 'application/octet-stream' });
    try { return await createImageBitmap(blob, BMP_OPTS); }
    catch (e) { return await createImageBitmap(blob); } // some engines reject the options object
  }
  async function nativeCanvas(bytes, type) { return bitmapToCanvas(await nativeBitmap(bytes, type)); }
  /** <img> element decode – tolerates some damaged files and is the only way to rasterise SVG. */
  function imgElement(bytes, type, w, h) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(new Blob([bytes], { type }));
      const im = new Image();
      im.onload = () => {
        try {
          const W = w || im.naturalWidth || 1024, H = h || im.naturalHeight || 768;
          if (!W || !H) throw new Error('Image has no intrinsic size');
          const c = document.createElement('canvas'); c.width = W; c.height = H;
          c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0, W, H);
          URL.revokeObjectURL(url); resolve(c);
        } catch (e) { URL.revokeObjectURL(url); reject(e); }
      };
      im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('The browser could not decode this file')); };
      im.src = url;
    });
  }
  const helpers = {
    inflate: async (u8) => {
      if (typeof DecompressionStream === 'undefined') return null;
      try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch (_) { return null; }
    },
    decodeJPEG: async (u8) => {
      const c = await nativeCanvas(u8, 'image/jpeg');
      return { width: c.width, height: c.height, data: c.getContext('2d').getImageData(0, 0, c.width, c.height).data };
    },
  };
  /* ---- vendored codecs (loaded on demand from this site, never from a CDN) ---- */
  let heifP = null, jxlP = null;
  const base = (() => { const s = document.currentScript && document.currentScript.src; return s ? s.replace(/js\/decode\.js(\?.*)?$/, '') : ''; })();
  function loadScript(src) { return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); }); }
  async function heifDecode(u8) {
    if (!heifP) heifP = loadScript(base + 'vendor/libheif/libheif-bundle.js').then(() => { const lib = g.libheif; return typeof lib === 'function' ? lib() : lib; });
    const lib = await heifP;
    const dec = new lib.HeifDecoder(), imgs = dec.decode(u8);
    if (!imgs || !imgs.length) throw new Error('libheif found no image in this file');
    const im = imgs[0], w = im.get_width(), h = im.get_height();
    if (w * h > MAX_PIXELS) throw new Error('Image too large');
    const data = await new Promise((res, rej) => im.display({ data: new Uint8ClampedArray(w * h * 4), width: w, height: h }, (d) => (d ? res(d.data) : rej(new Error('libheif could not decode the image')))));
    imgs.forEach((x) => x.free && x.free());
    return { width: w, height: h, data, count: imgs.length };
  }
  async function jxlDecode(u8) {
    if (!jxlP) jxlP = import(base + 'vendor/jxl/decode.js').then((m) => m.default);
    const decode = await jxlP;
    const r = await decode(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength));
    return { width: r.width, height: r.height, data: r.data };
  }

  /** Embedded JPEG previews (RAW files, damaged/unknown containers): try the largest that decodes. */
  async function previewFrom(u8, prefer) {
    const cands = prefer ? [prefer] : [];
    cands.push(...FX.findEmbeddedJPEGs(u8, 48));
    for (const c of cands.slice(0, 6)) {
      try { const cv = await nativeCanvas(u8.subarray(c.offset, c.offset + c.length), 'image/jpeg'); if (cv.width >= 64 || cands.length === 1) return { canvas: cv, c }; } catch (_) { /* next */ }
    }
    return null;
  }

  FX.decodeImage = async function (buf, info, file) {
    const u8 = new Uint8Array(buf), fmt = info.format, errs = [];
    const res = (canvas, codec, extra) => Object.assign({ canvas, codec, note: null, partial: false, preview: false, vector: false }, extra || {});
    const tryNative = async (label) => { try { return res(await nativeCanvas(u8, MIME[fmt] || file.type), label || 'browser decoder'); } catch (e) { errs.push('browser: ' + e.message); return null; } };
    const tryRGBA = async (fn, label) => { try { const r = await fn(); return res(rgbaToCanvas(r), r.codec || label, { note: r.note || null }); } catch (e) { errs.push(label + ': ' + e.message); return null; } };
    let out = null;
    switch (fmt) {
      case 'JPEG': case 'PNG': case 'GIF': case 'WEBP': case 'BMP': case 'AVIF':
        out = await tryNative();
        if (!out && fmt === 'JPEG' && info.jpeg && info.jpeg.eoi === null) { // truncated: close the stream so the decoder renders what exists
          try { const fixed = new Uint8Array(u8.length + 2); fixed.set(u8); fixed[u8.length] = 0xff; fixed[u8.length + 1] = 0xd9; out = res(await nativeCanvas(fixed, 'image/jpeg'), 'browser decoder (repaired end marker)', { partial: true, note: 'The JPEG is truncated; missing rows render grey. Analyses of those rows are meaningless.' }); } catch (e) { errs.push('repair: ' + e.message); }
        }
        if (!out) { try { out = res(await imgElement(u8, MIME[fmt]), 'browser <img> decoder', { partial: true }); } catch (e) { errs.push('img: ' + e.message); } }
        break;
      case 'ICO': case 'CUR':
        out = await tryNative();
        if (!out) { try { const e = D.icoEntry(u8); out = res(await nativeCanvas(e.bytes, e.type), `${fmt} entry ${e.w}×${e.h} (${e.type === 'image/png' ? 'PNG' : 'BMP'})`); } catch (e) { errs.push('ico: ' + e.message); } }
        break;
      case 'TIFF': case 'ORF': case 'RW2':
        if (!info.raw) out = await tryNative();
        if (!out && !info.raw) out = await tryRGBA(() => D.tiff(u8, helpers), 'TIFF decoder');
        if (!out && info.raw) { const r = await tryRGBA(() => D.tiff(u8, helpers), 'TIFF decoder'); if (r) out = Object.assign(r, { preview: true, note: 'Pixels come from an image stored inside the RAW container (usually the camera\'s JPEG preview), not from the raw sensor data.' }); }
        break;
      case 'HEIC':
        out = await tryNative();
        if (!out) out = await tryRGBA(() => heifDecode(u8), 'libheif (WASM)');
        break;
      case 'JXL':
        out = await tryNative();
        if (!out) out = await tryRGBA(() => jxlDecode(u8), 'libjxl (WASM)');
        break;
      case 'JP2': out = await tryNative(); break;
      case 'PSD': out = await tryRGBA(() => D.psd(u8), 'PSD decoder'); break;
      case 'TGA': out = await tryRGBA(() => D.tga(u8), 'TGA decoder'); break;
      case 'PNM': out = await tryRGBA(() => D.pnm(u8), 'PNM decoder'); break;
      case 'QOI': out = await tryRGBA(() => D.qoi(u8), 'QOI decoder'); break;
      case 'PCX': out = await tryRGBA(() => D.pcx(u8), 'PCX decoder'); break;
      case 'HDR': out = await tryRGBA(() => D.hdr(u8), 'HDR decoder'); break;
      case 'DDS': out = await tryRGBA(() => D.dds(u8), 'DDS decoder'); break;
      case 'SVG': {
        const sv = info.svg || {}, k = sv.width && sv.height ? Math.min(2048 / Math.max(sv.width, sv.height), Math.max(1, 1024 / Math.max(sv.width, sv.height))) : 1;
        try { out = res(await imgElement(u8, 'image/svg+xml', sv.width ? Math.round(sv.width * k) : null, sv.height ? Math.round(sv.height * k) : null), 'SVG rasterised by the browser (scripts disabled)', { vector: true, note: 'SVG is a vector format: pixel-level tests describe the rendering, not a camera capture.' }); } catch (e) { errs.push('svg: ' + e.message); }
        break;
      }
      default: out = await tryNative();
    }
    if (!out) { // last resort: a JPEG stored inside the file (RAW, CR3, RAF, damaged containers)
      try {
        const pref = info.rafPreview ? { offset: info.rafPreview.offset, length: info.rafPreview.length } : null;
        const pv = await previewFrom(u8, pref);
        if (pv) out = res(pv.canvas, `embedded JPEG at offset ${pv.c.offset} (${pv.canvas.width}×${pv.canvas.height})`, { preview: true, note: 'Pixels come from a JPEG embedded in the file (camera preview or thumbnail), not from the main image data.' });
      } catch (e) { errs.push('preview: ' + e.message); }
    }
    if (!out) {
      const why = fmt === 'UNKNOWN' ? 'This file is not a recognised image (no known image signature).'
        : fmt === 'JP2' ? 'JPEG 2000 can only be decoded by Safari.'
        : fmt === 'EXR' ? 'OpenEXR pixel data is not decoded.'
        : fmt === 'X3F' || fmt === 'MRW' ? `${fmt} raw data cannot be decoded and contains no usable preview.`
        : `This ${fmt} file could not be decoded (${errs.slice(-1)[0] || 'unknown error'}).`;
      const e = new Error(why); e.details = errs; throw e;
    }
    out.errors = errs;
    return out;
  };
})(typeof window !== 'undefined' ? window : globalThis);
