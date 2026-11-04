# Image Forensics Tool

A static, dependency-free web app for examining whether an image has been edited, re-compressed, cloned, generated or has data hidden in it. Everything runs in your browser. Images are never uploaded.

**Live demo:** https://0x0806.github.io/Image-Forensics-Tool/

Open `index.html` directly or serve the folder with any static server. There is no build step.

## What it does

Each test returns a severity (Clean, Low, Medium, High), the evidence behind it and a visualisation. A weighted **suspicion index** (0–100) combines the finished tests. Direct evidence such as hidden data or AI-generator metadata counts far more than statistical heuristics. The index is a triage aid, not a probability of forgery.

| Area | Tests |
|---|---|
| **File & metadata** | Real format detection (magic bytes vs. extension/MIME), full EXIF/TIFF parser with GPS, XMP, ICC, JPEG/PNG/GIF/WebP structure, PNG CRC checks, data appended after the end marker (with payload type sniffing), EXIF thumbnail vs. image mismatch, date and dimension consistency, editing-software and AI/C2PA provenance traces, MD5 and SHA-256 |
| **Compression** | JPEG quality from the real quantisation tables (IJG fit), table fingerprint, 8×8 grid phase (detects crops/shifts and past JPEG history in PNGs), regional grid-mismatch map, double-quantisation test, resampling (interpolation) detection, JPEG ghosts |
| **Pixels** | Histograms with moments, clipping and comb detection; Error Level Analysis with texture-normalised outlier tiles; local noise map (Immerkaer); PRNU camera fingerprint built from reference photos and correlated with the image |
| **Steganography** | Chi-square pairs-of-values test with real p-values (progressive), RS analysis payload estimate, LSB payload extraction with signature detection, bit-plane explorer |
| **Manipulation** | DCT block-matching copy-move detector with shift-vector voting; combined splicing map that fuses noise, ELA, JPEG grid, focus and illumination cues; illumination-direction and edge/focus consistency |
| **Synthetic images** | 2-D FFT power spectrum, radial slope and periodic-peak detection, explicit AI-generator metadata, with honest caveats |
| **Context** | NOAA sun position for the claimed place and time, shadow-direction analysis, optional OpenStreetMap preview and Open-Meteo historical-weather cross-check (only on click) |
| **Comparison** | aHash, dHash and DCT pHash, SSIM/PSNR with wipe and difference views, near-duplicate matrix across a batch, links to reverse-image-search engines |
| **Tools** | Forensic viewer (channel isolation, levels, equalise, sharpen, high-pass, noise amplifier, gradients, 8× loupe), lightbox with pan/zoom, light/dark theme, keyboard navigation |
| **Output** | JSON, self-contained HTML report with embedded visualisations, PDF via the print dialog, batch CSV; case ID, examiner and notes fields |

## Offline use

When served over HTTPS (e.g. GitHub Pages) the app registers a service worker and can be installed and used offline.

## Using it

1. Drop, browse or paste (`Ctrl+V`) one or more images. Several files open as a film strip and a batch table.
2. Analyses run automatically. Pick a test in the left rail; `1`–`9` jump between tabs, `?` shows help.
3. Use **Re-run** after changing a test's controls, and **Settings** to change the analysis resolution.
4. Export from **Report & Export**.

## Limits worth knowing

- Forensic cues are circumstantial. Re-saving, resizing, screenshots and platform processing can create or erase any of them. Combine independent tests and context.
- Copy-move finds translated copies only (no rotation or scaling).
- Steganography tests target spatial-domain LSB embedding, not DCT-domain schemes inside JPEG.
- Resampling detection finds non-integer up-scaling (e.g. 1.5×); down-scaling, rotation and exact 2× are not reliably detected.
- Double-JPEG detection works when the last save was at equal or higher quality than the first.
- AI-image cues from pixels are hints. Only explicit metadata (C2PA, generator parameters) is strong evidence.
- Images larger than the configured region (default 2560 px) are analysed on a native-resolution central crop so JPEG grids and noise stay intact.
- HEIC/TIFF/AVIF decoding depends on your browser.

## Privacy

All processing is local. The only network requests are the ones you trigger explicitly: the map preview (openstreetmap.org) and the weather check (open-meteo.com), which send coordinates or a place name and a date. There are no analytics and no cookies; settings use `localStorage`.

## Project layout

```
index.html        page shell
style.css         design system (light table / darkroom themes)
js/util.js        statistics, FFT/DCT, MD5/SHA-256/CRC32, helpers
js/parsers.js     JPEG/PNG/GIF/WebP/TIFF/EXIF/XMP/ICC parsing, quantisation analysis
js/analyses.js    pure algorithms (DOM-free): ELA, RS/chi-square, copy-move, noise, PRNU, spectrum, hashes, sun…
js/ui.js          DOM helpers, charts, lightbox
js/modules*.js    the analysis modules and their views
js/app.js         loading, tabs, batch, scoring, report export
```

`util`, `parsers` and `analyses` have no DOM dependency and can be loaded in Node for testing.

## Licence & author

For research, education and professional forensic triage. Developed by [0x0806](https://github.com/0x0806). Automated results do not replace expert examination and are not a legal determination of authenticity.
