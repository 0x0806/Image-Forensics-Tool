# Image Forensics Tool

A static, dependency-free web app for examining whether an image has been edited, re-compressed, cloned, generated or has data hidden in it. Everything runs in your browser. Images are never uploaded.

**Live demo:** https://0x0806.github.io/Image-Forensics-Tool/

Open `index.html` directly or serve the folder with any static server. There is no build step.

## Supported files

Any file can be opened. The real format is identified from its bytes, not its extension, and a file whose pixels cannot be decoded still gets a full structure, metadata and hash report.

| Decoded by | Formats |
|---|---|
| Browser | JPEG, PNG/APNG, GIF, WebP, BMP/DIB, ICO/CUR, AVIF; JPEG XL and HEIC where the browser supports them |
| Built-in decoders (pure JS) | TIFF (none, LZW, Deflate, PackBits, JPEG; strips or tiles; 1–32 bit; gray, RGB, palette, CMYK; alpha), PSD/PSB merged image, TGA, PNM (PBM/PGM/PPM/PAM/PFM), QOI, PCX, Radiance HDR, DDS (DXT1/3/5, BC4/5, uncompressed) |
| Bundled WASM (loaded only when needed, from this site) | HEIC/HEIF via libheif, JPEG XL via libjxl |
| Embedded preview | Camera RAW: DNG, CR2, CR3, NEF, ARW, ORF, RW2, RAF, PEF, SRW and other TIFF-based raws (the camera's JPEG preview is analysed, not the sensor data) |
| Rasterised | SVG (scripts are never executed; scripts, event handlers and external links are reported) |
| Metadata only | JPEG 2000 (outside Safari), OpenEXR, anything else |

Pixels are read with colour-space conversion disabled, so hidden LSB data survives PNG gamma/ICC chunks. Truncated JPEGs are partially decoded.

## What it does

Each test returns a severity (Clean, Low, Medium, High), the evidence behind it and a visualisation. A weighted **suspicion index** (0–100) combines the finished tests. Direct evidence such as hidden data or AI-generator metadata counts far more than statistical heuristics. The index is a triage aid, not a probability of forgery.

Statistical cues only count when they are **localised**: an outlier must form a connected region, measured against comparable areas of the same image. Cues that vary everywhere (screenshots, graphics, renders) are reported as notes instead of raising the index.

| Area | Tests |
|---|---|
| **File & metadata** | Magic-byte format detection vs. extension/MIME, EXIF/TIFF (incl. GPS), XMP, ICC, PSD resources, JPEG/PNG/GIF/WebP/TIFF structure, PNG CRC checks, data after the end marker (payload sniffing; camera gain maps and motion-photo videos recognised), EXIF thumbnail vs. image, date/dimension consistency, editing-software and AI/C2PA traces (metadata only, never pixel data), SVG active content, MD5/SHA-256 |
| **Compression** | JPEG quality from the quantisation tables, table fingerprint, 8×8 grid detection (clipped boundary-excess statistic, orientation-aware), regional grid-phase map with consistent-phase clusters, double quantisation, resampling, JPEG ghosts |
| **Pixels** | Histograms, ELA with localised clusters, noise map (Immerkaer on flat pixels, brightness-conditioned), PRNU camera fingerprint |
| **Steganography** | Chi-square pairs of values, RS analysis, LSB payload extraction, bit-plane explorer (statistics are notes for lossy files) |
| **Manipulation** | Copy-move: DCT block matching at native resolution with distinctiveness/texture filters, multi-offset sorting, shift-vector clustering and spatial verification; repeated content (text, tiles, stripes) is recognised. Splicing map fusing noise, ELA, JPEG grid, focus and lighting |
| **Synthetic images** | FFT spectrum, radial slope, periodic peaks, AI-generator metadata |
| **Context** | Sun position, shadows, optional OpenStreetMap / Open-Meteo lookups (only on click) |
| **Comparison** | aHash/dHash/pHash, SSIM/PSNR with wipe and difference views, near-duplicate matrix, reverse-search links |
| **Output** | JSON, self-contained HTML report, PDF via print, batch CSV |

## Testing

`tests/` holds a reproducible ground-truth corpus and browser tests (Playwright, Python 3 with Pillow/NumPy, ImageMagick, exiftool):

```
python3 tests/make_corpus.py <photo.jpg> corpus
python3 tests/make_corpus2.py corpus2 corpus/clean.png
bash tests/make_formats.sh formats
python3 -m http.server 8765 &
node tests/e2e.mjs all && node tests/check.mjs e2e_out.json corpus2/truth.json          # accuracy + location checks
node tests/e2e.mjs formats                                                              # every format, damaged files
node tests/interact.mjs all                                                             # multi-image, controls, exports, phone layout
node tests/dec_test.mjs formats                                                         # decoders vs ImageMagick (Node)
```

## Privacy

All processing is local. The only network requests are the ones you trigger explicitly: the map preview (openstreetmap.org) and the weather check (open-meteo.com), which send coordinates or a place name and a date. There are no analytics and no cookies; settings use `localStorage`.

## Project layout

```
index.html        page shell
style.css         design system (light table / darkroom themes)
js/util.js        statistics, FFT/DCT, MD5/SHA-256/CRC32, helpers
js/parsers.js     format sniffing; JPEG/PNG/GIF/WebP/TIFF/PSD/SVG/RAW/EXIF/XMP/ICC parsing, quantisation analysis
js/decoders.js    pure-JS decoders (TIFF, PSD, TGA, PNM, QOI, PCX, HDR, DDS, ICO) and embedded-JPEG search
js/decode.js      decode chain: browser → built-in → WASM → embedded preview → metadata only
vendor/           libheif-js (LGPL-3.0) and @jsquash/jxl (Apache-2.0) decoders, unmodified, with licences
tests/            corpus generators and Playwright/Node test suites
js/analyses.js    pure algorithms (DOM-free): ELA, RS/chi-square, copy-move, noise, PRNU, spectrum, hashes, sun…
js/ui.js          DOM helpers, charts, lightbox
js/modules*.js    the analysis modules and their views
js/app.js         loading, tabs, batch, scoring, report export
```

`util`, `parsers`, `decoders` and `analyses` have no DOM dependency and can be loaded in Node for testing.

## Licence & author

For research, education and professional forensic triage. Developed by [0x0806](https://github.com/0x0806). Automated results do not replace expert examination and are not a legal determination of authenticity.
