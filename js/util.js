/* Image Forensics Tool – shared utilities (DOM-free, unit-testable in Node) */
(function (g) {
  'use strict';
  const FX = (g.FX = g.FX || {});

  /* ---------- generic helpers ---------- */
  FX.esc = (s) =>
    String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  FX.tick = () => new Promise((r) => setTimeout(r, 0));
  FX.clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  FX.sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]; return s; };
  FX.mean = (a) => (a.length ? FX.sum(a) / a.length : 0);
  FX.std = (a, m) => {
    if (!a.length) return 0;
    m = m === undefined ? FX.mean(a) : m;
    let s = 0;
    for (let i = 0; i < a.length; i++) s += (a[i] - m) * (a[i] - m);
    return Math.sqrt(s / a.length);
  };
  FX.median = (a) => {
    if (!a.length) return 0;
    const b = Array.from(a).sort((x, y) => x - y);
    const h = b.length >> 1;
    return b.length % 2 ? b[h] : (b[h - 1] + b[h]) / 2;
  };
  FX.mad = (a, med) => {
    med = med === undefined ? FX.median(a) : med;
    return FX.median(Array.from(a, (v) => Math.abs(v - med)));
  };
  /** robust z-scores (median / MAD) */
  FX.robustZ = (a) => {
    const m = FX.median(a);
    let d = FX.mad(a, m) * 1.4826;
    if (d < 1e-9) d = FX.std(a) || 1e-9;
    return Array.from(a, (v) => (v - m) / d);
  };
  FX.percentile = (a, p) => {
    if (!a.length) return 0;
    const b = Array.from(a).sort((x, y) => x - y);
    const i = FX.clamp(Math.round((p / 100) * (b.length - 1)), 0, b.length - 1);
    return b[i];
  };
  FX.fmtBytes = (n) => {
    if (!isFinite(n)) return '–';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(2) : n) + ' ' + u[i];
  };
  FX.hex = (n, w) => '0x' + n.toString(16).toUpperCase().padStart(w || 2, '0');
  FX.severityLabel = ['Clean', 'Low', 'Medium', 'High'];

  /* ---------- grayscale / resize / filters ---------- */
  FX.toGray = (img) => {
    const d = img.data, n = img.width * img.height, out = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) out[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    return out;
  };
  /** area-average resize of a single plane */
  FX.resizePlane = (src, w, h, nw, nh) => {
    const out = new Float32Array(nw * nh);
    const xs = w / nw, ys = h / nh;
    for (let y = 0; y < nh; y++) {
      const y0 = y * ys, y1 = Math.min(h, (y + 1) * ys);
      for (let x = 0; x < nw; x++) {
        const x0 = x * xs, x1 = Math.min(w, (x + 1) * xs);
        let acc = 0, wsum = 0;
        for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
          const wy = Math.min(yy + 1, y1) - Math.max(yy, y0);
          if (wy <= 0) continue;
          for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
            const wx = Math.min(xx + 1, x1) - Math.max(xx, x0);
            if (wx <= 0) continue;
            const wt = wx * wy;
            acc += src[yy * w + xx] * wt;
            wsum += wt;
          }
        }
        out[y * nw + x] = wsum ? acc / wsum : 0;
      }
    }
    return out;
  };
  FX.gaussKernel = (sigma) => {
    const r = Math.max(1, Math.ceil(sigma * 3));
    const k = new Float32Array(2 * r + 1);
    let s = 0;
    for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); s += k[i + r]; }
    for (let i = 0; i < k.length; i++) k[i] /= s;
    return k;
  };
  /** separable convolution with edge clamping */
  FX.blur = (src, w, h, sigma) => {
    const k = FX.gaussKernel(sigma), r = (k.length - 1) >> 1;
    const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let a = 0;
        for (let i = -r; i <= r; i++) a += src[row + FX.clamp(x + i, 0, w - 1)] * k[i + r];
        tmp[row + x] = a;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let a = 0;
        for (let i = -r; i <= r; i++) a += tmp[FX.clamp(y + i, 0, h - 1) * w + x] * k[i + r];
        out[y * w + x] = a;
      }
    }
    return out;
  };
  /** Sobel gradients on a gray plane: returns {gx, gy, mag} */
  FX.sobel = (g, w, h) => {
    const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const a = g[i - w - 1], b = g[i - w], c = g[i - w + 1], d = g[i - 1], f = g[i + 1], gg = g[i + w - 1], hh = g[i + w], ii = g[i + w + 1];
        const sx = -a + c - 2 * d + 2 * f - gg + ii;
        const sy = -a - 2 * b - c + gg + 2 * hh + ii;
        gx[i] = sx; gy[i] = sy; mag[i] = Math.sqrt(sx * sx + sy * sy);
      }
    }
    return { gx, gy, mag };
  };

  /* ---------- colour maps ---------- */
  const HEAT = [[0, 0, 0], [60, 0, 110], [190, 30, 80], [255, 120, 0], [255, 220, 40], [255, 255, 255]];
  FX.heat = (t) => {
    t = (isFinite(t) ? FX.clamp(t, 0, 1) : 0) * (HEAT.length - 1);
    const i = Math.min(HEAT.length - 2, Math.floor(t)), f = t - i;
    const a = HEAT[i], b = HEAT[i + 1];
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  /** green → yellow → red (0..1) */
  FX.risk = (t) => {
    t = FX.clamp(t, 0, 1);
    return t < 0.5 ? [Math.round(60 + 390 * t), 200, 60] : [235, Math.round(200 - 340 * (t - 0.5)), 50];
  };

  /* ---------- statistics: chi-square survival function ---------- */
  function gammaln(x) {
    const c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    let y = x, t = x + 5.5;
    t -= (x + 0.5) * Math.log(t);
    let s = 1.000000000190015;
    for (let j = 0; j < 6; j++) s += c[j] / ++y;
    return -t + Math.log((2.5066282746310005 * s) / x);
  }
  function gammaQ(a, x) {
    if (x <= 0) return 1;
    const gln = gammaln(a), EPS = 1e-14, FPMIN = 1e-300;
    if (x < a + 1) {
      let ap = a, sum = 1 / a, del = sum;
      for (let n = 0; n < 2000; n++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * EPS) break; }
      return Math.max(0, 1 - sum * Math.exp(-x + a * Math.log(x) - gln));
    }
    let b = x + 1 - a, c = 1 / FPMIN, d = 1 / b, h = d;
    for (let i = 1; i < 2000; i++) {
      const an = -i * (i - a);
      b += 2;
      d = an * d + b; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = b + an / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      const del = d * c;
      h *= del;
      if (Math.abs(del - 1) < EPS) break;
    }
    return Math.min(1, Math.exp(-x + a * Math.log(x) - gln) * h);
  }
  /** P(X >= x) for chi-square with df degrees of freedom */
  FX.chi2sf = (x, df) => (df <= 0 ? 1 : gammaQ(df / 2, x / 2));

  /* ---------- FFT / DCT ---------- */
  FX.fft1d = (re, im) => {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (let len = 2; len <= n; len <<= 1) {
      const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
      for (let i = 0; i < n; i += len) {
        let cr = 1, ci = 0;
        for (let k = 0; k < half; k++) {
          const a = i + k, b = a + half;
          const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti;
          re[a] += tr; im[a] += ti;
          const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
        }
      }
    }
  };
  FX.fft2d = (re, im, n) => {
    const rr = new Float64Array(n), ri = new Float64Array(n);
    for (let y = 0; y < n; y++) {
      for (let x = 0; x < n; x++) { rr[x] = re[y * n + x]; ri[x] = im[y * n + x]; }
      FX.fft1d(rr, ri);
      for (let x = 0; x < n; x++) { re[y * n + x] = rr[x]; im[y * n + x] = ri[x]; }
    }
    for (let x = 0; x < n; x++) {
      for (let y = 0; y < n; y++) { rr[y] = re[y * n + x]; ri[y] = im[y * n + x]; }
      FX.fft1d(rr, ri);
      for (let y = 0; y < n; y++) { re[y * n + x] = rr[y]; im[y * n + x] = ri[y]; }
    }
  };
  FX.dctMatrix = (N) => {
    const C = new Float64Array(N * N);
    for (let k = 0; k < N; k++) {
      const a = k === 0 ? Math.sqrt(1 / N) : Math.sqrt(2 / N);
      for (let n = 0; n < N; n++) C[k * N + n] = a * Math.cos(((2 * n + 1) * k * Math.PI) / (2 * N));
    }
    return C;
  };
  /** 2-D DCT-II of an NxN block (row-major Float64Array) */
  FX.dct2 = (block, C, N, out, tmp) => {
    tmp = tmp || new Float64Array(N * N);
    for (let u = 0; u < N; u++)
      for (let x = 0; x < N; x++) { let s = 0; for (let k = 0; k < N; k++) s += C[u * N + k] * block[k * N + x]; tmp[u * N + x] = s; }
    for (let u = 0; u < N; u++)
      for (let v = 0; v < N; v++) { let s = 0; for (let k = 0; k < N; k++) s += tmp[u * N + k] * C[v * N + k]; out[u * N + v] = s; }
    return out;
  };

  /* ---------- hashing ---------- */
  FX.md5 = (u8) => {
    const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    const len = u8.length, padLen = (((len + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(u8); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, (len << 3) >>> 0, true);
    dv.setUint32(padLen - 4, Math.floor(len / 536870912), true);
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    const M = new Int32Array(16);
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) M[i] = dv.getInt32(off + i * 4, true);
      let A = a0, B = b0, C = c0, D = d0;
      for (let i = 0; i < 64; i++) {
        let F, gI;
        if (i < 16) { F = (B & C) | (~B & D); gI = i; }
        else if (i < 32) { F = (D & B) | (~D & C); gI = (5 * i + 1) & 15; }
        else if (i < 48) { F = B ^ C ^ D; gI = (3 * i + 5) & 15; }
        else { F = C ^ (B | ~D); gI = (7 * i) & 15; }
        F = (F + A + K[i] + M[gI]) | 0;
        A = D; D = C; C = B;
        const s = S[((i >> 4) << 2) | (i & 3)];
        B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    const out = new DataView(new ArrayBuffer(16));
    out.setInt32(0, a0, true); out.setInt32(4, b0, true); out.setInt32(8, c0, true); out.setInt32(12, d0, true);
    return Array.from(new Uint8Array(out.buffer), (b) => b.toString(16).padStart(2, '0')).join('');
  };
  FX.sha256 = (u8) => {
    const K = new Uint32Array(64);
    let n = 2, c = 0;
    while (c < 64) {
      let prime = true;
      for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
      if (prime) { K[c++] = (Math.cbrt(n) % 1) * 4294967296; }
      n++;
    }
    const H = new Uint32Array(8);
    n = 2; c = 0;
    while (c < 8) {
      let prime = true;
      for (let i = 2; i * i <= n; i++) if (n % i === 0) { prime = false; break; }
      if (prime) { H[c++] = (Math.sqrt(n) % 1) * 4294967296; }
      n++;
    }
    const len = u8.length, padLen = (((len + 8) >> 6) + 1) << 6;
    const buf = new Uint8Array(padLen);
    buf.set(u8); buf[len] = 0x80;
    const dv = new DataView(buf.buffer);
    dv.setUint32(padLen - 8, Math.floor(len / 536870912), false);
    dv.setUint32(padLen - 4, (len << 3) >>> 0, false);
    const W = new Uint32Array(64);
    const rotr = (x, k) => (x >>> k) | (x << (32 - k));
    for (let off = 0; off < padLen; off += 64) {
      for (let i = 0; i < 16; i++) W[i] = dv.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
      }
      let [a, b, cc, d, e, f, gg, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & gg);
        const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const mj = (a & b) ^ (a & cc) ^ (b & cc);
        const t2 = (S0 + mj) >>> 0;
        h = gg; gg = f; f = e; e = (d + t1) >>> 0; d = cc; cc = b; b = a; a = (t1 + t2) >>> 0;
      }
      H[0] += a; H[1] += b; H[2] += cc; H[3] += d; H[4] += e; H[5] += f; H[6] += gg; H[7] += h;
    }
    return Array.from(H, (x) => x.toString(16).padStart(8, '0')).join('');
  };
  FX.crc32 = (() => {
    let T;
    return (u8, start, end) => {
      if (!T) { T = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; } }
      let c = 0xffffffff;
      for (let i = start; i < end; i++) c = T[(c ^ u8[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
  })();

  /* ---------- text helpers ---------- */
  FX.ascii = (u8, start, len) => {
    let s = '';
    const end = Math.min(u8.length, start + len);
    for (let i = start; i < end; i++) s += String.fromCharCode(u8[i]);
    return s;
  };
  FX.hexdump = (u8, start, len) => {
    const lines = [];
    const end = Math.min(u8.length, start + len);
    for (let o = start; o < end; o += 16) {
      let hx = '', as = '';
      for (let i = 0; i < 16; i++) {
        if (o + i < end) { const b = u8[o + i]; hx += b.toString(16).padStart(2, '0') + ' '; as += b >= 32 && b < 127 ? String.fromCharCode(b) : '.'; }
        else hx += '   ';
        if (i === 7) hx += ' ';
      }
      lines.push(o.toString(16).padStart(8, '0') + '  ' + hx + ' |' + as + '|');
    }
    return lines.join('\n');
  };
  /** circular (axial or directional) statistics. angles in radians; k=2 for axial data */
  FX.circular = (angles, weights, k) => {
    k = k || 1;
    let c = 0, s = 0, w = 0;
    for (let i = 0; i < angles.length; i++) {
      const wt = weights ? weights[i] : 1;
      c += wt * Math.cos(k * angles[i]);
      s += wt * Math.sin(k * angles[i]);
      w += wt;
    }
    if (!w) return { mean: 0, R: 0 };
    return { mean: Math.atan2(s, c) / k, R: Math.sqrt(c * c + s * s) / w };
  };
})(typeof window !== 'undefined' ? window : globalThis);
