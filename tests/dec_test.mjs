// Decode every format file with the pure-JS decoders in Node and compare with ImageMagick's reference pixels.
import fs from 'fs'; import vm from 'vm'; import path from 'path'; import { execFileSync } from 'child_process';
for (const f of ['util.js','parsers.js','decoders.js']) vm.runInThisContext(fs.readFileSync('/home/bug/tools/Image-Forensics-Tool/js/'+f,'utf8'), { filename: f });
const D = FX.decoders, dir = process.argv[2];
const inflate = async (u8) => { try { return new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()); } catch { return null; } };
const pick = (n) => { const e = n.split('.').pop().toLowerCase(); return { tga: 'tga', ppm: 'pnm', pgm: 'pnm', pbm: 'pnm', pam: 'pnm', pfm: 'pnm', qoi: 'qoi', pcx: 'pcx', hdr: 'hdr', dds: 'dds', psd: 'psd', tif: 'tiff', tiff: 'tiff' }[e]; };
for (const f of fs.readdirSync(dir).sort()) {
  const k = pick(f); if (!k) continue;
  const u8 = new Uint8Array(fs.readFileSync(path.join(dir, f)));
  try {
    const r = await D[k](u8, { inflate, decodeJPEG: null });
    let ref = null;
    try { ref = execFileSync('magick', [path.join(dir, f) + '[0]', '-depth', '8', '-alpha', 'on', 'rgba:-'], { maxBuffer: 1 << 28 }); } catch {}
    let mad = 'n/a';
    if (ref && ref.length === r.data.length) { let s = 0; for (let i = 0; i < ref.length; i += 4) s += Math.abs(ref[i] - r.data[i]) + Math.abs(ref[i + 1] - r.data[i + 1]) + Math.abs(ref[i + 2] - r.data[i + 2]); mad = (s / (ref.length / 4 * 3)).toFixed(2); }
    else if (ref) mad = 'size ' + ref.length + ' vs ' + r.data.length;
    console.log('OK  ', f.padEnd(28), `${r.width}x${r.height}`, r.codec, '| mean abs diff vs magick:', mad);
  } catch (e) { console.log('FAIL', f.padEnd(28), e.message); }
}
