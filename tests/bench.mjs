// Node bench: run the DOM-free analysis engines on raw RGBA dumps and print key statistics.
import fs from 'fs';
import path from 'path';
import vm from 'vm';
const REPO = process.env.REPO || '/home/bug/tools/Image-Forensics-Tool';
for (const f of ['util.js', 'parsers.js', 'analyses.js']) vm.runInThisContext(fs.readFileSync(path.join(REPO, 'js', f), 'utf8'), { filename: f });
const FX = globalThis.FX;
const dir = process.argv[2];
const which = (process.env.T || 'noise,grid,stego,cm,hist,spec').split(',');
const files = process.argv.slice(3).length ? process.argv.slice(3) : fs.readdirSync(dir).filter((f) => f.endsWith('.rgba'));
function load(f) {
  const b = fs.readFileSync(path.join(dir, f));
  const w = b.readUInt32LE(0), h = b.readUInt32LE(4);
  return { width: w, height: h, data: new Uint8ClampedArray(b.buffer, b.byteOffset + 8, w * h * 4) };
}
function scaled(img, max) { // area-average scale like the browser's high-quality drawImage (approx.)
  const s = Math.min(1, max / Math.max(img.width, img.height)); if (s === 1) return img;
  const w = Math.round(img.width * s), h = Math.round(img.height * s), out = new Uint8ClampedArray(w * h * 4);
  for (let c = 0; c < 4; c++) { const p = new Float32Array(img.width * img.height); for (let i = 0; i < p.length; i++) p[i] = img.data[i * 4 + c]; const r = FX.resizePlane(p, img.width, img.height, w, h); for (let i = 0; i < r.length; i++) out[i * 4 + c] = r[i]; }
  return { width: w, height: h, data: out };
}
for (const f of files) {
  const img = load(f), parts = [];
  const t0 = Date.now();
  const gray = FX.toGray(img);
  if (which.includes('noise')) { const r = FX.noiseAnalysis(img); parts.push(`noise σ=${r.sigma.toFixed(2)} out=${r.outliers.length}/${r.usableTiles} clu=${r.cluster} spread=${r.spread.toFixed(2)}`); }
  if (which.includes('grid')) {
    const bl = FX.blockiness(gray, img.width, img.height), bm = FX.blockMap(gray, img.width, img.height, 64);
    parts.push(`grid off=${bl.offsetX},${bl.offsetY} z=${bl.zX.toFixed(1)}/${bl.zY.toFixed(1)} ex=${(bl.excessX||0).toFixed(2)}` + (bl.periodX !== undefined ? ` per=${bl.periodX.toFixed(2)}/${bl.periodY.toFixed(2)}` : '') + (bm ? ` map ${bm.mismatched.length}/${bm.valid}of${bm.tiles.length} clu=${bm.cluster}` : ''));
  }
  if (which.includes('stego')) { const r = FX.stegoAnalysis(img); parts.push(`stego sev=${r.severity} rs=${r.rsMax.toFixed(3)} chi1=${r.channels.map((c) => (c.chiProgress[0].p || 0).toFixed(2)).join('/')} txt=${r.extract.printableRatio.toFixed(2)}`); }
  if (which.includes('cm')) {
    const sc = scaled(img, 800), B = 8, stride = 2, est = ((sc.width - B) / stride + 1) * ((sc.height - B) / stride + 1);
    const r = FX.copyMove(FX.toGray(sc), sc.width, sc.height, { block: B, similarity: 0.95, minCount: Math.max(24, Math.round(est * 0.0012)) });
    parts.push(`cm@${sc.width} cov=${(r.coverage * 100).toFixed(2)}% shifts=${r.shifts.length} top=${r.topShift ? r.topShift.dx + ',' + r.topShift.dy + 'x' + r.topShift.count + ' reg=' + r.topShift.region : '-'} blocks=${r.blocks}`);
  }
  if (which.includes('hist')) { const r = FX.histogramAnalysis(img); parts.push(`hist gap=${r.gapAvg.toFixed(2)} sev=${r.severity}`); }
  if (which.includes('spec')) { const r = FX.spectrumAnalysis(img); parts.push(`spec slope=${r.slope.toFixed(2)} ng=${r.nonGridPeaks} g=${r.gridPeaks}`); }
  if (which.includes('rsm')) { const r = FX.resamplingAnalysis(gray, img.width, img.height); parts.push(`rsm=${r.score.toFixed(1)} per=${(1 / r.freq).toFixed(2)}`); }
  console.log(f.padEnd(34), `${img.width}x${img.height}`.padEnd(10), parts.join(' | '), `${Date.now() - t0}ms`);
}
