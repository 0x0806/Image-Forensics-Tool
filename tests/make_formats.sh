#!/bin/bash
# Build one file per supported format (plus damaged variants) from a clean source.
set -e
OUT="$1"; mkdir -p "$OUT"
SRC=/usr/share/sddm/themes/maldives/background.jpg
B="$OUT/_base.png"
magick "$SRC" -resize 640x433! "$B"
magick "$B" -alpha set -channel A -evaluate set 100% +channel "$OUT/_rgba.png"
magick "$B" -compress None "$OUT/f_tiff_none.tif"
magick "$B" -compress LZW "$OUT/f_tiff_lzw.tif"
magick "$B" -compress Zip "$OUT/f_tiff_zip.tiff"
magick "$B" -compress JPEG -quality 85 "$OUT/f_tiff_jpeg.tif"
magick "$B" -compress RLE "$OUT/f_tiff_packbits.tif"
magick "$B" -depth 16 -compress LZW "$OUT/f_tiff_16bit_lzw.tif"
magick "$B" -colorspace Gray -compress Zip "$OUT/f_tiff_gray_zip.tif"
magick "$B" -define tiff:tile-geometry=128x128 -compress LZW "$OUT/f_tiff_tiled.tif"
magick "$B" -colors 64 -type Palette -compress LZW "$OUT/f_tiff_palette.tif"
magick "$B" -colorspace CMYK -compress LZW "$OUT/f_tiff_cmyk.tif"
magick "$B" -quality 60 "$OUT/f_heic.heic"
magick "$B" -quality 60 "$OUT/f_avif.avif"
magick "$B" -quality 85 "$OUT/f_jxl.jxl"
magick "$B" -compress RLE "$OUT/f_tga_rle.tga"
magick "$B" -compress None "$OUT/f_tga_raw.tga"
magick "$B" "$OUT/f_ppm.ppm"
magick "$B" -colorspace Gray "$OUT/f_pgm.pgm"
magick "$B" -threshold 50% "$OUT/f_pbm.pbm"
magick "$B" -compress None "$OUT/f_ppm_ascii.ppm"
magick "$OUT/_rgba.png" "$OUT/f_pam.pam"
magick "$B" -endian LSB "$OUT/f_pfm.pfm"
magick "$B" "$OUT/f_psd.psd"
magick "$B" -compress None "$OUT/f_psd_raw.psd"
magick "$B" "$OUT/f_qoi.qoi"
magick "$B" "$OUT/f_pcx.pcx"
magick "$B" -colors 200 "$OUT/f_pcx_8bit.pcx"
magick "$B" "$OUT/f_hdr.hdr"
magick "$B" -define dds:compression=dxt1 "$OUT/f_dds_dxt1.dds"
magick "$OUT/_rgba.png" -define dds:compression=dxt5 "$OUT/f_dds_dxt5.dds"
magick "$B" -define dds:compression=none "$OUT/f_dds_none.dds"
magick "$B" -resize 64x64 "$OUT/f_ico.ico"
magick "$B" "$OUT/f_bmp.bmp"
magick "$B" -quality 80 "$OUT/f_webp_lossy.webp"
magick "$B" -define webp:lossless=true "$OUT/f_webp_lossless.webp"
magick "$B" -colors 128 "$OUT/f_gif.gif"
magick "$B" "$OUT/f_jp2.jp2" || true
magick "$B" -compress Zip "$OUT/f_exr.exr" || true
magick "$B" -quality 90 "$OUT/f_jfif.jfif"
cp "$OUT/f_bmp.bmp" "$OUT/f_dib.dib"
cat > "$OUT/f_svg.svg" <<'EOF'
<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300"><metadata>Created with Inkscape</metadata><rect width="400" height="300" fill="#1e293b"/><circle cx="200" cy="150" r="90" fill="#38bdf8"/></svg>
EOF
# RAW-like: TIFF container (Canon-ish EXIF) carrying an embedded JPEG preview, named .cr2 / .nef / .dng
magick "$B" -compress JPEG -quality 90 "$OUT/f_raw_preview.dng"
exiftool -q -overwrite_original -Make=Canon -Model="Canon EOS R5" "$OUT/f_raw_preview.dng" || true
# CR3-like (ISOBMFF crx brand) with embedded JPEG preview
python3 - "$OUT" <<'EOF'
import sys,io
from PIL import Image
o=sys.argv[1]
b=io.BytesIO(); Image.open(o+'/_base.png').convert('RGB').save(b,'JPEG',quality=88); j=b.getvalue()
ftyp=b'\x00\x00\x00\x18ftypcrx \x00\x00\x00\x01crx isom'
prvw=(8+len(j)).to_bytes(4,'big')+b'PRVW'+j
open(o+'/f_cr3_like.cr3','wb').write(ftyp+prvw)
EOF
# damaged variants
for f in f_tiff_lzw.tif f_psd.psd f_tga_rle.tga f_qoi.qoi f_dds_dxt1.dds f_heic.heic f_pcx.pcx; do
  head -c $(( $(stat -c%s "$OUT/$f") / 2 )) "$OUT/$f" > "$OUT/bad_trunc_$f"
done
head -c 4096 /dev/urandom > "$OUT/bad_random.tif"
printf 'P6\n99999 99999\n255\n' > "$OUT/bad_huge_header.ppm"
rm "$OUT/_rgba.png" "$OUT/_base.png"
ls "$OUT" | wc -l
