/* Image Forensics Tool – analysis algorithms (DOM-free; operate on {data,width,height} RGBA images) */
(function (g) {
  'use strict';
  const FX = (g.FX = g.FX || {});
  const { clamp } = FX;

  /* ============ Histogram ============ */
  FX.histogramAnalysis = function (img) {
    const d = img.data, n = img.width * img.height;
    const H = { r: new Uint32Array(256), g: new Uint32Array(256), b: new Uint32Array(256), l: new Uint32Array(256) };
    const step = n > 12e6 ? Math.ceil(n / 12e6) : 1;
    const uniq = new Set();
    let cnt = 0;
    for (let i = 0; i < n; i += step) {
      const j = i * 4, r = d[j], gg = d[j + 1], b = d[j + 2];
      H.r[r]++; H.g[gg]++; H.b[b]++;
      H.l[Math.round(0.299 * r + 0.587 * gg + 0.114 * b)]++;
      if (uniq.size < 2e6) uniq.add((r << 16) | (gg << 8) | b);
      cnt++;
    }
    const stats = {};
    const findings = [];
    for (const k of ['r', 'g', 'b', 'l']) {
      const h = H[k];
      let m = 0;
      for (let i = 0; i < 256; i++) m += i * h[i];
      m /= cnt;
      let v = 0, s3 = 0, s4 = 0, min = 255, max = 0;
      for (let i = 0; i < 256; i++) {
        if (!h[i]) continue;
        const dd = i - m;
        v += dd * dd * h[i]; s3 += dd * dd * dd * h[i]; s4 += dd * dd * dd * dd * h[i];
        if (i < min) min = i; if (i > max) max = i;
      }
      v /= cnt;
      const sd = Math.sqrt(v);
      let acc = 0, med = 0;
      for (let i = 0; i < 256; i++) { acc += h[i]; if (acc >= cnt / 2) { med = i; break; } }
      // gaps: empty bins inside the occupied range (excluding extreme tails)
      let lo = min, hi = max;
      let tail = 0;
      while (lo < hi && tail + h[lo] < cnt * 0.001) { tail += h[lo]; lo++; }
      tail = 0;
      while (hi > lo && tail + h[hi] < cnt * 0.001) { tail += h[hi]; hi--; }
      let empty = 0;
      for (let i = lo; i <= hi; i++) if (!h[i]) empty++;
      const gapRatio = hi > lo ? empty / (hi - lo + 1) : 0;
      stats[k] = { mean: m, std: sd, skew: sd ? s3 / cnt / (sd * sd * sd) : 0, kurt: sd ? s4 / cnt / (v * v) - 3 : 0, min, max, median: med,
        clipLow: (h[0] / cnt) * 100, clipHigh: (h[255] / cnt) * 100, gapRatio, occupied: hi - lo + 1 };
    }
    const gapAvg = (stats.r.gapRatio + stats.g.gapRatio + stats.b.gapRatio) / 3;
    const clipMax = Math.max(stats.r.clipHigh, stats.g.clipHigh, stats.b.clipHigh, stats.r.clipLow, stats.g.clipLow, stats.b.clipLow);
    let severity = 0;
    if (gapAvg > 0.25 && stats.l.occupied > 100) { findings.push({ sev: 1, text: `Comb-shaped histogram: ${(gapAvg * 100).toFixed(0)}% of tonal levels inside the used range are empty. Typical after levels/curves/contrast stretching or histogram equalisation.` }); severity = 1; }
    if (clipMax > 5) findings.push({ sev: 0, text: `${clipMax.toFixed(1)}% of pixels are clipped to pure black/white in at least one channel (over/under-exposure or heavy contrast adjustment).` });
    return { hist: H, stats, uniqueColors: uniq.size, sampled: step > 1, pixels: cnt, gapAvg, severity, findings };
  };

  /* ============ Error Level Analysis ============ */
  /** orig, comp: ImageData-like of equal size. Returns magnitude plane + stats + tile analysis. */
  FX.elaCompute = function (orig, comp, opts) {
    opts = opts || {};
    const w = orig.width, h = orig.height, n = w * h;
    const mag = new Float32Array(n), a = orig.data, b = comp.data;
    let sum = 0, mx = 0;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const dr = Math.abs(a[j] - b[j]), dg = Math.abs(a[j + 1] - b[j + 1]), db = Math.abs(a[j + 2] - b[j + 2]);
      const m = (dr + dg + db) / 3;
      mag[i] = m; sum += m; if (m > mx) mx = m;
    }
    const mean = sum / n;
    let v = 0;
    for (let i = 0; i < n; i++) v += (mag[i] - mean) * (mag[i] - mean);
    const std = Math.sqrt(v / n);
    const sorted = Float32Array.from(mag).sort();
    const p99 = sorted[Math.floor(n * 0.99)], p50 = sorted[Math.floor(n * 0.5)];
    // tile analysis normalised by local texture
    const gray = FX.toGray(orig);
    const T = opts.tile || clamp(Math.round(Math.min(w, h) / 24), 8, 64);
    const gw = Math.max(1, Math.floor(w / T)), gh = Math.max(1, Math.floor(h / T));
    const vals = new Float32Array(gw * gh), raw = new Float32Array(gw * gh);
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      let e = 0, gr = 0, c = 0;
      for (let y = ty * T; y < (ty + 1) * T; y++) for (let x = tx * T; x < (tx + 1) * T; x++) {
        const i = y * w + x; e += mag[i]; c++;
        if (x + 1 < w && y + 1 < h) gr += Math.abs(gray[i] - gray[i + 1]) + Math.abs(gray[i] - gray[i + w]);
      }
      raw[ty * gw + tx] = e / c;
      vals[ty * gw + tx] = e / c / (4 + gr / c);
    }
    const z = FX.robustZ(vals);
    const out = [];
    z.forEach((zz, i) => { if (zz > 3.5) out.push({ tx: i % gw, ty: (i / gw) | 0, z: zz, ela: raw[i] }); });
    return { w, h, mag, mean, std, max: mx, p99, p50, tile: T, gw, gh, tileVals: vals, tileZ: z, outliers: out, outlierFrac: out.length / (gw * gh) };
  };
  /** Render ELA magnitude into RGBA array. mode: 'gray' | 'heat' */
  FX.elaRender = function (mag, w, h, scale, mode) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0, j = 0; i < w * h; i++, j += 4) {
      const t = clamp((mag[i] * scale) / 255, 0, 1);
      if (mode === 'heat') { const c = FX.heat(t); out[j] = c[0]; out[j + 1] = c[1]; out[j + 2] = c[2]; }
      else { const v = t * 255; out[j] = out[j + 1] = out[j + 2] = v; }
      out[j + 3] = 255;
    }
    return out;
  };

  /* ============ Steganography ============ */
  function chiPairs(hist) {
    let chi = 0, pairs = 0;
    for (let k = 0; k < 128; k++) {
      const a = hist[2 * k], b = hist[2 * k + 1], e = (a + b) / 2;
      if (e >= 5) { chi += ((a - e) * (a - e)) / e; pairs++; }
    }
    return { chi, df: pairs - 1, pairs };
  }
  const F1 = (x) => x ^ 1, FM1 = (x) => ((x + 1) ^ 1) - 1;
  function rsGroups(plane, w, h, flip) {
    // returns fractions {RM,SM,RN,SN} for mask [0,1,1,0] (M) and [0,-1,-1,0] (N)
    const gw = (w >> 2);
    let RM = 0, SM = 0, RN = 0, SN = 0, total = 0;
    const x = [0, 0, 0, 0], xm = [0, 0, 0, 0], xn = [0, 0, 0, 0];
    for (let y = 0; y < h; y++) {
      for (let gx = 0; gx < gw; gx++) {
        const o = y * w + gx * 4;
        for (let k = 0; k < 4; k++) x[k] = flip ? plane[o + k] ^ 1 : plane[o + k];
        xm[0] = x[0]; xm[3] = x[3]; xm[1] = F1(x[1]); xm[2] = F1(x[2]);
        xn[0] = x[0]; xn[3] = x[3]; xn[1] = FM1(x[1]); xn[2] = FM1(x[2]);
        const f0 = Math.abs(x[1] - x[0]) + Math.abs(x[2] - x[1]) + Math.abs(x[3] - x[2]);
        const fm = Math.abs(xm[1] - xm[0]) + Math.abs(xm[2] - xm[1]) + Math.abs(xm[3] - xm[2]);
        const fn = Math.abs(xn[1] - xn[0]) + Math.abs(xn[2] - xn[1]) + Math.abs(xn[3] - xn[2]);
        if (fm > f0) RM++; else if (fm < f0) SM++;
        if (fn > f0) RN++; else if (fn < f0) SN++;
        total++;
      }
    }
    return total ? { RM: RM / total, SM: SM / total, RN: RN / total, SN: SN / total, total } : null;
  }
  function rsEstimate(plane, w, h) {
    const a = rsGroups(plane, w, h, false), b = rsGroups(plane, w, h, true);
    if (!a || !b || a.total < 200) return NaN;
    const d0 = a.RM - a.SM, dn0 = a.RN - a.SN, d1 = b.RM - b.SM, dn1 = b.RN - b.SN;
    const A = 2 * (d1 + d0), B = dn0 - dn1 - d1 - 3 * d0, C = d0 - dn0;
    let x;
    if (Math.abs(A) < 1e-12) x = Math.abs(B) < 1e-12 ? NaN : -C / B;
    else {
      const disc = B * B - 4 * A * C;
      if (disc < 0) return NaN;
      const s = Math.sqrt(disc), x1 = (-B + s) / (2 * A), x2 = (-B - s) / (2 * A);
      x = Math.abs(x1) < Math.abs(x2) ? x1 : x2;
    }
    const p = x / (x - 0.5);
    return isFinite(p) ? clamp(p, 0, 1) : NaN;
  }

  FX.stegoAnalysis = function (img, opts) {
    opts = opts || {};
    const w = img.width, h = img.height, n = w * h, d = img.data;
    const names = ['Red', 'Green', 'Blue'];
    const planes = [new Uint8Array(n), new Uint8Array(n), new Uint8Array(n)];
    for (let i = 0, j = 0; i < n; i++, j += 4) { planes[0][i] = d[j]; planes[1][i] = d[j + 1]; planes[2][i] = d[j + 2]; }
    const channels = [];
    const checkpoints = 10;
    for (let c = 0; c < 3; c++) {
      const p = planes[c], hist = new Uint32Array(256);
      const prog = [];
      let ones = 0, same = 0;
      let next = 1;
      for (let i = 0; i < n; i++) {
        hist[p[i]]++;
        const bit = p[i] & 1; ones += bit;
        if (i && (p[i - 1] & 1) === bit) same++;
        if (i + 1 === Math.floor((n * next) / checkpoints)) {
          const r = chiPairs(hist);
          prog.push({ frac: next / checkpoints, chi: r.chi, df: r.df, p: r.df >= 20 ? FX.chi2sf(r.chi, r.df) : NaN });
          next++;
        }
      }
      const full = prog[prog.length - 1] || { chi: 0, df: 0, p: NaN };
      const rs = rsEstimate(p, w, h);
      channels.push({ name: names[c], onesRatio: ones / n, adjacentSame: same / (n - 1), chiProgress: prog, chiFull: full, rsEstimate: rs });
    }
    // LSB text/file extraction (R,G,B interleaved)
    const maxBytes = 2048;
    const bytes = new Uint8Array(maxBytes);
    let bi = 0, acc = 0, nb = 0;
    outer: for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        acc = (acc << 1) | (planes[c][i] & 1); nb++;
        if (nb === 8) { bytes[bi++] = acc; acc = 0; nb = 0; if (bi >= maxBytes) break outer; }
      }
    }
    let printable = 0;
    for (let i = 0; i < bi; i++) if ((bytes[i] >= 32 && bytes[i] < 127) || bytes[i] === 10 || bytes[i] === 13) printable++;
    const magic = FX.ascii(bytes, 0, 8);
    let magicType = null;
    if (bytes[0] === 0x89 && magic.slice(1, 4) === 'PNG') magicType = 'PNG';
    else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) magicType = 'JPEG';
    else if (magic.startsWith('PK\x03\x04')) magicType = 'ZIP';
    else if (magic.startsWith('%PDF')) magicType = 'PDF';
    else if (magic.startsWith('GIF8')) magicType = 'GIF';
    else if (magic.startsWith('Rar!')) magicType = 'RAR';
    else if (bytes[0] === 0x1f && bytes[1] === 0x8b) magicType = 'GZIP';
    const textRatio = printable / bi;
    const extract = { bytes: bytes.slice(0, 256), printableRatio: textRatio, magicType, textPreview: FX.ascii(bytes, 0, 160).replace(/[^\x20-\x7e\n]/g, '·'), likelyHidden: !!magicType || textRatio > 0.92 };

    // verdict
    const findings = [];
    let sev = 0, score = 0;
    const rsVals = channels.map((c) => c.rsEstimate).filter((v) => !isNaN(v));
    const rsMax = rsVals.length ? Math.max(...rsVals) : NaN;
    const chiHits = channels.filter((c) => c.chiProgress.some((q, idx) => idx < 9 && q.p > 0.9) || c.chiFull.p > 0.5).length;
    if (chiHits >= 2) { findings.push({ sev: 2, text: 'Chi-square pairs-of-values test: LSB value pairs are statistically equalised in ' + chiHits + ' channels – a classic signature of sequential LSB embedding.' }); sev = Math.max(sev, 2); score = Math.max(score, 0.7); }
    if (!isNaN(rsMax) && rsMax > 0.15) {
      const s = rsMax > 0.35 ? 3 : 2;
      findings.push({ sev: s, text: `RS analysis estimates about ${(rsMax * 100).toFixed(0)}% of LSBs are modified (max over channels).` }); sev = Math.max(sev, s); score = Math.max(score, Math.min(1, rsMax * 1.6));
    }
    if (extract.likelyHidden) { findings.push({ sev: 3, text: magicType ? `The first LSB bits decode to a ${magicType} file signature.` : 'The first LSB bits decode to mostly printable text.' }); sev = 3; score = 1; }
    return { channels, extract, severity: sev, score, findings, rsMax };
  };

  /** Build a visual bit-plane image (RGBA). channel: 0,1,2 or 'gray'; bit 0-7 */
  FX.bitPlane = function (img, channel, bit) {
    const n = img.width * img.height, d = img.data, out = new Uint8ClampedArray(n * 4);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const v = channel === 'gray' ? Math.round(0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) : d[j + channel];
      const o = ((v >> bit) & 1) * 255;
      out[j] = out[j + 1] = out[j + 2] = o; out[j + 3] = 255;
    }
    return out;
  };

  /* ============ Compression / JPEG grid ============ */
  /** Per-offset blockiness of the 8x8 grid. Returns best horizontal/vertical offsets. */
  FX.blockiness = function (gray, w, h) {
    const col = new Float64Array(w), row = new Float64Array(h);
    for (let y = 0; y < h; y++) for (let x = 1; x < w; x++) col[x] += Math.abs(gray[y * w + x] - gray[y * w + x - 1]);
    for (let y = 1; y < h; y++) for (let x = 0; x < w; x++) row[y] += Math.abs(gray[y * w + x] - gray[(y - 1) * w + x]);
    const ox = new Float64Array(8), oy = new Float64Array(8), cx = new Float64Array(8), cy = new Float64Array(8);
    for (let x = 1; x < w; x++) { ox[x & 7] += col[x]; cx[x & 7]++; }
    for (let y = 1; y < h; y++) { oy[y & 7] += row[y]; cy[y & 7]++; }
    for (let i = 0; i < 8; i++) { ox[i] /= cx[i] || 1; oy[i] /= cy[i] || 1; }
    const mx = FX.mean(ox), my = FX.mean(oy);
    let bx = 0, by = 0;
    for (let i = 1; i < 8; i++) { if (ox[i] > ox[bx]) bx = i; if (oy[i] > oy[by]) by = i; }
    // x & 7 === 0 means a transition between pixel 8k-1 and 8k, i.e. aligned grid
    return { colProfile: Array.from(ox), rowProfile: Array.from(oy), offsetX: bx, offsetY: by, strengthX: ox[bx] / (mx || 1), strengthY: oy[by] / (my || 1) };
  };
  /** Tile-wise grid detection; flags tiles whose grid phase disagrees with the dominant phase. */
  FX.blockMap = function (gray, w, h, T) {
    T = T || 64;
    const gw = Math.floor(w / T), gh = Math.floor(h / T);
    if (gw < 2 || gh < 2) return null;
    const tiles = [];
    const votes = new Map();
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const sub = new Float32Array(T * T);
      for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) sub[y * T + x] = gray[(ty * T + y) * w + tx * T + x];
      const b = FX.blockiness(sub, T, T);
      // global phase of this tile = (tile origin + local offset) mod 8; T is a multiple of 8 so offsets compare directly
      const ok = Math.min(b.strengthX, b.strengthY) > 1.08;
      const key = b.offsetX + ',' + b.offsetY;
      if (ok) votes.set(key, (votes.get(key) || 0) + 1);
      tiles.push({ tx, ty, ox: b.offsetX, oy: b.offsetY, ok, sx: b.strengthX, sy: b.strengthY, key });
    }
    let best = null, bc = 0;
    votes.forEach((c, k) => { if (c > bc) { bc = c; best = k; } });
    const valid = tiles.filter((t) => t.ok).length;
    const mismatched = tiles.filter((t) => t.ok && t.key !== best);
    return { gw, gh, T, tiles, dominant: best, valid, mismatched, mismatchFrac: valid ? mismatched.length / valid : 0 };
  };
  /** Double-quantisation periodicity test on low-frequency DCT coefficients of an aligned block grid. */
  FX.doubleQuant = function (gray, w, h, qnat, ox, oy) {
    const C = FX.dctMatrix(8), blk = new Float64Array(64), out = new Float64Array(64), tmp = new Float64Array(64);
    const positions = [[0, 1], [1, 0], [1, 1], [0, 2], [2, 0], [1, 2], [2, 1]].filter(([u, v]) => qnat[u * 8 + v] >= 3);
    if (!positions.length) return { score: 0, perCoef: [], usable: false };
    const R = 30, hists = positions.map(() => new Float64Array(2 * R + 1));
    const bw = Math.floor((w - ox) / 8), bh = Math.floor((h - oy) / 8);
    const total = bw * bh, stride = Math.max(1, Math.floor(Math.sqrt(total / 30000)));
    let used = 0;
    for (let by = 0; by < bh; by += stride) for (let bx = 0; bx < bw; bx += stride) {
      let mean = 0;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const v = gray[(oy + by * 8 + y) * w + ox + bx * 8 + x] - 128; blk[y * 8 + x] = v; mean += v; }
      FX.dct2(blk, C, 8, out, tmp);
      positions.forEach(([u, v], idx) => {
        const q = Math.round(out[u * 8 + v] / qnat[u * 8 + v]);
        if (q >= -R && q <= R) hists[idx][q + R]++;
      });
      used++;
    }
    const per = [];
    positions.forEach(([u, v], idx) => {
      const hh = hists[idx];
      // Normalised deviation of each bin from the mean of its neighbours, minus the Poisson-noise expectation.
      let acc = 0, wsum = 0;
      for (let i = 3; i < 2 * R - 2; i++) {
        if (Math.abs(i - R) <= 1) continue;
        const e = (hh[i - 1] + hh[i + 1]) / 2;
        if (e < 25) continue;
        const dev = Math.abs(hh[i] - e) / e;
        const noise = 0.8 * Math.sqrt(1.5 / e);
        acc += Math.max(0, dev - noise) * e; wsum += e;
      }
      per.push({ u, v, q: qnat[u * 8 + v], ratio: wsum > 200 ? acc / wsum : NaN, hist: Array.from(hh) });
    });
    const rs = per.map((p) => p.ratio).filter((x) => !isNaN(x));
    const score = rs.length ? FX.mean(rs) : NaN;
    return { score, perCoef: per, usable: rs.length > 0, blocks: used };
  };


  /* ============ Resampling (interpolation periodicity) ============ */
  function periodicPeak(sig) {
    const n0 = sig.length;
    let N = 1; while (N < n0) N <<= 1;
    const re = new Float64Array(N), im = new Float64Array(N);
    // detrend (moving average of 9) and window
    for (let i = 0; i < n0; i++) {
      let a = 0, c = 0; for (let k = -4; k <= 4; k++) { const j = i + k; if (j >= 0 && j < n0) { a += sig[j]; c++; } }
      re[i] = (sig[i] - a / c) * (0.5 - 0.5 * Math.cos((2 * Math.PI * (i + 0.5)) / n0));
    }
    FX.fft1d(re, im);
    const mag = [];
    for (let k = 1; k < N / 2; k++) mag.push(Math.hypot(re[k], im[k]));
    const med = FX.median(mag) || 1e-9;
    let best = 0, bf = 0;
    for (let k = 1; k < N / 2; k++) {
      const f = k / N;
      if (f < 0.02) continue;
      const nearJpeg = f < 0.47 && Math.abs(f * 8 - Math.round(f * 8)) < 0.12; // 1/8..3/8 JPEG grid harmonics (0.5 is kept: it reveals 2x upsampling)
      if (nearJpeg) continue;
      const v = mag[k - 1] / med;
      if (v > best) { best = v; bf = f; }
    }
    return { score: best, freq: bf };
  }
  FX.resamplingAnalysis = function (gray, w, h) {
    const col = new Float64Array(w - 2), row = new Float64Array(h - 2);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      col[x - 1] += Math.abs(gray[i - 1] - 2 * gray[i] + gray[i + 1]);
      row[y - 1] += Math.abs(gray[i - w] - 2 * gray[i] + gray[i + w]);
    }
    const a = periodicPeak(col), b = periodicPeak(row), best = a.score > b.score ? a : b;
    return { score: best.score, freq: best.freq, horizontal: a, vertical: b };
  };

  /* ============ Noise ============ */
  const IMM = [1, -2, 1, -2, 4, -2, 1, -2, 1];
  FX.immerkaerPlane = function (gray, w, h) {
    const out = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = Math.abs(gray[i - w - 1] - 2 * gray[i - w] + gray[i - w + 1] - 2 * gray[i - 1] + 4 * gray[i] - 2 * gray[i + 1] + gray[i + w - 1] - 2 * gray[i + w] + gray[i + w + 1]);
    }
    return out;
  };
  const IMM_K = Math.sqrt(Math.PI / 2) / 6;
  FX.noiseAnalysis = function (img) {
    const w = img.width, h = img.height, gray = FX.toGray(img);
    const conv = FX.immerkaerPlane(gray, w, h);
    let s = 0;
    for (let i = 0; i < conv.length; i++) s += conv[i];
    const sigma = (IMM_K * s) / ((w - 2) * (h - 2));
    // per-channel
    const chSigma = [];
    for (let c = 0; c < 3; c++) {
      const pl = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) pl[i] = img.data[i * 4 + c];
      const cv = FX.immerkaerPlane(pl, w, h);
      chSigma.push((IMM_K * FX.sum(cv)) / ((w - 2) * (h - 2)));
    }
    const T = clamp(Math.round(Math.min(w, h) / 20), 16, 64);
    const gw = Math.max(1, Math.floor(w / T)), gh = Math.max(1, Math.floor(h / T));
    const vals = new Float32Array(gw * gh), valid = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      let acc = 0, mean = 0, c = 0;
      for (let y = ty * T; y < (ty + 1) * T; y++) for (let x = tx * T; x < (tx + 1) * T; x++) {
        const i = y * w + x; mean += gray[i];
        if (y > 0 && y < h - 1 && x > 0 && x < w - 1) { acc += conv[i]; c++; }
      }
      mean /= T * T;
      const sg = c ? (IMM_K * acc) / c : 0;
      vals[ty * gw + tx] = sg;
      valid.push(mean > 6 && mean < 249);
    }
    const lv = Array.from(vals, (v) => Math.log(v + 0.05));
    const usable = lv.filter((_, i) => valid[i]);
    const med = FX.median(usable);
    let dev = FX.mad(usable, med) * 1.4826;
    if (dev < 0.05) dev = 0.05;
    const z = lv.map((v, i) => (valid[i] ? (v - med) / dev : 0));
    const outliers = [];
    z.forEach((zz, i) => { if (Math.abs(zz) > 3.5) outliers.push({ tx: i % gw, ty: (i / gw) | 0, z: zz, sigma: vals[i] }); });
    return { sigma, chSigma, T, gw, gh, tileSigma: vals, tileZ: z, tileValid: valid, medianSigma: Math.exp(med) - 0.05, outliers, outlierFrac: usable.length ? outliers.length / usable.length : 0, w, h };
  };
  /** Noise residual used for PRNU: W = gray - gaussian(gray), with per-row/column mean removed. */
  FX.noiseResidual = function (img) {
    const w = img.width, h = img.height, gray = FX.toGray(img);
    const bl = FX.blur(gray, w, h, 1.2);
    const W = new Float32Array(w * h);
    for (let i = 0; i < W.length; i++) W[i] = gray[i] - bl[i];
    return { W, I: bl, w, h };
  };
  function removeLinePattern(a, w, h) {
    for (let y = 0; y < h; y++) { let m = 0; for (let x = 0; x < w; x++) m += a[y * w + x]; m /= w; for (let x = 0; x < w; x++) a[y * w + x] -= m; }
    for (let x = 0; x < w; x++) { let m = 0; for (let y = 0; y < h; y++) m += a[y * w + x]; m /= h; for (let y = 0; y < h; y++) a[y * w + x] -= m; }
  }
  /** Maximum-likelihood PRNU fingerprint from reference residuals (arrays of {W,I}). */
  FX.prnuFingerprint = function (refs, w, h) {
    const num = new Float64Array(w * h), den = new Float64Array(w * h);
    for (const r of refs) for (let i = 0; i < num.length; i++) { num[i] += r.W[i] * r.I[i]; den[i] += r.I[i] * r.I[i]; }
    const K = new Float32Array(w * h);
    for (let i = 0; i < K.length; i++) K[i] = num[i] / (den[i] + 1e-6);
    removeLinePattern(K, w, h);
    return K;
  };
  FX.prnuCorrelate = function (res, K, w, h) {
    const a = Float32Array.from(res.W), b = new Float32Array(w * h);
    for (let i = 0; i < b.length; i++) b[i] = K[i] * res.I[i];
    removeLinePattern(a, w, h); removeLinePattern(b, w, h);
    let sa = 0, sb = 0, sab = 0;
    for (let i = 0; i < a.length; i++) { sa += a[i] * a[i]; sb += b[i] * b[i]; sab += a[i] * b[i]; }
    const ncc = sab / (Math.sqrt(sa * sb) + 1e-12);
    return { ncc, z: ncc * Math.sqrt(w * h) };
  };

  /* ============ Splicing: illumination + edges ============ */
  FX.illuminationAnalysis = function (img) {
    const w = img.width, h = img.height;
    const gray = FX.blur(FX.toGray(img), w, h, 1.5);
    const { gx, gy, mag } = FX.sobel(gray, w, h);
    const gw = 8, gh = Math.max(1, Math.round((8 * h) / w));
    const tw = Math.floor(w / gw), th = Math.floor(h / gh);
    const thr = FX.percentile(Array.from({ length: Math.min(mag.length, 50000) }, (_, i) => mag[Math.floor((i * mag.length) / 50000)]), 70);
    const tiles = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      let sx = 0, sy = 0, sm = 0, cnt = 0, bright = 0, rr = 0, bb = 0, np = 0;
      for (let y = ty * th; y < (ty + 1) * th; y++) for (let x = tx * tw; x < (tx + 1) * tw; x++) {
        const i = y * w + x; np++;
        bright += gray[i]; rr += img.data[i * 4]; bb += img.data[i * 4 + 2];
        if (mag[i] > thr) { sx += gx[i]; sy += gy[i]; sm += mag[i]; cnt++; }
      }
      const coherence = sm ? Math.hypot(sx, sy) / sm : 0;
      tiles.push({ tx, ty, angle: Math.atan2(sy, sx), coherence, edges: cnt / np, brightness: bright / np, rb: (rr + 1) / (bb + 1), usable: cnt / np > 0.04 && coherence > 0.08 });
    }
    const use = tiles.filter((t) => t.usable);
    const circ = FX.circular(use.map((t) => t.angle), use.map((t) => t.coherence), 1);
    use.forEach((t) => { let d = Math.abs(t.angle - circ.mean); if (d > Math.PI) d = 2 * Math.PI - d; t.dev = d; t.outlier = d > (2 * Math.PI) / 3 && circ.R > 0.3; });
    const rbz = FX.robustZ(tiles.map((t) => Math.log(t.rb)));
    tiles.forEach((t, i) => { t.rbz = rbz[i]; t.castOutlier = Math.abs(rbz[i]) > 3.5; });
    const dirOut = use.filter((t) => t.outlier).length, castOut = tiles.filter((t) => t.castOutlier).length;
    const consistency = use.length >= 4 ? 1 - Math.min(1, (dirOut / use.length) * 2) : NaN;
    return { tiles, gw, gh, tw, th, meanAngle: circ.mean, concentration: circ.R, usable: use.length, dirOutliers: dirOut, castOutliers: castOut, consistency, w, h };
  };

  FX.edgeAnalysis = function (img) {
    const w = img.width, h = img.height;
    const gray = FX.blur(FX.toGray(img), w, h, 0.8);
    const { mag } = FX.sobel(gray, w, h);
    const sample = [];
    for (let i = 0; i < mag.length; i += 7) sample.push(mag[i]);
    const thr = Math.max(40, FX.percentile(sample, 90));
    const edge = new Uint8Array(w * h);
    let ec = 0;
    for (let i = 0; i < mag.length; i++) if (mag[i] > thr) { edge[i] = 1; ec++; }
    const gw = 8, gh = Math.max(1, Math.round((8 * h) / w)), tw = Math.floor(w / gw), th = Math.floor(h / gh);
    const tiles = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      let e = 0, lap = 0, lap2 = 0, c = 0, em = 0;
      for (let y = Math.max(1, ty * th); y < Math.min(h - 1, (ty + 1) * th); y++) for (let x = Math.max(1, tx * tw); x < Math.min(w - 1, (tx + 1) * tw); x++) {
        const i = y * w + x;
        const l = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i];
        lap += l; lap2 += l * l; c++;
        if (edge[i]) { e++; em += mag[i]; }
      }
      const varLap = c ? lap2 / c - (lap / c) * (lap / c) : 0;
      tiles.push({ tx, ty, density: c ? e / c : 0, strength: e ? em / e : 0, focus: Math.log(varLap + 1) });
    }
    const fz = FX.robustZ(tiles.map((t) => t.focus));
    const dz = FX.robustZ(tiles.map((t) => t.density));
    tiles.forEach((t, i) => { t.focusZ = fz[i]; t.densityZ = dz[i]; t.outlier = Math.abs(fz[i]) > 3.5 && t.density > 0.005; });
    return { edge, w, h, edgePixels: ec, edgeDensity: ec / (w * h), threshold: thr, tiles, gw, gh, tw, th, outliers: tiles.filter((t) => t.outlier).length, mag };
  };

  /* ============ Copy-move ============ */
  FX.copyMove = function (gray, w, h, opts) {
    const B = opts.block || 8, sim = opts.similarity === undefined ? 0.95 : opts.similarity;
    const minShift = opts.minShift || B * 1.5, minCount = opts.minCount || 24;
    const stride = Math.max(1, Math.floor(B / 4));
    const T = (1 - sim) * 60 + 0.5, K = 10, varThr = opts.varThr === undefined ? 60 : opts.varThr;
    const C = FX.dctMatrix(B), blk = new Float64Array(B * B), out = new Float64Array(B * B), tmp = new Float64Array(B * B);
    const idx = [];
    for (let u = 0; u < 4; u++) for (let v = 0; v < 4; v++) if ((u || v) && u + v < 5) idx.push(u * B + v);
    const nf = idx.length;
    const px = [], py = [], feats = [];
    for (let y = 0; y + B <= h; y += stride) for (let x = 0; x + B <= w; x += stride) {
      let m = 0;
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = gray[(y + j) * w + x + i]; blk[j * B + i] = v; m += v; }
      m /= B * B;
      let vr = 0;
      for (let k = 0; k < B * B; k++) vr += (blk[k] - m) * (blk[k] - m);
      if (vr / (B * B) < varThr) continue;
      FX.dct2(blk, C, B, out, tmp);
      for (let k = 0; k < nf; k++) feats.push(out[idx[k]]);
      px.push(x); py.push(y);
    }
    const nb = px.length;
    const q = new Int16Array(nb * nf);
    for (let i = 0; i < nb * nf; i++) q[i] = Math.round(feats[i] / 6);
    const order = new Uint32Array(nb);
    for (let i = 0; i < nb; i++) order[i] = i;
    order.sort((a, b) => { for (let k = 0; k < nf; k++) { const d = q[a * nf + k] - q[b * nf + k]; if (d) return d; } return 0; });
    const shifts = new Map(), pairs = [];
    for (let i = 0; i < nb; i++) {
      const a = order[i];
      for (let j = i + 1; j < Math.min(nb, i + 1 + K); j++) {
        const b = order[j];
        let dx = px[b] - px[a], dy = py[b] - py[a];
        if (Math.hypot(dx, dy) < minShift) continue;
        let d2 = 0;
        for (let k = 0; k < nf; k++) { const dd = feats[a * nf + k] - feats[b * nf + k]; d2 += dd * dd; }
        if (Math.sqrt(d2 / nf) > T) continue;
        let s = a, t = b;
        if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; s = b; t = a; }
        const key = dx + ',' + dy;
        let e = shifts.get(key);
        if (!e) shifts.set(key, (e = { dx, dy, count: 0 }));
        e.count++;
        pairs.push([s, t, key]);
      }
    }
    // keep shift vectors with enough votes (neighbouring vectors within 1px merged by accumulating)
    const ranked = Array.from(shifts.values()).sort((a, b) => b.count - a.count);
    const keep = new Map();
    for (const s of ranked) if (s.count >= minCount) keep.set(s.dx + ',' + s.dy, s);
    const mask = new Uint8Array(w * h), matches = [];
    for (const [s, t, key] of pairs) {
      if (!keep.has(key)) continue;
      matches.push({ x1: px[s], y1: py[s], x2: px[t], y2: py[t], key });
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { mask[(py[s] + j) * w + px[s] + i] = 1; mask[(py[t] + j) * w + px[t] + i] = 2; }
    }
    let cov = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) cov++;
    const top = ranked[0] || null;
    return { blocks: nb, B, stride, pairs: pairs.length, shifts: Array.from(keep.values()), topShift: top, matches, mask, coverage: cov / (w * h), w, h, minCount };
  };

  /* ============ Frequency domain / synthetic-image cues ============ */
  FX.spectrumAnalysis = function (img) {
    const w = img.width, h = img.height;
    let N = 1;
    while (N * 2 <= Math.min(w, h, 512)) N *= 2;
    const gray = FX.toGray(img);
    const re = new Float64Array(N * N), im = new Float64Array(N * N);
    const x0 = (w - N) >> 1, y0 = (h - N) >> 1;
    let mean = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) mean += gray[(y0 + y) * w + x0 + x];
    mean /= N * N;
    for (let y = 0; y < N; y++) {
      const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * (y + 0.5)) / N);
      for (let x = 0; x < N; x++) {
        const wx = 0.5 - 0.5 * Math.cos((2 * Math.PI * (x + 0.5)) / N);
        re[y * N + x] = (gray[(y0 + y) * w + x0 + x] - mean) * wx * wy;
      }
    }
    FX.fft2d(re, im, N);
    const half = N >> 1;
    const logp = new Float32Array(N * N); // fft-shifted
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const sy = (y + half) % N, sx = (x + half) % N;
      logp[sy * N + sx] = Math.log10(re[y * N + x] * re[y * N + x] + im[y * N + x] * im[y * N + x] + 1e-6);
    }
    const radial = new Float64Array(half), rc = new Float64Array(half);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.round(Math.hypot(x - half, y - half));
      if (r < half) { radial[r] += logp[y * N + x]; rc[r]++; }
    }
    for (let r = 0; r < half; r++) radial[r] = rc[r] ? radial[r] / rc[r] : 0;
    // slope of log power vs log frequency
    let sx = 0, sy = 0, sxx = 0, sxy = 0, m = 0;
    for (let r = 4; r < half * 0.9; r++) { const lx = Math.log10(r), ly = radial[r]; sx += lx; sy += ly; sxx += lx * lx; sxy += lx * ly; m++; }
    const slope = (m * sxy - sx * sy) / (m * sxx - sx * sx);
    // residual & peaks
    const res = new Float32Array(N * N), annulus = [];
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.round(Math.hypot(x - half, y - half));
      res[y * N + x] = r < half ? logp[y * N + x] - radial[r] : 0;
      if (r > 6 && r < half * 0.95 && (y * 7 + x * 13) % 5 === 0) annulus.push(res[y * N + x]);
    }
    const med = FX.median(annulus);
    const sig = Math.max(0.05, FX.mad(annulus, med) * 1.4826);
    const peaks = [];
    for (let y = 3; y < N - 3; y++) for (let x = 3; x < N - 3; x++) {
      const dx = x - half, dy = y - half, r = Math.hypot(dx, dy);
      if (r < 6 || r > half * 0.97 || Math.abs(dx) < 3 || Math.abs(dy) < 3) continue;
      const v = res[y * N + x];
      if ((v - med) / sig < 7) continue;
      let isMax = true;
      for (let j = -1; j <= 1 && isMax; j++) for (let i = -1; i <= 1; i++) if ((i || j) && res[(y + j) * N + x + i] > v) { isMax = false; break; }
      if (!isMax) continue;
      const grid = N / 8;
      const onGrid = (Math.abs(dx % grid) < 1.5 || Math.abs(Math.abs(dx % grid) - grid) < 1.5) && (Math.abs(dy % grid) < 1.5 || Math.abs(Math.abs(dy % grid) - grid) < 1.5);
      peaks.push({ x, y, dx, dy, strength: (v - med) / sig, onGrid });
    }
    peaks.sort((a, b) => b.strength - a.strength);
    const top = peaks.slice(0, 24);
    // high-frequency energy fraction
    let eAll = 0, eHi = 0;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const r = Math.hypot(x - half, y - half);
      if (r < 1 || r >= half) continue;
      const p = Math.pow(10, logp[y * N + x]);
      eAll += p; if (r > half * 0.5) eHi += p;
    }
    return { N, logp, residual: res, radial: Array.from(radial), slope, peaks: top, nonGridPeaks: top.filter((p) => !p.onGrid).length, gridPeaks: top.filter((p) => p.onGrid).length, hfFraction: eHi / eAll, sigma: sig };
  };

  /* ============ Similarity ============ */
  function bitsToHex(bits) {
    let s = '';
    for (let i = 0; i < bits.length; i += 4) s += (bits[i] * 8 + bits[i + 1] * 4 + bits[i + 2] * 2 + bits[i + 3]).toString(16);
    return s;
  }
  FX.hashes = function (gray, w, h) {
    // aHash
    const s8 = FX.resizePlane(gray, w, h, 8, 8);
    const avg = FX.mean(s8);
    const a = Array.from(s8, (v) => (v > avg ? 1 : 0));
    // dHash (9x8)
    const s9 = FX.resizePlane(gray, w, h, 9, 8);
    const dh = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) dh.push(s9[y * 9 + x] > s9[y * 9 + x + 1] ? 1 : 0);
    // pHash (32x32 DCT, 8x8 low-freq block)
    const s32 = FX.resizePlane(gray, w, h, 32, 32);
    const C = FX.dctMatrix(32), out = new Float64Array(1024), blk = Float64Array.from(s32);
    FX.dct2(blk, C, 32, out);
    const low = [];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) low.push(out[y * 32 + x]);
    const med = FX.median(low.slice(1));
    const p = low.map((v) => (v > med ? 1 : 0));
    return { aHash: bitsToHex(a), dHash: bitsToHex(dh), pHash: bitsToHex(p) };
  };
  FX.hamming = function (a, b) {
    let d = 0;
    for (let i = 0; i < a.length; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) { d += x & 1; x >>= 1; } }
    return d;
  };
  /** Mean SSIM with 8x8 windows (stride 4) on equal-size gray planes. */
  FX.ssim = function (a, b, w, h) {
    const C1 = 6.5025, C2 = 58.5225, W = 8, S = 4;
    let tot = 0, cnt = 0;
    const map = new Float32Array(Math.ceil((w - W + 1) / S) * Math.ceil((h - W + 1) / S));
    let mi = 0;
    for (let y = 0; y + W <= h; y += S) for (let x = 0; x + W <= w; x += S) {
      let ma = 0, mb = 0;
      for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { ma += a[(y + j) * w + x + i]; mb += b[(y + j) * w + x + i]; }
      ma /= 64; mb /= 64;
      let va = 0, vb = 0, cv = 0;
      for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) { const da = a[(y + j) * w + x + i] - ma, db = b[(y + j) * w + x + i] - mb; va += da * da; vb += db * db; cv += da * db; }
      va /= 63; vb /= 63; cv /= 63;
      const s = ((2 * ma * mb + C1) * (2 * cv + C2)) / ((ma * ma + mb * mb + C1) * (va + vb + C2));
      map[mi++] = s; tot += s; cnt++;
    }
    return { mean: cnt ? tot / cnt : 0, map: map.subarray(0, mi), gw: Math.ceil((w - W + 1) / S), gh: Math.ceil((h - W + 1) / S) };
  };
  FX.compareImages = function (imgA, imgB) {
    const S = 256;
    const ga = FX.resizePlane(FX.toGray(imgA), imgA.width, imgA.height, S, S), gb = FX.resizePlane(FX.toGray(imgB), imgB.width, imgB.height, S, S);
    let mse = 0;
    const diff = new Float32Array(S * S);
    for (let i = 0; i < ga.length; i++) { const d = ga[i] - gb[i]; mse += d * d; diff[i] = Math.abs(d); }
    mse /= ga.length;
    const psnr = mse === 0 ? Infinity : 10 * Math.log10((255 * 255) / mse);
    const ss = FX.ssim(ga, gb, S, S);
    // histogram correlation
    const ha = new Float64Array(64), hb = new Float64Array(64);
    for (let i = 0; i < ga.length; i++) { ha[ga[i] >> 2]++; hb[gb[i] >> 2]++; }
    const ma = FX.mean(ha), mb = FX.mean(hb);
    let nu = 0, da = 0, db = 0;
    for (let i = 0; i < 64; i++) { nu += (ha[i] - ma) * (hb[i] - mb); da += (ha[i] - ma) ** 2; db += (hb[i] - mb) ** 2; }
    const histCorr = da && db ? nu / Math.sqrt(da * db) : 0;
    const hA = FX.hashes(FX.toGray(imgA), imgA.width, imgA.height), hB = FX.hashes(FX.toGray(imgB), imgB.width, imgB.height);
    return { mse, psnr, ssim: ss.mean, ssimMap: ss, diff, S, histCorr, hashA: hA, hashB: hB,
      dist: { aHash: FX.hamming(hA.aHash, hB.aHash), dHash: FX.hamming(hA.dHash, hB.dHash), pHash: FX.hamming(hA.pHash, hB.pHash) },
      aspectA: imgA.width / imgA.height, aspectB: imgB.width / imgB.height };
  };

  /* ============ Geo / shadows / sun ============ */
  FX.sunPosition = function (ms, lat, lon) {
    const rad = Math.PI / 180;
    const jd = ms / 86400000 + 2440587.5, n = jd - 2451545.0;
    const mod = (a, m) => ((a % m) + m) % m;
    const L = mod(280.46 + 0.9856474 * n, 360), gm = mod(357.528 + 0.9856003 * n, 360);
    const lam = L + 1.915 * Math.sin(gm * rad) + 0.02 * Math.sin(2 * gm * rad);
    const eps = 23.439 - 0.0000004 * n;
    const ra = Math.atan2(Math.cos(eps * rad) * Math.sin(lam * rad), Math.cos(lam * rad));
    const dec = Math.asin(Math.sin(eps * rad) * Math.sin(lam * rad));
    const gmst = mod(18.697374558 + 24.06570982441908 * n, 24);
    const H = (gmst * 15 + lon) * rad - ra;
    const latr = lat * rad;
    const elev = Math.asin(Math.sin(latr) * Math.sin(dec) + Math.cos(latr) * Math.cos(dec) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(latr) - Math.tan(dec) * Math.cos(latr)) + Math.PI;
    const elevDeg = elev / rad;
    return { elevation: elevDeg, azimuth: mod(az / rad, 360), shadowRatio: elevDeg > 0.5 ? 1 / Math.tan(elev) : Infinity, declination: dec / rad };
  };
  FX.shadowAnalysis = function (img) {
    const w = img.width, h = img.height;
    const gray = FX.blur(FX.toGray(img), w, h, 1.2);
    const sorted = Float32Array.from(gray).sort();
    const med = sorted[sorted.length >> 1], p20 = sorted[Math.floor(sorted.length * 0.2)];
    const T = Math.min(p20, med * 0.6);
    const lab = new Int32Array(w * h), comps = [];
    const queue = new Int32Array(w * h);
    let id = 0;
    for (let s = 0; s < w * h; s++) {
      if (lab[s] || gray[s] > T) continue;
      id++;
      let qh = 0, qt = 0;
      queue[qt++] = s; lab[s] = id;
      let area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
      while (qh < qt) {
        const i = queue[qh++], x = i % w, y = (i / w) | 0;
        area++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y;
        if (x > 0 && !lab[i - 1] && gray[i - 1] <= T) { lab[i - 1] = id; queue[qt++] = i - 1; }
        if (x < w - 1 && !lab[i + 1] && gray[i + 1] <= T) { lab[i + 1] = id; queue[qt++] = i + 1; }
        if (y > 0 && !lab[i - w] && gray[i - w] <= T) { lab[i - w] = id; queue[qt++] = i - w; }
        if (y < h - 1 && !lab[i + w] && gray[i + w] <= T) { lab[i + w] = id; queue[qt++] = i + w; }
      }
      if (area < w * h * 0.0008 || area > w * h * 0.3) continue;
      const cx = sx / area, cy = sy / area;
      const mxx = sxx / area - cx * cx, myy = syy / area - cy * cy, mxy = sxy / area - cx * cy;
      const tr = mxx + myy, det = mxx * myy - mxy * mxy, disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
      const l1 = tr / 2 + disc, l2 = Math.max(1e-6, tr / 2 - disc);
      comps.push({ cx, cy, area, angle: 0.5 * Math.atan2(2 * mxy, mxx - myy), elong: Math.sqrt(l1 / l2), major: 2 * Math.sqrt(l1), minor: 2 * Math.sqrt(l2) });
    }
    const good = comps.filter((c) => c.elong >= 2);
    const circ = FX.circular(good.map((c) => c.angle), good.map((c) => c.area), 2);
    return { components: comps, elongated: good, threshold: T, meanAxis: circ.mean, concentration: circ.R, w, h, consistent: good.length >= 3 ? circ.R : NaN };
  };
  FX.skyCues = function (img) {
    const w = img.width, h = img.height, d = img.data, top = Math.floor(h * 0.4);
    let blue = 0, white = 0, gray = 0, dark = 0, n = 0, lum = 0;
    for (let y = 0; y < top; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2], l = 0.299 * r + 0.587 * g + 0.114 * b;
      lum += l; n++;
      if (b > r + 18 && b >= g && l > 90) blue++;
      else if (l > 200 && Math.abs(r - b) < 25) white++;
      else if (l >= 90 && l <= 200 && Math.abs(r - b) < 20 && Math.abs(r - g) < 20) gray++;
      else if (l < 70) dark++;
    }
    return { blueSky: blue / n, cloudWhite: white / n, overcastGray: gray / n, dark: dark / n, meanLum: lum / n };
  };
})(typeof window !== 'undefined' ? window : globalThis);
