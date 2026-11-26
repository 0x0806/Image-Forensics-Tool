/* Image Forensics Tool – pure-JS decoders for formats browsers cannot open (DOM-free; untrusted input, every loop bounded).
 * Each decoder returns { width, height, data: Uint8ClampedArray RGBA, codec, note? } or throws.
 * Async decoders accept helpers: { inflate(u8) -> Promise<u8>, decodeJPEG(u8) -> Promise<{width,height,data}> }. */
(function (g) {
  'use strict';
  const FX = (g.FX = g.FX || {});
  const MAX_PIXELS = 150e6;
  const D = (FX.decoders = {});

  function alloc(w, h) {
    if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) throw new Error('Invalid image dimensions ' + w + '×' + h);
    if (w * h > MAX_PIXELS) throw new Error(`Image is ${(w * h / 1e6).toFixed(0)} MP – too large for in-browser analysis (limit 150 MP)`);
    return new Uint8ClampedArray(w * h * 4);
  }
  const need = (u8, end, what) => { if (end > u8.length) throw new Error((what || 'Data') + ' is truncated'); };
  /** linear float → display 8-bit (sRGB-ish gamma) */
  const toneLinear = (v) => (v <= 0 ? 0 : v >= 1 ? 255 : Math.round(255 * Math.pow(v, 1 / 2.2)));

  /* ======================= TGA ======================= */
  D.tga = function (u8) {
    need(u8, 18, 'TGA header');
    const idLen = u8[0], cmapType = u8[1], type = u8[2];
    const cmapStart = u8[3] | (u8[4] << 8), cmapLen = u8[5] | (u8[6] << 8), cmapDepth = u8[7];
    const w = u8[12] | (u8[13] << 8), h = u8[14] | (u8[15] << 8), bpp = u8[16], desc = u8[17];
    if (![1, 2, 3, 9, 10, 11].includes(type)) throw new Error('Unsupported TGA image type ' + type);
    const out = alloc(w, h);
    let p = 18 + idLen;
    let cmap = null;
    if (cmapType === 1) {
      const eb = Math.ceil(cmapDepth / 8); need(u8, p + cmapLen * eb, 'TGA colour map');
      cmap = new Uint8Array(cmapLen * 4);
      for (let i = 0; i < cmapLen; i++) readPix(u8, p + i * eb, cmapDepth, cmap, i * 4, null);
      p += cmapLen * eb;
    }
    const bytes = Math.ceil(bpp / 8), n = w * h, raw = new Uint8Array(n * bytes);
    if (type >= 9) {
      let i = 0;
      while (i < n * bytes) {
        if (p >= u8.length) throw new Error('TGA RLE data is truncated');
        const c = u8[p++], cnt = (c & 0x7f) + 1;
        if (c & 0x80) { need(u8, p + bytes); for (let k = 0; k < cnt && i < raw.length; k++) for (let b = 0; b < bytes; b++) raw[i++] = u8[p + b]; p += bytes; }
        else { const len = cnt * bytes; need(u8, p + len, 'TGA RLE data'); raw.set(u8.subarray(p, p + Math.min(len, raw.length - i)), i); i += len; p += len; }
      }
    } else { need(u8, p + n * bytes, 'TGA pixel data'); raw.set(u8.subarray(p, p + n * bytes)); }
    const top = !!(desc & 0x20), right = !!(desc & 0x10), alphaBits = desc & 15;
    const tmp = new Uint8Array(4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const si = (y * w + x) * bytes, dy = top ? y : h - 1 - y, dx = right ? w - 1 - x : x, o = (dy * w + dx) * 4;
      if (type === 1 || type === 9) { const idx = (bytes === 2 ? raw[si] | (raw[si + 1] << 8) : raw[si]) - cmapStart; const c = cmap && idx >= 0 && idx < cmapLen ? idx * 4 : -1; if (c >= 0) { out[o] = cmap[c]; out[o + 1] = cmap[c + 1]; out[o + 2] = cmap[c + 2]; out[o + 3] = cmap[c + 3]; } else out[o + 3] = 255; }
      else if (type === 3 || type === 11) { out[o] = out[o + 1] = out[o + 2] = raw[si]; out[o + 3] = bytes === 2 && alphaBits ? raw[si + 1] : 255; }
      else { readPix(raw, si, bpp, tmp, 0, alphaBits); out[o] = tmp[0]; out[o + 1] = tmp[1]; out[o + 2] = tmp[2]; out[o + 3] = tmp[3]; }
    }
    return { width: w, height: h, data: out, codec: `TGA type ${type}, ${bpp}-bit${type >= 9 ? ' RLE' : ''}` };
  };
  function readPix(b, i, bpp, out, o, alphaBits) {
    if (bpp === 15 || bpp === 16) { const v = b[i] | (b[i + 1] << 8); out[o] = ((v >> 10) & 31) * 255 / 31; out[o + 1] = ((v >> 5) & 31) * 255 / 31; out[o + 2] = (v & 31) * 255 / 31; out[o + 3] = bpp === 16 && alphaBits ? (v & 0x8000 ? 255 : 0) : 255; }
    else if (bpp === 24) { out[o] = b[i + 2]; out[o + 1] = b[i + 1]; out[o + 2] = b[i]; out[o + 3] = 255; }
    else if (bpp === 32) { out[o] = b[i + 2]; out[o + 1] = b[i + 1]; out[o + 2] = b[i]; out[o + 3] = alphaBits === 0 && alphaBits !== null ? 255 : b[i + 3]; }
    else if (bpp === 8) { out[o] = out[o + 1] = out[o + 2] = b[i]; out[o + 3] = 255; }
    else throw new Error('Unsupported TGA pixel depth ' + bpp);
  }

  /* ======================= PNM / PAM / PFM ======================= */
  D.pnm = function (u8) {
    let p = 0;
    const isWs = (c) => c === 32 || c === 9 || c === 10 || c === 13 || c === 11 || c === 12;
    const token = () => {
      for (;;) {
        while (p < u8.length && isWs(u8[p])) p++;
        if (u8[p] === 35) { while (p < u8.length && u8[p] !== 10 && u8[p] !== 13) p++; continue; }
        break;
      }
      const s = p; while (p < u8.length && !isWs(u8[p]) && u8[p] !== 35) p++;
      if (s === p) throw new Error('PNM header is truncated');
      return FX.ascii(u8, s, p - s);
    };
    const magic = FX.ascii(u8, 0, 2); p = 2;
    if (magic === 'P7') return pam();
    if (magic === 'PF' || magic === 'Pf') {
      const w = +token(), h = +token(), scale = +token(); p++;
      const ch = magic === 'PF' ? 3 : 1, le = scale < 0, out = alloc(w, h);
      need(u8, p + w * h * ch * 4, 'PFM data');
      const dv = new DataView(u8.buffer, u8.byteOffset + p, w * h * ch * 4);
      let mx = 0; for (let i = 0; i < w * h * ch; i++) { const v = dv.getFloat32(i * 4, le); if (v > mx && isFinite(v)) mx = v; }
      const k = mx > 1 ? 1 / mx : 1;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const si = ((h - 1 - y) * w + x) * ch, o = (y * w + x) * 4; // rows are stored bottom-to-top
        for (let c = 0; c < 3; c++) out[o + c] = toneLinear(dv.getFloat32((si + (ch === 3 ? c : 0)) * 4, le) * k);
        out[o + 3] = 255;
      }
      return { width: w, height: h, data: out, codec: `PFM float${ch === 3 ? ' RGB' : ' gray'}`, note: 'High-dynamic-range float data was tone-mapped to 8 bit for analysis.' };
    }
    const kind = +magic[1];
    if (!(kind >= 1 && kind <= 6) || magic[0] !== 'P') throw new Error('Not a PNM file');
    const w = +token(), h = +token(), maxv = kind === 1 || kind === 4 ? 1 : +token();
    if (!(maxv > 0 && maxv < 65536)) throw new Error('Invalid PNM maxval');
    const out = alloc(w, h), n = w * h, ch = kind === 3 || kind === 6 ? 3 : 1;
    const sc = 255 / maxv;
    if (kind <= 3) { // ASCII
      for (let i = 0; i < n; i++) {
        for (let c = 0; c < ch; c++) {
          let v;
          if (kind === 1) { while (p < u8.length && (isWs(u8[p]) || u8[p] === 35)) { if (u8[p] === 35) while (p < u8.length && u8[p] !== 10) p++; else p++; } if (p >= u8.length) throw new Error('PBM data is truncated'); v = u8[p++] === 49 ? 0 : 255; }
          else v = Math.round(+token() * sc);
          out[i * 4 + (ch === 1 ? 0 : c)] = v;
          if (ch === 1) out[i * 4 + 1] = out[i * 4 + 2] = v;
        }
        out[i * 4 + 3] = 255;
      }
    } else {
      p++; // single whitespace after header
      if (kind === 4) {
        const rb = Math.ceil(w / 8); need(u8, p + rb * h, 'PBM data');
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const bit = (u8[p + y * rb + (x >> 3)] >> (7 - (x & 7))) & 1, o = (y * w + x) * 4; out[o] = out[o + 1] = out[o + 2] = bit ? 0 : 255; out[o + 3] = 255; }
      } else {
        const bps = maxv > 255 ? 2 : 1; need(u8, p + n * ch * bps, 'PNM pixel data');
        for (let i = 0; i < n; i++) {
          for (let c = 0; c < ch; c++) { const j = p + (i * ch + c) * bps, v = bps === 2 ? (u8[j] << 8) | u8[j + 1] : u8[j]; out[i * 4 + (ch === 1 ? 0 : c)] = Math.round(v * sc); }
          if (ch === 1) out[i * 4 + 1] = out[i * 4 + 2] = out[i * 4];
          out[i * 4 + 3] = 255;
        }
      }
    }
    return { width: w, height: h, data: out, codec: `P${kind} ${['', 'PBM ASCII', 'PGM ASCII', 'PPM ASCII', 'PBM', 'PGM', 'PPM'][kind]}, maxval ${maxv}` };
    function pam() {
      const hdr = {};
      for (let guard = 0; guard < 64; guard++) {
        const t = token();
        if (t === 'ENDHDR') break;
        if (t === 'TUPLTYPE') { hdr.TUPLTYPE = (hdr.TUPLTYPE ? hdr.TUPLTYPE + ' ' : '') + token(); continue; }
        hdr[t] = +token();
      }
      while (p < u8.length && u8[p] !== 10) p++; p++;
      const w = hdr.WIDTH, h = hdr.HEIGHT, dep = hdr.DEPTH, maxv = hdr.MAXVAL;
      if (!(dep >= 1 && dep <= 4) || !(maxv > 0 && maxv < 65536)) throw new Error('Unsupported PAM header');
      const out = alloc(w, h), bps = maxv > 255 ? 2 : 1, n = w * h, sc = 255 / maxv;
      need(u8, p + n * dep * bps, 'PAM data');
      const rd = (j) => (bps === 2 ? (u8[j] << 8) | u8[j + 1] : u8[j]);
      for (let i = 0; i < n; i++) {
        const b = p + i * dep * bps, o = i * 4;
        const v = (c) => Math.round(rd(b + c * bps) * sc);
        if (dep >= 3) { out[o] = v(0); out[o + 1] = v(1); out[o + 2] = v(2); out[o + 3] = dep === 4 ? v(3) : 255; }
        else { out[o] = out[o + 1] = out[o + 2] = /BLACKANDWHITE/.test(hdr.TUPLTYPE || '') ? (rd(b) ? 255 : 0) : v(0); out[o + 3] = dep === 2 ? v(1) : 255; }
      }
      return { width: w, height: h, data: out, codec: `PAM ${hdr.TUPLTYPE || ''} depth ${dep}`.trim() };
    }
  };

  /* ======================= QOI ======================= */
  D.qoi = function (u8) {
    need(u8, 14, 'QOI header');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const w = dv.getUint32(4), h = dv.getUint32(8), chn = u8[12];
    const out = alloc(w, h), idx = new Uint8Array(256);
    let r = 0, gg = 0, b = 0, a = 255, run = 0, p = 14;
    const n = w * h, end = u8.length - 8;
    for (let i = 0; i < n; i++) {
      if (run > 0) run--;
      else if (p < end) {
        const b1 = u8[p++];
        if (b1 === 0xfe) { r = u8[p++]; gg = u8[p++]; b = u8[p++]; }
        else if (b1 === 0xff) { r = u8[p++]; gg = u8[p++]; b = u8[p++]; a = u8[p++]; }
        else if ((b1 & 0xc0) === 0x00) { const k = b1 * 4; r = idx[k]; gg = idx[k + 1]; b = idx[k + 2]; a = idx[k + 3]; }
        else if ((b1 & 0xc0) === 0x40) { r = (r + ((b1 >> 4) & 3) - 2) & 255; gg = (gg + ((b1 >> 2) & 3) - 2) & 255; b = (b + (b1 & 3) - 2) & 255; }
        else if ((b1 & 0xc0) === 0x80) { const b2 = u8[p++], vg = (b1 & 0x3f) - 32; r = (r + vg - 8 + ((b2 >> 4) & 15)) & 255; gg = (gg + vg) & 255; b = (b + vg - 8 + (b2 & 15)) & 255; }
        else run = b1 & 0x3f;
        const k = ((r * 3 + gg * 5 + b * 7 + a * 11) % 64) * 4; idx[k] = r; idx[k + 1] = gg; idx[k + 2] = b; idx[k + 3] = a;
      } else throw new Error('QOI data is truncated');
      const o = i * 4; out[o] = r; out[o + 1] = gg; out[o + 2] = b; out[o + 3] = a;
    }
    return { width: w, height: h, data: out, codec: `QOI, ${chn} channels (lossless)` };
  };

  /* ======================= PCX ======================= */
  D.pcx = function (u8) {
    need(u8, 128, 'PCX header');
    if (u8[0] !== 10) throw new Error('Not a PCX file');
    const enc = u8[2], bpp = u8[3];
    const rd16 = (o) => u8[o] | (u8[o + 1] << 8);
    const w = rd16(8) - rd16(4) + 1, h = rd16(10) - rd16(6) + 1, planes = u8[65], bpl = rd16(66);
    const out = alloc(w, h), line = bpl * planes;
    if (!(line > 0) || bpl * 8 < w * bpp) throw new Error('Invalid PCX line length');
    const buf = new Uint8Array(line);
    let p = 128;
    let pal = null;
    if (bpp === 8 && planes === 1) { if (u8.length >= 769 && u8[u8.length - 769] === 12) pal = u8.subarray(u8.length - 768); else pal = null; }
    for (let y = 0; y < h; y++) {
      let i = 0;
      while (i < line) {
        if (p >= u8.length) throw new Error('PCX data is truncated');
        let c = u8[p++], cnt = 1;
        if (enc === 1 && (c & 0xc0) === 0xc0) { cnt = c & 0x3f; if (p >= u8.length) throw new Error('PCX data is truncated'); c = u8[p++]; }
        for (let k = 0; k < cnt && i < line; k++) buf[i++] = c;
      }
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        if (bpp === 8 && planes >= 3) { out[o] = buf[x]; out[o + 1] = buf[bpl + x]; out[o + 2] = buf[2 * bpl + x]; out[o + 3] = planes === 4 ? buf[3 * bpl + x] : 255; }
        else if (bpp === 8) { const v = buf[x]; if (pal) { out[o] = pal[v * 3]; out[o + 1] = pal[v * 3 + 1]; out[o + 2] = pal[v * 3 + 2]; } else out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = 255; }
        else if (bpp === 1) { let v = 0; for (let pl = 0; pl < planes; pl++) v |= ((buf[pl * bpl + (x >> 3)] >> (7 - (x & 7))) & 1) << pl; if (planes === 1) out[o] = out[o + 1] = out[o + 2] = v ? 255 : 0; else { out[o] = u8[16 + v * 3]; out[o + 1] = u8[17 + v * 3]; out[o + 2] = u8[18 + v * 3]; } out[o + 3] = 255; }
        else if (bpp === 4 && planes === 1) { const v = (buf[x >> 1] >> (x & 1 ? 0 : 4)) & 15; out[o] = u8[16 + v * 3]; out[o + 1] = u8[17 + v * 3]; out[o + 2] = u8[18 + v * 3]; out[o + 3] = 255; }
        else throw new Error(`Unsupported PCX layout (${bpp} bpp × ${planes} planes)`);
      }
    }
    return { width: w, height: h, data: out, codec: `PCX v${u8[1]}, ${bpp * planes}-bit${enc === 1 ? ' RLE' : ''}` };
  };

  /* ======================= Radiance HDR ======================= */
  D.hdr = function (u8) {
    let p = 0;
    const line = () => { const s = p; while (p < u8.length && u8[p] !== 10) p++; const t = FX.ascii(u8, s, p - s); p++; return t; };
    const first = line();
    if (!/^#\?(RADIANCE|RGBE)/.test(first)) throw new Error('Not a Radiance HDR file');
    let fmt = '';
    for (let guard = 0; guard < 200; guard++) { const l = line(); if (!l) break; if (/^FORMAT=/.test(l)) fmt = l.slice(7); if (p >= u8.length) throw new Error('HDR header is truncated'); }
    if (fmt && !/32-bit_rle_rgbe/.test(fmt)) throw new Error('Unsupported HDR format ' + fmt);
    const res = /^-Y (\d+) \+X (\d+)/.exec(line());
    if (!res) throw new Error('Unsupported HDR orientation');
    const h = +res[1], w = +res[2], out = alloc(w, h), lum = new Float32Array(w * h * 3), sl = new Uint8Array(w * 4);
    for (let y = 0; y < h; y++) {
      if (w >= 8 && w < 32768 && u8[p] === 2 && u8[p + 1] === 2 && ((u8[p + 2] << 8) | u8[p + 3]) === w) {
        p += 4;
        for (let c = 0; c < 4; c++) {
          let x = 0;
          while (x < w) {
            if (p >= u8.length) throw new Error('HDR data is truncated');
            let cnt = u8[p++];
            if (cnt > 128) { cnt -= 128; const v = u8[p++]; for (let k = 0; k < cnt && x < w; k++) sl[(x++) * 4 + c] = v; }
            else { if (!cnt) throw new Error('Corrupt HDR run'); for (let k = 0; k < cnt && x < w; k++) sl[(x++) * 4 + c] = u8[p++]; }
          }
        }
      } else { need(u8, p + w * 4, 'HDR scanline'); sl.set(u8.subarray(p, p + w * 4)); p += w * 4; }
      for (let x = 0; x < w; x++) {
        const e = sl[x * 4 + 3], f = e ? Math.pow(2, e - 136) : 0, o = (y * w + x) * 3;
        lum[o] = (sl[x * 4] + 0.5) * f; lum[o + 1] = (sl[x * 4 + 1] + 0.5) * f; lum[o + 2] = (sl[x * 4 + 2] + 0.5) * f;
        if (!e) lum[o] = lum[o + 1] = lum[o + 2] = 0;
      }
    }
    toneMap(lum, out, w * h);
    return { width: w, height: h, data: out, codec: 'Radiance RGBE (HDR)', note: 'High-dynamic-range data was tone-mapped (Reinhard) to 8 bit for analysis.' };
  };
  function toneMap(lum, out, n) {
    let ls = 0;
    for (let i = 0; i < n; i++) ls += Math.log(1e-4 + 0.2126 * lum[i * 3] + 0.7152 * lum[i * 3 + 1] + 0.0722 * lum[i * 3 + 2]);
    const key = 0.18 / Math.exp(ls / n);
    for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) { const v = lum[i * 3 + c] * key; out[i * 4 + c] = toneLinear(v / (1 + v)); } out[i * 4 + 3] = 255; }
  }

  /* ======================= DDS ======================= */
  D.dds = function (u8) {
    need(u8, 128, 'DDS header');
    if (FX.ascii(u8, 0, 4) !== 'DDS ') throw new Error('Not a DDS file');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const h = dv.getUint32(12, true), w = dv.getUint32(16, true);
    const pfFlags = dv.getUint32(80, true), four = FX.ascii(u8, 84, 4), bits = dv.getUint32(88, true);
    const masks = [dv.getUint32(92, true), dv.getUint32(96, true), dv.getUint32(100, true), dv.getUint32(104, true)];
    let p = 128, codec = four;
    let kind = null;
    if (pfFlags & 4) {
      if (four === 'DXT1') kind = 'BC1'; else if (four === 'DXT2' || four === 'DXT3') kind = 'BC2'; else if (four === 'DXT4' || four === 'DXT5') kind = 'BC3';
      else if (four === 'ATI1' || four === 'BC4U') kind = 'BC4'; else if (four === 'ATI2' || four === 'BC5U') kind = 'BC5';
      else if (four === 'DX10') {
        need(u8, 148, 'DDS DX10 header'); const fmt = dv.getUint32(128, true); p = 148;
        kind = { 71: 'BC1', 72: 'BC1', 74: 'BC2', 75: 'BC2', 77: 'BC3', 78: 'BC3', 80: 'BC4', 83: 'BC5', 28: 'RGBA8', 29: 'RGBA8', 87: 'BGRA8', 91: 'BGRA8' }[fmt];
        codec = 'DX10 format ' + fmt;
        if (!kind) throw new Error('Unsupported DDS DXGI format ' + fmt + ' (BC6H/BC7 are not decoded)');
      } else throw new Error('Unsupported DDS compression ' + four);
    }
    const out = alloc(w, h);
    if (kind && kind.startsWith('BC')) {
      const bw = Math.ceil(w / 4), bh = Math.ceil(h / 4), bs = kind === 'BC1' || kind === 'BC4' ? 8 : 16;
      need(u8, p + bw * bh * bs, 'DDS block data');
      const px = new Uint8Array(64);
      for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
        const o = p + (by * bw + bx) * bs;
        if (kind === 'BC1') bc1(u8, o, px, true);
        else if (kind === 'BC2') { bc1(u8, o + 8, px, false); for (let i = 0; i < 16; i++) px[i * 4 + 3] = ((u8[o + (i >> 1)] >> ((i & 1) * 4)) & 15) * 17; }
        else if (kind === 'BC3') { bc1(u8, o + 8, px, false); bc4(u8, o, px, 3); }
        else if (kind === 'BC4') { bc4(u8, o, px, 0); for (let i = 0; i < 16; i++) { px[i * 4 + 1] = px[i * 4 + 2] = px[i * 4]; px[i * 4 + 3] = 255; } }
        else { bc4(u8, o, px, 0); bc4(u8, o + 8, px, 1); for (let i = 0; i < 16; i++) { px[i * 4 + 2] = 0; px[i * 4 + 3] = 255; } }
        for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
          const x = bx * 4 + i, y = by * 4 + j; if (x >= w || y >= h) continue;
          const d = (y * w + x) * 4, s = (j * 4 + i) * 4; out[d] = px[s]; out[d + 1] = px[s + 1]; out[d + 2] = px[s + 2]; out[d + 3] = px[s + 3];
        }
      }
      return { width: w, height: h, data: out, codec: `DDS ${kind} (${codec})`, note: 'Block-compressed (lossy) texture.' };
    }
    if (kind === 'RGBA8' || kind === 'BGRA8') { masks[0] = kind === 'RGBA8' ? 0xff : 0xff0000; masks[1] = 0xff00; masks[2] = kind === 'RGBA8' ? 0xff0000 : 0xff; masks[3] = 0xff000000; }
    const bpp = kind ? 32 : bits, bytes = bpp >> 3;
    if (![8, 16, 24, 32].includes(bpp)) throw new Error('Unsupported DDS bit depth ' + bpp);
    const pitch = Math.ceil((w * bpp) / 8);
    need(u8, p + pitch * h, 'DDS pixel data');
    const lumOnly = !!(pfFlags & 0x20000), hasA = !!(pfFlags & 1) || kind;
    const sh = masks.map((m) => { if (!m) return [0, 0]; let s = 0; while (!((m >>> s) & 1)) s++; let len = 0; while ((m >>> (s + len)) & 1) len++; return [s, (1 << len) - 1]; });
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const o = p + y * pitch + x * bytes;
      let v = 0; for (let k = 0; k < bytes; k++) v |= u8[o + k] << (8 * k); v >>>= 0;
      const ch = (c) => (masks[c] ? Math.round((((v & masks[c]) >>> sh[c][0]) * 255) / sh[c][1]) : 0);
      const d = (y * w + x) * 4;
      if (lumOnly) out[d] = out[d + 1] = out[d + 2] = ch(0); else { out[d] = ch(0); out[d + 1] = ch(1); out[d + 2] = ch(2); }
      out[d + 3] = hasA && masks[3] ? ch(3) : 255;
    }
    return { width: w, height: h, data: out, codec: `DDS uncompressed ${bpp}-bit` };
  };
  function c565(v, out, o) { out[o] = ((v >> 11) & 31) * 255 / 31; out[o + 1] = ((v >> 5) & 63) * 255 / 63; out[o + 2] = (v & 31) * 255 / 31; out[o + 3] = 255; }
  function bc1(u8, o, px, alpha) {
    const c0 = u8[o] | (u8[o + 1] << 8), c1 = u8[o + 2] | (u8[o + 3] << 8), pal = new Uint8Array(16);
    c565(c0, pal, 0); c565(c1, pal, 4);
    for (let c = 0; c < 3; c++) {
      if (c0 > c1 || !alpha) { pal[8 + c] = (2 * pal[c] + pal[4 + c]) / 3; pal[12 + c] = (pal[c] + 2 * pal[4 + c]) / 3; }
      else { pal[8 + c] = (pal[c] + pal[4 + c]) / 2; pal[12 + c] = 0; }
    }
    pal[11] = 255; pal[15] = c0 > c1 || !alpha ? 255 : 0;
    const bits = (u8[o + 4] | (u8[o + 5] << 8) | (u8[o + 6] << 16) | (u8[o + 7] << 24)) >>> 0;
    for (let i = 0; i < 16; i++) { const k = ((bits >>> (2 * i)) & 3) * 4; px[i * 4] = pal[k]; px[i * 4 + 1] = pal[k + 1]; px[i * 4 + 2] = pal[k + 2]; px[i * 4 + 3] = pal[k + 3]; }
  }
  function bc4(u8, o, px, ch) {
    const a0 = u8[o], a1 = u8[o + 1], pal = [a0, a1];
    if (a0 > a1) for (let i = 1; i < 7; i++) pal.push(((7 - i) * a0 + i * a1) / 7);
    else { for (let i = 1; i < 5; i++) pal.push(((5 - i) * a0 + i * a1) / 5); pal.push(0, 255); }
    let lo = (u8[o + 2] | (u8[o + 3] << 8) | (u8[o + 4] << 16)) >>> 0, hi = (u8[o + 5] | (u8[o + 6] << 8) | (u8[o + 7] << 16)) >>> 0;
    for (let i = 0; i < 16; i++) { const k = i < 8 ? (lo >>> (3 * i)) & 7 : (hi >>> (3 * (i - 8))) & 7; px[i * 4 + ch] = pal[k]; }
  }

  /* ======================= PSD / PSB ======================= */
  D.psd = function (u8) {
    need(u8, 26, 'PSD header');
    if (FX.ascii(u8, 0, 4) !== '8BPS') throw new Error('Not a PSD file');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const ver = dv.getUint16(4), chn = dv.getUint16(12), h = dv.getUint32(14), w = dv.getUint32(18), depth = dv.getUint16(22), mode = dv.getUint16(24);
    const big = ver === 2;
    let p = 26;
    need(u8, p + 4); const cmLen = dv.getUint32(p); const cmStart = p + 4; p += 4 + cmLen;
    need(u8, p + 4); p += 4 + dv.getUint32(p); // image resources
    need(u8, p + (big ? 8 : 4));
    const lmLen = big ? dv.getUint32(p) * 4294967296 + dv.getUint32(p + 4) : dv.getUint32(p); p += (big ? 8 : 4) + lmLen;
    need(u8, p + 2, 'PSD image data');
    const comp = dv.getUint16(p); p += 2;
    const out = alloc(w, h), n = w * h, bps = depth === 16 ? 2 : depth === 32 ? 4 : 1;
    const use = Math.min(chn, mode === 4 ? 4 : mode === 3 ? 3 : 1);
    const rowBytes = depth === 1 ? Math.ceil(w / 8) : w * bps;
    const planes = [];
    if (comp === 0) {
      need(u8, p + rowBytes * h * use, 'PSD image data');
      for (let c = 0; c < use; c++) planes.push(u8.subarray(p + c * rowBytes * h, p + (c + 1) * rowBytes * h));
    } else if (comp === 1) {
      const cb = big ? 4 : 2, counts = [];
      need(u8, p + chn * h * cb, 'PSD RLE table');
      for (let i = 0; i < chn * h; i++) counts.push(big ? dv.getUint32(p + i * 4) : dv.getUint16(p + i * 2));
      p += chn * h * cb;
      for (let c = 0; c < use; c++) {
        const pl = new Uint8Array(rowBytes * h);
        for (let y = 0; y < h; y++) {
          const len = counts[c * h + y], end = p + len; need(u8, end, 'PSD RLE data');
          let o = y * rowBytes;
          const oe = o + rowBytes;
          while (p < end && o < oe) {
            let k = u8[p++];
            if (k < 128) { k++; for (let i = 0; i < k && o < oe; i++) pl[o++] = u8[p++]; }
            else if (k > 128) { k = 257 - k; const v = u8[p++]; for (let i = 0; i < k && o < oe; i++) pl[o++] = v; }
          }
          p = end;
        }
        planes.push(pl);
      }
    } else throw new Error('Unsupported PSD compression ' + comp + ' (ZIP-compressed merged data)');
    const sample = (pl, i) => {
      if (bps === 1) return pl[i];
      if (bps === 2) return pl[i * 2];
      const f = new DataView(pl.buffer, pl.byteOffset + i * 4, 4).getFloat32(0); return toneLinear(f);
    };
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (mode === 3) { out[o] = sample(planes[0], i); out[o + 1] = sample(planes[1] || planes[0], i); out[o + 2] = sample(planes[2] || planes[0], i); }
      else if (mode === 4) { const c = sample(planes[0], i), m = sample(planes[1], i), yy = sample(planes[2], i), k = sample(planes[3] || planes[0], i); out[o] = (c * k) / 255; out[o + 1] = (m * k) / 255; out[o + 2] = (yy * k) / 255; }
      else if (mode === 2) { const v = sample(planes[0], i); out[o] = u8[cmStart + v]; out[o + 1] = u8[cmStart + 256 + v]; out[o + 2] = u8[cmStart + 512 + v]; }
      else if (mode === 0) { const x = i % w, y = (i / w) | 0, bit = (planes[0][y * rowBytes + (x >> 3)] >> (7 - (x & 7))) & 1; out[o] = out[o + 1] = out[o + 2] = bit ? 0 : 255; }
      else if (mode === 9) { const L = sample(planes[0], i) / 2.55; out[o] = out[o + 1] = out[o + 2] = Math.round(L * 2.55); }
      else { const v = sample(planes[0], i); out[o] = out[o + 1] = out[o + 2] = v; }
      out[o + 3] = 255;
    }
    const modes = { 0: 'bitmap', 1: 'grayscale', 2: 'indexed', 3: 'RGB', 4: 'CMYK', 7: 'multichannel', 8: 'duotone', 9: 'Lab' };
    return { width: w, height: h, data: out, codec: `${big ? 'PSB' : 'PSD'} ${modes[mode] || 'mode ' + mode}, ${depth}-bit, ${comp ? 'RLE' : 'raw'} (merged composite)`, note: mode === 9 ? 'Lab image shown as lightness only.' : null };
  };

  /* ======================= TIFF (incl. TIFF-based RAW containers) ======================= */
  /** TIFF LZW (MSB-first, "early change"), prefix/suffix tables – no per-code allocations. */
  function lzwDecode(src, expected) {
    const out = new Uint8Array(expected), prefix = new Int32Array(4096), suffix = new Uint8Array(4096), first = new Uint8Array(4096), len = new Int32Array(4096);
    for (let i = 0; i < 256; i++) { prefix[i] = -1; suffix[i] = i; first[i] = i; len[i] = 1; }
    let op = 0, bitPos = 0, width = 9, next = 258, prev = -1;
    const total = src.length * 8;
    const emit = (code) => {
      const l = len[code]; if (op + l > expected) { let c = code, k = l; while (c >= 0 && k > 0) { k--; if (op + k < expected) out[op + k] = suffix[c]; c = prefix[c]; } op = expected; return; }
      let c = code; for (let k = l - 1; k >= 0; k--) { out[op + k] = suffix[c]; c = prefix[c]; } op += l;
    };
    while (op < expected && bitPos + width <= total) {
      let code = 0;
      for (let k = 0; k < width; k++) { const b = bitPos + k; code = (code << 1) | ((src[b >> 3] >> (7 - (b & 7))) & 1); }
      bitPos += width;
      if (code === 257) break;
      if (code === 256) { width = 9; next = 258; prev = -1; continue; }
      if (prev < 0) { if (code > 255) break; emit(code); prev = code; continue; }
      let fc;
      if (code < next) fc = first[code];
      else if (code === next) fc = first[prev];
      else break; // corrupt stream
      if (next < 4096) { prefix[next] = prev; suffix[next] = fc; first[next] = first[prev]; len[next] = len[prev] + 1; next++; }
      emit(code);
      prev = code;
      if (next + 1 >= 1 << width && width < 12) width++;
    }
    return out;
  }
  function packBits(src, expected) {
    const out = new Uint8Array(expected); let p = 0, o = 0;
    while (p < src.length && o < expected) {
      const n = (src[p++] << 24) >> 24;
      if (n >= 0) { for (let i = 0; i <= n && o < expected; i++) out[o++] = src[p++]; }
      else if (n !== -128) { const v = src[p++]; for (let i = 0; i < 1 - n && o < expected; i++) out[o++] = v; }
    }
    return out;
  }
  /** Read the IFD list of a TIFF (chained IFDs + SubIFDs), returning tag maps. */
  function tiffIFDs(u8) {
    const le = u8[0] === 0x49;
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const magic = dv.getUint16(2, le);
    if (magic === 43) throw new Error('BigTIFF is not supported');
    const sizes = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
    const ifds = [], seen = new Set();
    const readIFD = (off, depth) => {
      if (!off || off + 2 > u8.length || seen.has(off) || ifds.length > 64 || depth > 3) return;
      seen.add(off);
      const n = dv.getUint16(off, le), t = {};
      if (n > 1000 || off + 2 + n * 12 > u8.length) return;
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12, tag = dv.getUint16(e, le), type = dv.getUint16(e + 2, le), cnt = dv.getUint32(e + 4, le), sz = sizes[type];
        if (!sz || cnt > 1e7) continue;
        let p = e + 8; if (sz * cnt > 4) p = dv.getUint32(e + 8, le);
        if (p + sz * cnt > u8.length) continue;
        if (tag === 347) { t[tag] = u8.subarray(p, p + sz * cnt); continue; }
        const v = [];
        for (let k = 0; k < Math.min(cnt, 1 << 20); k++) {
          const q = p + k * sz;
          v.push(type === 3 || type === 8 ? dv.getUint16(q, le) : type === 4 || type === 9 || type === 13 ? dv.getUint32(q, le) : type === 5 ? dv.getUint32(q, le) / (dv.getUint32(q + 4, le) || 1) : type === 11 ? dv.getFloat32(q, le) : u8[q]);
        }
        t[tag] = v;
      }
      ifds.push(t);
      if (t[330]) for (const s of t[330]) readIFD(s, depth + 1);
      readIFD(dv.getUint32(off + 2 + n * 12, le), depth);
    };
    readIFD(dv.getUint32(4, le), 0);
    return { ifds, le };
  }
  /** Decode the largest decodable image of a TIFF. helpers: { inflate, decodeJPEG } */
  D.tiff = async function (u8, helpers) {
    const { ifds, le } = tiffIFDs(u8);
    const cands = ifds.filter((t) => t[256] && t[257] && (t[273] || t[324])).sort((a, b) => b[256][0] * b[257][0] - a[256][0] * a[257][0]);
    if (!cands.length) throw new Error('No image data found in TIFF');
    let lastErr = null;
    for (const t of cands) {
      try { return await tiffImage(u8, t, le, helpers); } catch (e) { lastErr = e; }
    }
    throw lastErr;
  };
  async function tiffImage(u8, t, le, helpers) {
    const w = t[256][0], h = t[257][0], comp = (t[259] || [1])[0], photo = (t[262] || [comp === 7 ? 6 : 1])[0];
    const spp = (t[277] || [1])[0], bits = (t[258] || [1])[0], planar = (t[284] || [1])[0], pred = (t[317] || [1])[0], fmt = (t[339] || [1])[0];
    if (photo === 32803 || photo === 34892) throw new Error('Raw sensor (CFA) data – not a viewable image');
    const tiled = !!t[324], tw = tiled ? t[322][0] : w, th = tiled ? t[323][0] : (t[278] || [h])[0];
    const offs = tiled ? t[324] : t[273], cnts = tiled ? t[325] : t[279];
    if (!offs || !cnts) throw new Error('TIFF without strip/tile byte counts');
    const out = alloc(w, h);
    const across = tiled ? Math.ceil(w / tw) : 1, perPlane = tiled ? across * Math.ceil(h / th) : Math.ceil(h / th);
    const comps = { 1: 'uncompressed', 5: 'LZW', 7: 'JPEG', 8: 'Deflate', 32946: 'Deflate', 32773: 'PackBits', 6: 'old-style JPEG' };
    const codec = `TIFF ${comps[comp] || 'compression ' + comp}, ${bits}-bit × ${spp}${tiled ? ', tiled' : ''}`;
    if (comp === 7 || comp === 6) {
      if (!helpers || !helpers.decodeJPEG) throw new Error('JPEG-in-TIFF needs the browser JPEG decoder');
      if (comp === 6 && t[513] && t[514]) { const o = t[513][0], l = t[514][0]; const r = await helpers.decodeJPEG(u8.subarray(o, o + l)); return { width: r.width, height: r.height, data: r.data, codec: 'TIFF old-style JPEG' }; }
      const tables = t[347];
      for (let i = 0; i < offs.length; i++) {
        let seg = u8.subarray(offs[i], offs[i] + cnts[i]);
        if (tables && tables.length > 4 && seg[0] === 0xff && seg[1] === 0xd8) { const m = new Uint8Array(tables.length - 2 + seg.length - 2); m.set(tables.subarray(0, tables.length - 2)); m.set(seg.subarray(2), tables.length - 2); seg = m; }
        if (photo === 2) seg = addAdobeRGB(seg);
        const r = await helpers.decodeJPEG(seg);
        const x0 = tiled ? (i % across) * tw : 0, y0 = tiled ? Math.floor(i / across) * th : i * th;
        blit(out, w, h, r, x0, y0);
      }
      return { width: w, height: h, data: out, codec };
    }
    const bpp = bits * (planar === 1 ? spp : 1), rowB = Math.ceil((tw * bpp) / 8);
    const getChunk = async (i, rows) => {
      const exp = rowB * rows, src = u8.subarray(offs[i], Math.min(u8.length, offs[i] + cnts[i]));
      let d;
      if (comp === 1) d = src;
      else if (comp === 5) d = lzwDecode(src, exp);
      else if (comp === 32773) d = packBits(src, exp);
      else if (comp === 8 || comp === 32946) { if (!helpers || !helpers.inflate) throw new Error('Deflate needs DecompressionStream'); d = await helpers.inflate(src); if (!d) throw new Error('Deflate stream is corrupt'); }
      else throw new Error('Unsupported TIFF compression ' + comp);
      if (d.length < exp) { const z = new Uint8Array(exp); z.set(d); d = z; }
      if (pred === 2) {
        const cs = planar === 1 ? spp : 1;
        if (bits === 8) { for (let y = 0; y < rows; y++) for (let x = cs; x < tw * cs; x++) d[y * rowB + x] = (d[y * rowB + x] + d[y * rowB + x - cs]) & 255; }
        else if (bits === 16) { const dv = new DataView(d.buffer, d.byteOffset, d.byteLength); for (let y = 0; y < rows; y++) for (let x = cs; x < tw * cs; x++) { const a = y * rowB + x * 2; dv.setUint16(a, (dv.getUint16(a, le) + dv.getUint16(a - cs * 2, le)) & 0xffff, le); } }
      } else if (pred === 3) throw new Error('Floating-point predictor is not supported');
      return d;
    };
    const cmap = t[320];
    const cmapN = cmap ? cmap.length / 3 : 0;
    const extra = Math.max(0, spp - (photo === 2 ? 3 : photo === 5 ? 4 : 1)), hasAlpha = extra > 0 && t[338] && (t[338][0] === 1 || t[338][0] === 2);
    let fmax = 1;
    for (let pl = 0; pl < (planar === 2 ? spp : 1); pl++) {
      for (let i = 0; i < perPlane; i++) {
        const ci = pl * perPlane + i; if (ci >= offs.length) break;
        const x0 = tiled ? (i % across) * tw : 0, y0 = tiled ? Math.floor(i / across) * th : i * th;
        const rows = tiled ? th : Math.min(th, h - y0);
        if (rows <= 0) continue;
        const d = await getChunk(ci, rows);
        const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
        const sampleAt = (y, x, s) => {
          if (bits === 8) return d[y * rowB + x * (planar === 1 ? spp : 1) + s];
          if (bits === 16) return dv.getUint16(y * rowB + (x * (planar === 1 ? spp : 1) + s) * 2, le) >> 8;
          if (bits === 32) { const a = y * rowB + (x * (planar === 1 ? spp : 1) + s) * 4; if (fmt === 3) { const f = dv.getFloat32(a, le); return toneLinear(f / fmax); } return dv.getUint32(a, le) >>> 24; }
          const bi = (x * (planar === 1 ? spp : 1) + s) * bits, byte = d[y * rowB + (bi >> 3)], v = (byte >> (8 - bits - (bi & 7))) & ((1 << bits) - 1);
          return photo === 3 ? v : Math.round((v * 255) / ((1 << bits) - 1));
        };
        if (bits === 32 && fmt === 3 && pl === 0 && i === 0) { let m = 0; for (let k = 0; k < Math.min(d.length / 4, 1e6); k++) { const f = dv.getFloat32(k * 4, le); if (isFinite(f) && f > m) m = f; } fmax = m > 1 ? m : 1; }
        for (let y = 0; y < rows; y++) {
          const Y = y0 + y; if (Y >= h) break;
          for (let x = 0; x < tw; x++) {
            const X = x0 + x; if (X >= w) break;
            const o = (Y * w + X) * 4;
            if (planar === 2) { const v = sampleAt(y, x, 0); if (pl < 3) out[o + pl] = v; else if (pl === 3 && hasAlpha) out[o + 3] = v; if (pl === 0) out[o + 3] = 255; continue; }
            if (photo === 2) { out[o] = sampleAt(y, x, 0); out[o + 1] = sampleAt(y, x, 1); out[o + 2] = sampleAt(y, x, 2); out[o + 3] = hasAlpha ? sampleAt(y, x, 3) : 255; }
            else if (photo === 3 && cmap) { const v = Math.min(cmapN - 1, sampleAt(y, x, 0)); out[o] = cmap[v] >> 8; out[o + 1] = cmap[cmapN + v] >> 8; out[o + 2] = cmap[2 * cmapN + v] >> 8; out[o + 3] = 255; }
            else if (photo === 5) { const c = sampleAt(y, x, 0), m = sampleAt(y, x, 1), yy = sampleAt(y, x, 2), k = sampleAt(y, x, 3); out[o] = ((255 - c) * (255 - k)) / 255; out[o + 1] = ((255 - m) * (255 - k)) / 255; out[o + 2] = ((255 - yy) * (255 - k)) / 255; out[o + 3] = 255; }
            else if (photo === 0 || photo === 1) { let v = sampleAt(y, x, 0); if (photo === 0) v = 255 - v; out[o] = out[o + 1] = out[o + 2] = v; out[o + 3] = hasAlpha ? sampleAt(y, x, 1) : 255; }
            else throw new Error('Unsupported TIFF photometric interpretation ' + photo);
          }
        }
      }
    }
    return { width: w, height: h, data: out, codec, note: bits === 32 && fmt === 3 ? 'Floating-point samples were tone-mapped to 8 bit.' : bits === 16 ? '16-bit samples were reduced to 8 bit for analysis.' : null };
  }
  function blit(out, w, h, r, x0, y0) {
    for (let y = 0; y < r.height; y++) { const Y = y0 + y; if (Y >= h) break; for (let x = 0; x < r.width; x++) { const X = x0 + x; if (X >= w) break; const s = (y * r.width + x) * 4, d = (Y * w + X) * 4; out[d] = r.data[s]; out[d + 1] = r.data[s + 1]; out[d + 2] = r.data[s + 2]; out[d + 3] = 255; } }
  }
  /** Mark a JPEG as RGB (no YCbCr transform) by inserting an Adobe APP14 segment with transform 0. */
  function addAdobeRGB(seg) {
    const app = new Uint8Array([0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0]);
    const m = new Uint8Array(seg.length + app.length); m.set(seg.subarray(0, 2)); m.set(app, 2); m.set(seg.subarray(2), 2 + app.length); return m;
  }

  /* ======================= ICO / CUR ======================= */
  /** Returns the bytes of the best entry as a standalone PNG or BMP file. */
  D.icoEntry = function (u8) {
    need(u8, 6, 'ICO header');
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), n = dv.getUint16(4, true);
    if (!n || n > 512) throw new Error('Invalid ICO directory');
    need(u8, 6 + n * 16, 'ICO directory');
    let best = null;
    for (let i = 0; i < n; i++) {
      const e = 6 + i * 16, w = u8[e] || 256, h = u8[e + 1] || 256, bpp = dv.getUint16(e + 6, true), size = dv.getUint32(e + 8, true), off = dv.getUint32(e + 12, true);
      if (off + size > u8.length) continue;
      const score = w * h * 64 + bpp;
      if (!best || score > best.score) best = { w, h, bpp, size, off, score };
    }
    if (!best) throw new Error('ICO entries point outside the file');
    const d = u8.subarray(best.off, best.off + best.size);
    if (d[0] === 0x89 && d[1] === 0x50) return { bytes: d, type: 'image/png', w: best.w, h: best.h, entries: n };
    // DIB → BMP file: halve the height (XOR + AND masks) and prepend a file header
    const ddv = new DataView(d.buffer, d.byteOffset, d.byteLength), hs = ddv.getUint32(0, true), bc = ddv.getUint16(14, true), clr = ddv.getUint32(32, true);
    const pal = bc <= 8 ? (clr || 1 << bc) * 4 : 0;
    const bmp = new Uint8Array(14 + d.length), bdv = new DataView(bmp.buffer);
    bmp[0] = 0x42; bmp[1] = 0x4d; bdv.setUint32(2, bmp.length, true); bdv.setUint32(10, 14 + hs + pal, true);
    bmp.set(d, 14); bdv.setInt32(14 + 8, Math.floor(ddv.getInt32(8, true) / 2), true);
    return { bytes: bmp, type: 'image/bmp', w: best.w, h: best.h, entries: n };
  };

  /* ======================= embedded JPEG previews (RAW files, unknown containers) ======================= */
  /** Find complete JPEG streams inside any container, largest first. Only baseline/progressive (lossless SOF3 = raw sensor data). */
  FX.findEmbeddedJPEGs = function (u8, limit) {
    const found = [];
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    for (let i = 0; i + 4 < u8.length && found.length < (limit || 32); i++) {
      if (u8[i] !== 0xff || u8[i + 1] !== 0xd8 || u8[i + 2] !== 0xff) continue;
      let p = i + 2, w = 0, h = 0, ok = false, sof = 0;
      for (let guard = 0; guard < 400 && p + 4 <= u8.length; guard++) {
        if (u8[p] !== 0xff) break;
        const m = u8[p + 1];
        if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { p += 2; continue; }
        if (m === 0xff) { p++; continue; }
        const len = dv.getUint16(p + 2);
        if (len < 2) break;
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) { sof = m; h = dv.getUint16(p + 5); w = dv.getUint16(p + 7); }
        if (m === 0xda) {
          let q = p + 2 + len;
          while (q + 1 < u8.length) { if (u8[q] === 0xff && u8[q + 1] === 0xd9) { ok = true; break; } q++; }
          if (ok) found.push({ offset: i, length: q + 2 - i, width: w, height: h, sof });
          i = ok ? q + 1 : i;
          break;
        }
        p += 2 + len;
      }
    }
    return found.filter((f) => f.width && f.height && (f.sof === 0xc0 || f.sof === 0xc1 || f.sof === 0xc2)).sort((a, b) => b.width * b.height - a.width * a.height);
  };
  FX.tiffIFDs = tiffIFDs;
})(typeof window !== 'undefined' ? window : globalThis);
