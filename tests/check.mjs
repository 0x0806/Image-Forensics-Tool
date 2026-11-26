// Assert expected outcomes for the accuracy corpus from e2e_out.json (written by e2e.mjs).
// Expectations are written per file BEFORE tuning; location checks use the ground-truth rectangles in truth.json.
import fs from 'fs';
const out = JSON.parse(fs.readFileSync(process.argv[2]));
const truth = { ...JSON.parse(fs.readFileSync(process.argv[3])), 'copymove.png': { rects: [[150, 200, 170, 170], [480, 270, 170, 170]] } };
const sev = (f, m) => (out[f] && out[f].mods && out[f].mods[m] ? out[f].mods[m].sev : -1);
const idx = (f) => (out[f] && out[f].sus ? out[f].sus.index : -1);
const overlaps = (regs, rects) => (regs || []).some((a) => rects.some((b) => Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) > 0 && Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) > 0));
const onlyInside = (regs, rects) => (regs || []).length > 0 && regs.filter((a) => overlaps([a], rects)).length / regs.length >= 0.6;
const T = [];
const t = (name, ok, info) => T.push({ name, ok: !!ok, info });
// clean files: low index (known edited originals excluded: maldives_orig was cropped after capture; big_4510 has Photoshop + XMP history)
for (const f of ['clean.png', 'clean_q90.jpg', 'clean_iggy.jpg', 'clean_redstone.jpg', 'clean_render_amber.png', 'clean_kde_next.png', 'clean_shell_screenshot.jpg', 'clean_vnc.png', 'gray.jpg', 'rgba_transparent.png', 'flat_graphic.png', 'tiny.png', 'trap_orient180_h812.jpg', 'trap_mpf_gainmap.jpg', 'trap_motionphoto.jpg', 'trap_caption_imagen.jpg', 'copymove_q95.jpg'])
  t(`clean ${f} index < 20`, idx(f) >= 0 && idx(f) < 20, idx(f));
t('trap caption: no AI marker', sev('trap_caption_imagen.jpg', 'frequency') < 3 && sev('trap_caption_imagen.jpg', 'metadata') < 3);
t('trap mpf/motion: trailer not hidden payload', sev('trap_mpf_gainmap.jpg', 'metadata') < 2 && sev('trap_motionphoto.jpg', 'metadata') < 2);
t('trap orientation: no grid offset finding', sev('trap_orient180_h812.jpg', 'compression') < 1);
// positives fire their own module
t('AI params → metadata high', sev('ai_params.png', 'metadata') === 3);
t('appended ZIP → metadata high', sev('appended_zip.jpg', 'metadata') === 3);
t('wrong extension → metadata ≥2', sev('really_png.jpg', 'metadata') >= 2);
t('EXIF inconsistencies → metadata ≥2', sev('camera_exif.jpg', 'metadata') >= 2);
t('sequential LSB stego → stego high', sev('stego_lsb.png', 'stego') === 3);
t('random LSB stego → stego high', sev('stego_random_full.png', 'stego') === 3);
t('stego behind gAMA chunk → stego high', sev('pos_stego_gamma.png', 'stego') === 3);
t('exact clone → copy-move high', sev('copymove.png', 'copymove') === 3);
t('exact clone located', onlyInside(out['copymove.png'].regions.copymove, truth['copymove.png'].rects));
t('JPEG clone → copy-move ≥2', sev('pos_copymove_redstone.jpg', 'copymove') >= 2);
t('JPEG clone located', onlyInside(out['pos_copymove_redstone.jpg'].regions.copymove, truth['pos_copymove_redstone.jpg'].rects));
t('denoised patch → noise ≥2', sev('pos_noise_denoised.png', 'noise') >= 2);
t('denoised patch located', onlyInside(out['pos_noise_denoised.png'].regions.noise, truth['pos_noise_denoised.png'].rects));
t('extra-noise patch → noise ≥2', sev('pos_noise_extra.png', 'noise') >= 2);
t('extra-noise patch located', onlyInside(out['pos_noise_extra.png'].regions.noise, truth['pos_noise_extra.png'].rects));
t('splice (redstone) → ELA ≥2', sev('pos_splice_redstone.jpg', 'ela') >= 2);
t('splice (redstone) ELA located', onlyInside(out['pos_splice_redstone.jpg'].regions.ela, truth['pos_splice_redstone.jpg'].rects));
t('splice (blurred patch) → ELA ≥2', sev('splice_q95.jpg', 'ela') >= 2);
t('splice (blurred patch) ELA located', onlyInside(out['splice_q95.jpg'].regions.ela, [[600, 300, 300, 260]]));
t('JPEG history in PNG → compression ≥1', sev('png_from_jpeg.png', 'compression') >= 1);
t('cropped JPEG history in PNG → compression ≥2', sev('png_from_jpeg_cropped.png', 'compression') >= 2);
t('double JPEG → compression ≥1', sev('double_q60_q90.jpg', 'compression') >= 1);
t('1.5× upscale → compression ≥1', sev('upscaled_1p5.png', 'compression') >= 1);
t('never-JPEG PNG → no JPEG history claim', sev('clean.png', 'compression') === 0);
t('truncated JPEG → still analysed', out['truncated.jpg'].status === 'ready' && sev('truncated.jpg', 'metadata') >= 1);
t('non-image → metadata-only report', out['notimage.jpg'].status === 'ready' && out['notimage.jpg'].noPixels);
let fail = 0;
for (const x of T) { if (!x.ok) fail++; console.log((x.ok ? 'PASS ' : 'FAIL ') + x.name + (x.info !== undefined && !x.ok ? '  (' + JSON.stringify(x.info) + ')' : '')); }
const errs = Object.entries(out).flatMap(([f, r]) => [...(r.errs || []).filter((e) => !/could not be decoded|microtasks|PNM decoder|DDS decoder|libheif|TIFF decoder|QOI decoder|PCX decoder|PSD decoder|TGA decoder|^warning: .*\[/.test(e)), ...(r.renderErrors || []), r.reportErr, r.jsonErr].filter(Boolean).map((e) => f + ': ' + e));
errs.forEach((e) => console.log('ERROR ' + e));
console.log(`\n${T.length - fail}/${T.length} checks passed, ${errs.length} runtime errors`);
process.exit(fail || errs.length ? 1 : 0);
