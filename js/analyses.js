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

  /** Largest 8-connected group of [x, y] grid cells. */
  FX.largestCluster = function (cells) {
    const set = new Set(cells.map((c) => c[0] + ',' + c[1])), seen = new Set();
    let best = [];
    for (const c of cells) {
      const k0 = c[0] + ',' + c[1]; if (seen.has(k0)) continue;
      const comp = [], st = [c]; seen.add(k0);
      while (st.length) { const [a, b] = st.pop(); comp.push([a, b]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const k = (a + dx) + ',' + (b + dy); if (set.has(k) && !seen.has(k)) { seen.add(k); st.push([a + dx, b + dy]); } } }
      if (comp.length > best.length) best = comp;
    }
    return best;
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
    const cl = FX.largestCluster(out.map((o) => [o.tx, o.ty]));
    return { w, h, mag, mean, std, max: mx, p99, p50, tile: T, gw, gh, tileVals: vals, tileZ: z, outliers: out, outlierFrac: out.length / (gw * gh), cluster: cl.length, clusterTiles: cl };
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
          // the test needs enough samples: at least 20 usable value pairs and 4096 pixels in the scanned part
          prog.push({ frac: next / checkpoints, chi: r.chi, df: r.df, p: r.df >= 20 && i + 1 >= 4096 ? FX.chi2sf(r.chi, r.df) : NaN });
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
    const textRatio = bi ? printable / bi : 0;
    const extract = { bytes: bytes.slice(0, 256), printableRatio: textRatio, magicType, textPreview: FX.ascii(bytes, 0, 160).replace(/[^\x20-\x7e\n]/g, '·'), likelyHidden: bi >= 256 && (!!magicType || textRatio > 0.92) };

    // verdict
    const findings = [];
    let sev = 0, score = 0;
    const rsVals = channels.map((c) => c.rsEstimate).filter((v) => !isNaN(v));
    const rsMax = rsVals.length ? Math.max(...rsVals) : NaN;
    const chiHits = channels.filter((c) => c.chiProgress.some((q, idx) => idx < 9 && q.p > 0.9) || c.chiFull.p > 0.5).length;
    const enough = n >= 16384;
    if (chiHits >= 2 && enough) { findings.push({ sev: 2, text: 'Chi-square pairs-of-values test: LSB value pairs are statistically equalised in ' + chiHits + ' channels – a classic signature of sequential LSB embedding.' }); sev = Math.max(sev, 2); score = Math.max(score, 0.7); }
    if (enough && !isNaN(rsMax) && rsMax > 0.15) {
      const s = rsMax > 0.35 ? 3 : 2;
      findings.push({ sev: s, text: `RS analysis estimates about ${(rsMax * 100).toFixed(0)}% of LSBs are modified (max over channels).` }); sev = Math.max(sev, s); score = Math.max(score, Math.min(1, rsMax * 1.6));
    }
    if (extract.likelyHidden) { findings.push({ sev: 3, text: magicType ? `The first LSB bits decode to a ${magicType} file signature.` : 'The first LSB bits decode to mostly printable text.' }); sev = 3; score = 1; }
    return { channels, extract, severity: sev, score, findings, rsMax, enough };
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
  /**
   * 8x8 grid evidence along one axis of a rectangle.
   * For every boundary position the step |g[x]-g[x-1]| is compared with the steps on either side, clipped so that
   * isolated strong edges (graphics, text) cannot dominate. JPEG block boundaries make this excess positive at one
   * phase (x mod 8) everywhere; natural content gives zero mean at every phase. Returns per-phase means, the best
   * phase and a z-score of that phase against the others (pooled within-phase spread).
   */
  /**
   * 8x8 grid evidence along one axis of a rectangle.
   * For every boundary position the step |g[x]-g[x-1]| is compared with the steps on either side, clipped so that
   * isolated strong edges (graphics, text) cannot dominate. JPEG block boundaries make this excess positive at one
   * phase (x mod 8) everywhere; natural content gives zero mean at every phase.
   * Returns raw per-phase sums so that neighbouring rectangles can be pooled (see gridStats).
   */
  function gridAxis(gray, w, x0, y0, tw, th, vertical) {
    const len = vertical ? th : tw, other = vertical ? tw : th, CL = 6;
    const sum = new Float64Array(8), sq = new Float64Array(8), n = new Float64Array(8);
    const origin = vertical ? y0 : x0;
    for (let k = 2; k < len - 1; k++) {
      let s = 0;
      for (let j = 0; j < other; j++) {
        let a, b, cc, d;
        if (vertical) { const x = x0 + j, y = y0 + k; a = gray[(y - 2) * w + x]; b = gray[(y - 1) * w + x]; cc = gray[y * w + x]; d = gray[(y + 1) * w + x]; }
        else { const i = (y0 + j) * w + x0 + k; a = gray[i - 2]; b = gray[i - 1]; cc = gray[i]; d = gray[i + 1]; }
        const e = Math.abs(cc - b) - (Math.abs(b - a) + Math.abs(d - cc)) / 2;
        s += e > CL ? CL : e < -CL ? -CL : e;
      }
      const v = s / other, p = (origin + k) & 7;
      sum[p] += v; sq[p] += v * v; n[p]++;
    }
    return { sum, sq, n };
  }
  /** Turn (pooled) per-phase sums into a profile, best phase and z-score of the best phase against the other seven. */
  function gridStats(parts) {
    const sum = new Float64Array(8), sq = new Float64Array(8), n = new Float64Array(8);
    for (const q of parts) for (let p = 0; p < 8; p++) { sum[p] += q.sum[p]; sq[p] += q.sq[p]; n[p] += q.n[p]; }
    const m = new Float64Array(8);
    let ss = 0, N = 0;
    for (let p = 0; p < 8; p++) { m[p] = n[p] ? sum[p] / n[p] : 0; ss += sq[p] - n[p] * m[p] * m[p]; N += n[p]; }
    const sd = Math.sqrt(Math.max(0, ss) / Math.max(1, N - 8)) || 1e-6;
    let best = 0;
    for (let p = 1; p < 8; p++) if (m[p] > m[best]) best = p;
    let rest = 0; for (let p = 0; p < 8; p++) if (p !== best) rest += m[p]; rest /= 7;
    const nb = Math.max(1, n[best]), se = sd * Math.sqrt(1 / nb + 1 / (7 * nb));
    return { profile: Array.from(m), best, z: (m[best] - rest) / se, excess: m[best] - rest, se: sd / Math.sqrt(nb), sd };
  }
  FX.gridAxis = (gray, w, x0, y0, tw, th, vertical) => gridStats([gridAxis(gray, w, x0, y0, tw, th, vertical)]);
  /** 8x8 JPEG grid detection for a whole plane. offset = phase of the block boundary (0 = aligned with pixel 0). */
  FX.blockiness = function (gray, w, h) {
    if (w < 24 || h < 24) return { colProfile: new Array(8).fill(0), rowProfile: new Array(8).fill(0), offsetX: 0, offsetY: 0, zX: 0, zY: 0, excessX: 0, excessY: 0, z: 0, present: false };
    const ax = gridStats([gridAxis(gray, w, 0, 0, w, h, false)]), ay = gridStats([gridAxis(gray, w, 0, 0, w, h, true)]);
    const z = Math.min(ax.z, ay.z);
    return { colProfile: ax.profile, rowProfile: ay.profile, offsetX: ax.best, offsetY: ay.best, zX: ax.z, zY: ay.z, excessX: ax.excess, excessY: ay.excess,
      z, present: z > 8 && Math.min(ax.excess, ay.excess) > 0.1 && w >= 64 && h >= 64 };
  };
  /**
   * Regional grid-phase map. Each 64 px tile is pooled with its 3x3 neighbourhood (192 px window) so that weak grids
   * still give a reliable phase. A tile is "mismatched" when the window shows a significant grid whose phase differs
   * from the dominant (whole-image) phase on at least one axis, AND is significantly stronger at its own phase.
   */
  FX.blockMap = function (gray, w, h, T) {
    T = T || 64;
    const gw = Math.floor(w / T), gh = Math.floor(h / T);
    if (gw < 3 || gh < 3) return null;
    const g = FX.blockiness(gray, w, h);
    const dom = [g.offsetX, g.offsetY];
    const AX = [], AY = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) { AX.push(gridAxis(gray, w, tx * T, ty * T, T, T, false)); AY.push(gridAxis(gray, w, tx * T, ty * T, T, T, true)); }
    const tiles = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      const px = [], py = [];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const x = tx + i, y = ty + j; if (x >= 0 && y >= 0 && x < gw && y < gh) { px.push(AX[y * gw + x]); py.push(AY[y * gw + x]); } }
      const ax = gridStats(px), ay = gridStats(py);
      const sig = (a) => a.z > 5 && a.excess > 0.08;
      const ok = sig(ax) || sig(ay);
      const diff = (a, d) => a.best !== d && sig(a) && a.profile[a.best] - a.profile[d] > 4 * a.se * Math.SQRT2;
      const mismatch = diff(ax, dom[0]) || diff(ay, dom[1]);
      tiles.push({ tx, ty, ox: ax.best, oy: ay.best, ok, zx: ax.z, zy: ay.z, mismatch, key: ax.best + ',' + ay.best });
    }
    const valid = tiles.filter((t) => t.ok).length;
    const mismatched = tiles.filter((t) => t.mismatch);
    // largest 8-connected cluster of mismatching tiles
    const keyAt = new Map(mismatched.map((t) => [t.tx + ',' + t.ty, t.key])), seen = new Set();
    let biggest = 0, biggestTiles = [], clusterKey = null;
    for (const t of mismatched) {
      const k0 = t.tx + ',' + t.ty; if (seen.has(k0)) continue;
      const set = { has: (k) => keyAt.get(k) === t.key };
      const comp = [], st = [[t.tx, t.ty]]; seen.add(k0);
      while (st.length) { const [a, b] = st.pop(); comp.push([a, b]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const k = (a + dx) + ',' + (b + dy); if (set.has(k) && !seen.has(k)) { seen.add(k); st.push([a + dx, b + dy]); } } }
      if (comp.length > biggest) { biggest = comp.length; biggestTiles = comp; clusterKey = t.key; }
    }
    return { gw, gh, T, tiles, dominant: dom.join(','), valid, mismatched, mismatchFrac: valid ? mismatched.length / valid : 0, cluster: biggest, clusterTiles: biggestTiles, clusterKey, globalZ: g.z, present: g.present };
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
      // skip JPEG grid harmonics (k/8) and the Nyquist bin: chroma subsampling (4:2:0 / 4:2:2) leaves a period-2 pattern in every such JPEG
      const nearJpeg = Math.abs(f * 8 - Math.round(f * 8)) < 0.12;
      if (nearJpeg || f > 0.46) continue;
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
  /**
   * Local noise estimation (Immerkaer 1996, with the adaptive edge exclusion of Tai & Yang 2008).
   * Only pixels with a low Sobel gradient and no clipping are used, so texture is not mistaken for noise.
   * Noise in real cameras depends on brightness, so every tile is compared with the median noise of tiles of
   * similar brightness (robust z-score of log σ). Only spatially connected groups of outlier tiles count as evidence.
   */
  FX.noiseAnalysis = function (img) {
    const w = img.width, h = img.height, gray = FX.toGray(img);
    const conv = FX.immerkaerPlane(gray, w, h);
    const { mag } = FX.sobel(gray, w, h);
    const sample = []; for (let i = 0; i < mag.length; i += 13) sample.push(mag[i]);
    const gthr = Math.max(8, FX.percentile(sample, 60));
    const flat = new Uint8Array(w * h);
    let s = 0, sc = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (mag[i] <= gthr && gray[i] > 4 && gray[i] < 251) { flat[i] = 1; s += conv[i]; sc++; }
    }
    const sigma = sc > 100 ? (IMM_K * s) / sc : (IMM_K * FX.sum(conv)) / Math.max(1, (w - 2) * (h - 2));
    const chSigma = [];
    for (let c = 0; c < 3; c++) {
      const pl = new Float32Array(w * h);
      for (let i = 0; i < w * h; i++) pl[i] = img.data[i * 4 + c];
      const cv = FX.immerkaerPlane(pl, w, h);
      let a = 0, k = 0; for (let i = 0; i < cv.length; i++) if (flat[i]) { a += cv[i]; k++; }
      chSigma.push(k ? (IMM_K * a) / k : 0);
    }
    const T = clamp(Math.round(Math.min(w, h) / 20), 16, 64);
    const gw = Math.max(1, Math.floor(w / T)), gh = Math.max(1, Math.floor(h / T));
    const vals = new Float32Array(gw * gh), bright = new Float32Array(gw * gh), valid = [];
    for (let ty = 0; ty < gh; ty++) for (let tx = 0; tx < gw; tx++) {
      let acc = 0, mean = 0, c = 0;
      for (let y = ty * T; y < (ty + 1) * T; y++) for (let x = tx * T; x < (tx + 1) * T; x++) {
        const i = y * w + x; mean += gray[i];
        if (flat[i]) { acc += conv[i]; c++; }
      }
      mean /= T * T;
      const k = ty * gw + tx;
      vals[k] = c ? (IMM_K * acc) / c : 0; bright[k] = mean;
      valid.push(c >= T * T * 0.2 && mean > 12 && mean < 243);
    }
    const lv = Array.from(vals, (v) => Math.log(v + 0.1));
    // brightness-conditioned expectation: median log σ in 8 brightness bands (fallback: global median)
    const usableIdx = lv.map((_, i) => i).filter((i) => valid[i]);
    const gmed = FX.median(usableIdx.map((i) => lv[i]));
    const band = (b) => Math.min(7, Math.floor(b / 32));
    const bandMed = [];
    for (let k = 0; k < 8; k++) { const v = usableIdx.filter((i) => band(bright[i]) === k).map((i) => lv[i]); bandMed.push(v.length >= 6 ? FX.median(v) : gmed); }
    const resid = lv.map((v, i) => v - bandMed[band(bright[i])]);
    const ur = usableIdx.map((i) => resid[i]);
    let dev = FX.mad(ur, FX.median(ur)) * 1.4826;
    if (dev < 0.25) dev = 0.25;
    const rmed = FX.median(ur);
    const z = resid.map((v, i) => (valid[i] ? (v - rmed) / dev : 0));
    const outliers = [];
    z.forEach((zz, i) => { if (Math.abs(zz) > 4) outliers.push({ tx: i % gw, ty: (i / gw) | 0, z: zz, sigma: vals[i] }); });
    // largest connected cluster of same-sign outliers
    const sign = new Map(outliers.map((o) => [o.tx + ',' + o.ty, Math.sign(o.z)])), seen = new Set();
    let cluster = [];
    for (const o of outliers) {
      const k0 = o.tx + ',' + o.ty; if (seen.has(k0)) continue;
      const sg = Math.sign(o.z), comp = [], st = [[o.tx, o.ty]]; seen.add(k0);
      while (st.length) { const [a, b] = st.pop(); comp.push([a, b]); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const k = (a + dx) + ',' + (b + dy); if (sign.get(k) === sg && !seen.has(k)) { seen.add(k); st.push([a + dx, b + dy]); } } }
      if (comp.length > cluster.length) cluster = comp;
    }
    const spread = dev; // typical log-σ spread among comparable tiles; large values = cue unreliable for this image
    return { sigma, chSigma, T, gw, gh, tileSigma: vals, tileZ: z, tileValid: valid, medianSigma: Math.exp(gmed) - 0.1, outliers, outlierFrac: usableIdx.length ? outliers.length / usableIdx.length : 0,
      usableTiles: usableIdx.length, cluster: cluster.length, clusterTiles: cluster, spread, w, h };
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
  /** Integer-factor box downscale of a plane (keeps clones exact when the shift is a multiple of f). */
  FX.boxDown = function (plane, w, h, f) {
    if (f <= 1) return { plane, w, h };
    const nw = Math.floor(w / f), nh = Math.floor(h / f), out = new Float32Array(nw * nh), k = 1 / (f * f);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) { let a = 0; for (let j = 0; j < f; j++) { const r = (y * f + j) * w + x * f; for (let i = 0; i < f; i++) a += plane[r + i]; } out[y * nw + x] = a * k; }
    return { plane: out, w: nw, h: nh };
  };
  /**
   * Block-matching copy-move detector (Fridrich et al. 2003, with the usual robustness fixes):
   *  - features: low-frequency DCT coefficients of overlapping B×B blocks;
   *  - non-distinctive blocks (flat, or 1-D structure such as straight edges / gradients, which match any shift
   *    along themselves) are skipped;
   *  - candidates come from two lexicographic sorts with quantisation grids offset by half a step, so near-identical
   *    blocks on a quantisation boundary are still neighbours;
   *  - shift vectors are clustered (±2 px) because resampling spreads one copy over neighbouring integer shifts;
   *  - a cluster only counts when its matched blocks form a spatially connected region, which suppresses repeated
   *    texture, text glyphs and patterns.
   */
  FX.copyMove = function (gray, w, h, opts) {
    opts = opts || {};
    const B = opts.block || 8, sim = opts.similarity === undefined ? 0.95 : opts.similarity;
    const minShift = opts.minShift || Math.max(B * 2, Math.round(0.05 * Math.min(w, h)));
    const stride = Math.max(1, Math.floor(B / 4));
    const T = (1 - sim) * 60 + 0.5, K = 10, varThr = opts.varThr === undefined ? 1 : opts.varThr;
    const C = FX.dctMatrix(B), blk = new Float64Array(B * B), out = new Float64Array(B * B), tmp = new Float64Array(B * B);
    const idx = [];
    for (let u = 0; u < 4; u++) for (let v = 0; v < 4; v++) if ((u || v) && u + v < 5) idx.push(u * B + v);
    const nf = idx.length, d = 2;
    const cap = (Math.floor((w - B - d) / stride) + 1) * (Math.floor((h - B - d) / stride) + 1);
    const PX = new Int32Array(cap), PY = new Int32Array(cap), F = new Float32Array(Math.max(1, cap) * nf), NR = new Float32Array(cap);
    let nb = 0;
    const REL = opts.relative === undefined ? 0.25 : opts.relative;
    for (let y = 0; y + B + d <= h; y += stride) for (let x = 0; x + B + d <= w; x += stride) {
      let m = 0;
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const v = gray[(y + j) * w + x + i]; blk[j * B + i] = v; m += v; }
      m /= B * B;
      let vr = 0;
      for (let k = 0; k < B * B; k++) vr += (blk[k] - m) * (blk[k] - m);
      vr /= B * B;
      if (vr < varThr) continue;
      // distinctiveness: after removing the mean, the block must change when shifted by d px horizontally, vertically
      // AND diagonally (rejects flat areas, gradients, straight edges and stripes, which match any shift along themselves)
      let mx = 0, my = 0, md = 0;
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { mx += gray[(y + j) * w + x + i + d]; my += gray[(y + j + d) * w + x + i]; md += gray[(y + j + d) * w + x + i + d]; }
      mx = mx / (B * B) - m; my = my / (B * B) - m; md = md / (B * B) - m;
      let sx = 0, sy = 0, sd = 0;
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) {
        const v = blk[j * B + i];
        sx += Math.abs(gray[(y + j) * w + x + i + d] - v - mx); sy += Math.abs(gray[(y + j + d) * w + x + i] - v - my); sd += Math.abs(gray[(y + j + d) * w + x + i + d] - v - md);
      }
      const ref = Math.sqrt(vr) * B * B;
      if (Math.min(sx, sy, sd) < 0.35 * ref) continue;
      // fine texture: smooth shading (renders, skies without noise) matches along its contours everywhere
      let lap = 0;
      for (let j = 1; j < B - 1; j++) for (let i = 1; i < B - 1; i++) { const k = j * B + i; lap += Math.abs(4 * blk[k] - blk[k - 1] - blk[k + 1] - blk[k - B] - blk[k + B]); }
      if (lap / ((B - 2) * (B - 2)) < 1.2) continue;
      FX.dct2(blk, C, B, out, tmp);
      let nrm = 0;
      for (let k = 0; k < nf; k++) { const v = out[idx[k]]; F[nb * nf + k] = v; nrm += v * v; }
      NR[nb] = Math.sqrt(nrm / nf); PX[nb] = x; PY[nb] = y; nb++;
    }
    const px = PX.subarray(0, nb), py = PY.subarray(0, nb), feats = F, norms = NR;
    const order = new Uint32Array(nb);
    const shifts = new Map(), pairs = [], seenPair = new Set(), MAX_PAIRS = 250000;
    let saturated = false;
    // fine pass finds exact clones (incl. cloned sensor noise); two coarse offset passes find recompressed/resampled ones
    for (const [STEP, off] of [[1, 0], [6, 0], [6, 0.5]]) {
      const q = new Int16Array(nb * nf);
      for (let i = 0; i < nb * nf; i++) q[i] = FX.clamp(Math.floor(feats[i] / STEP + off), -32000, 32000);
      for (let i = 0; i < nb; i++) order[i] = i;
      order.sort((a, b) => { for (let k = 0; k < nf; k++) { const dd = q[a * nf + k] - q[b * nf + k]; if (dd) return dd; } return 0; });
      for (let i = 0; i < nb; i++) {
        const a = order[i];
        for (let j = i + 1; j < Math.min(nb, i + 1 + K); j++) {
          const b = order[j];
          let dx = px[b] - px[a], dy = py[b] - py[a];
          if (Math.hypot(dx, dy) < minShift) continue;
          let d2 = 0;
          for (let k = 0; k < nf; k++) { const dd = feats[a * nf + k] - feats[b * nf + k]; d2 += dd * dd; }
          const dist = Math.sqrt(d2 / nf);
          if (dist > T || dist > REL * Math.max(norms[a], norms[b])) continue;
          let s = a, t = b;
          if (dx < 0 || (dx === 0 && dy < 0)) { dx = -dx; dy = -dy; s = b; t = a; }
          const pk = s * nb + t; if (seenPair.has(pk)) continue;
          if (pairs.length >= MAX_PAIRS) { saturated = true; break; }
          seenPair.add(pk);
          const key = dx + ',' + dy;
          let e = shifts.get(key);
          if (!e) shifts.set(key, (e = { dx, dy, count: 0 }));
          e.count++;
          pairs.push([s, t, dx, dy]);
        }
      }
    }
    // cluster shift vectors: greedy, strongest first, absorb vectors within ±2 px
    const ranked = Array.from(shifts.values()).sort((a, b) => b.count - a.count);
    const clusterOf = new Map(), clusters = [];
    for (const sv of ranked) {
      const k = sv.dx + ',' + sv.dy; if (clusterOf.has(k)) continue;
      const c = { dx: sv.dx, dy: sv.dy, count: 0, members: [] };
      for (let ddy = -2; ddy <= 2; ddy++) for (let ddx = -2; ddx <= 2; ddx++) {
        const kk = (sv.dx + ddx) + ',' + (sv.dy + ddy), o = shifts.get(kk);
        if (o && !clusterOf.has(kk)) { clusterOf.set(kk, c); c.count += o.count; c.members.push(kk); }
      }
      clusters.push(c);
    }
    const minCount = opts.minCount || Math.max(16, Math.round(nb * 0.0012));
    clusters.sort((a, b) => b.count - a.count);
    // spatial verification: connected region of matched source blocks per cluster (block-grid resolution)
    const cell = Math.max(stride, 2), cw = Math.ceil(w / cell), ch = Math.ceil(h / cell);
    const minRegion = opts.minRegion || Math.max(3 * B * 3 * B, 0.0004 * w * h);
    const keep = [];
    // group pairs by cluster once (O(pairs)); verify only the strongest clusters
    const byCluster = new Map();
    for (const p of pairs) { const c = clusterOf.get(p[2] + ',' + p[3]); if (c.count < minCount) continue; let l = byCluster.get(c); if (!l) byCluster.set(c, (l = [])); l.push(p); }
    const occ = new Uint8Array(cw * ch), seen = new Uint8Array(cw * ch);
    for (const c of clusters.filter((x) => x.count >= minCount).slice(0, 40)) {
      occ.fill(0); seen.fill(0);
      for (const p of byCluster.get(c) || []) {
        for (let j = 0; j < B; j += cell) for (let i = 0; i < B; i += cell) { const gx = ((px[p[0]] + i) / cell) | 0, gy = ((py[p[0]] + j) / cell) | 0; occ[gy * cw + gx] = 1; }
      }
      // largest 4-connected component area (pixels)
      let best = 0, bb = null;
      for (let i0 = 0; i0 < occ.length; i0++) {
        if (!occ[i0] || seen[i0]) continue;
        let area = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1; const st = [i0]; seen[i0] = 1;
        while (st.length) {
          const i = st.pop(), x = i % cw, y = (i / cw) | 0; area++;
          if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y;
          for (const n of [i - 1, i + 1, i - cw, i + cw]) if (n >= 0 && n < occ.length && occ[n] && !seen[n] && Math.abs((n % cw) - x) <= 1) { seen[n] = 1; st.push(n); }
        }
        if (area > best) { best = area; bb = [x0 * cell, y0 * cell, (x1 - x0 + 1) * cell, (y1 - y0 + 1) * cell]; }
      }
      c.region = best * cell * cell; c.bbox = bb;
      const thin = bb && Math.min(bb[2], bb[3]) < 2 * B;
      if (c.region >= minRegion && !thin) keep.push(c);
    }
    const mask = new Uint8Array(w * h), matches = [];
    for (const p of pairs) {
      const c = clusterOf.get(p[2] + ',' + p[3]); if (!c || keep.indexOf(c) < 0) continue;
      const s = p[0], t = p[1];
      matches.push({ x1: px[s], y1: py[s], x2: px[t], y2: py[t], key: p[2] + ',' + p[3] });
      for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { mask[(py[s] + j) * w + px[s] + i] = 1; mask[(py[t] + j) * w + px[t] + i] = 2; }
    }
    let cov = 0;
    for (let i = 0; i < mask.length; i++) if (mask[i]) cov++;
    const top = keep[0] || clusters[0] || null;
    return { blocks: nb, B, stride, pairs: pairs.length, shifts: keep.map((c) => ({ dx: c.dx, dy: c.dy, count: c.count, region: c.region, bbox: c.bbox })), topShift: top && { dx: top.dx, dy: top.dy, count: top.count, region: top.region },
      matches, mask, coverage: cov / (w * h), w, h, minCount, minRegion, saturated };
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
