"""Build a forensic test corpus with known ground truth."""
import io, os, sys, zipfile, struct, zlib
import numpy as np
from PIL import Image, PngImagePlugin

SRC = sys.argv[1]
OUT = sys.argv[2]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(7)

base = Image.open(SRC).convert('RGB')
# downscale (area) to a clean 1200px wide "photo" and add mild sensor-like noise
w = 1200
base = base.resize((w, int(base.height * w / base.width)), Image.LANCZOS)
arr = np.asarray(base).astype(np.float32)
arr = np.clip(arr + rng.normal(0, 2.0, arr.shape), 0, 255).astype(np.uint8)
photo = Image.fromarray(arr)
W, H = photo.size

def save(img, name, **kw):
    p = os.path.join(OUT, name); img.save(p, **kw); return p

# 1. clean single-compressed JPEG
save(photo, 'clean_q90.jpg', quality=90)
# 2. clean lossless PNG (never JPEG)
save(photo, 'clean.png')

# 3. copy-move: clone a 160x160 patch by (+300, +60)
cm = arr.copy()
sx, sy, dx, dy, s = 150, 200, 330, 70, 170
cm[sy + dy:sy + dy + s, sx + dx:sx + dx + s] = arr[sy:sy + s, sx:sx + s]
save(Image.fromarray(cm), 'copymove.png')
save(Image.fromarray(cm), 'copymove_q95.jpg', quality=95)

# 4. splice: JPEG q60 background, paste region from a different (q95 once) source with smoothed noise, then save q95
bg = Image.open(io.BytesIO(_ := (lambda b: (photo.save(b, 'JPEG', quality=60), b.getvalue())[1])(io.BytesIO()))).convert('RGB')
bga = np.asarray(bg).copy()
patch = np.asarray(photo.transpose(Image.FLIP_LEFT_RIGHT)).astype(np.float32)
# shift patch by 3px so its grid is misaligned, and blur (no noise)
from PIL import ImageFilter
pimg = Image.fromarray(patch.astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2))
pa = np.asarray(pimg)
y0, x0, ph, pw = 300, 600, 260, 300
bga[y0:y0 + ph, x0:x0 + pw] = pa[y0 + 3:y0 + 3 + ph, x0 + 5:x0 + 5 + pw]
save(Image.fromarray(bga), 'splice_q95.jpg', quality=95)

# 5. LSB stego in PNG: sequential embedding of text across R,G,B LSBs (payload ~40% of capacity)
msg = (b'SECRET MESSAGE: the quick brown fox jumps over the lazy dog. ' * 4000)
bits = np.unpackbits(np.frombuffer(msg, dtype=np.uint8))
flat = arr.reshape(-1).copy()  # R,G,B interleaved per pixel == the tool's extraction order
nbits = min(len(bits), int(flat.size * 0.4))
flat[:nbits] = (flat[:nbits] & 0xFE) | bits[:nbits]
save(Image.fromarray(flat.reshape(arr.shape)), 'stego_lsb.png')
# 5b. random-bit LSB stego at 100% (detectable only by RS/chi)
flat2 = arr.reshape(-1).copy()
flat2 = (flat2 & 0xFE) | rng.integers(0, 2, flat2.size, dtype=np.uint8)
save(Image.fromarray(flat2.reshape(arr.shape)), 'stego_random_full.png')

# 6. appended ZIP after JPEG EOI
p = save(photo, 'appended_zip.jpg', quality=90)
zb = io.BytesIO()
with zipfile.ZipFile(zb, 'w') as z: z.writestr('hidden.txt', 'payload')
open(p, 'ab').write(zb.getvalue())

# 7. AI metadata PNG (Stable Diffusion style)
pi = PngImagePlugin.PngInfo()
pi.add_text('parameters', 'a cat in space\nNegative prompt: blurry\nSteps: 30, Sampler: Euler a, CFG scale: 7, Seed: 1234, Size: 512x512')
save(photo.resize((512, int(512 * H / W))), 'ai_params.png', pnginfo=pi)

# 8. upscaled 1.5x (resampling)
save(photo.crop((0, 0, 600, 400)).resize((900, 600), Image.BILINEAR), 'upscaled_1p5.png')

# 9. PNG with old JPEG history, cropped by (3,5)
j = Image.open(io.BytesIO((lambda b: (photo.save(b, 'JPEG', quality=75), b.getvalue())[1])(io.BytesIO()))).convert('RGB')
save(j, 'png_from_jpeg.png')
save(j.crop((3, 5, W, H)), 'png_from_jpeg_cropped.png')

# 10. double JPEG q60 -> q90 aligned
d1 = Image.open(io.BytesIO((lambda b: (photo.save(b, 'JPEG', quality=60), b.getvalue())[1])(io.BytesIO()))).convert('RGB')
save(d1, 'double_q60_q90.jpg', quality=90)

# 11. truncated JPEG
data = open(os.path.join(OUT, 'clean_q90.jpg'), 'rb').read()
open(os.path.join(OUT, 'truncated.jpg'), 'wb').write(data[: len(data) * 2 // 3])

# 12. wrong extension: PNG named .jpg
open(os.path.join(OUT, 'really_png.jpg'), 'wb').write(open(os.path.join(OUT, 'clean.png'), 'rb').read())

# 13. not an image
open(os.path.join(OUT, 'notimage.jpg'), 'wb').write(b'hello world, I am not an image' * 10)

# 14. RGBA png with transparency + stego in transparent region
rgba = np.dstack([arr, np.full((H, W), 255, np.uint8)])
rgba[:200, :200, 3] = 0
save(Image.fromarray(rgba, 'RGBA'), 'rgba_transparent.png')

# 15. grayscale jpeg & tiny image
save(photo.convert('L'), 'gray.jpg', quality=85)
save(photo.resize((40, 30)), 'tiny.png')
# 16. flat synthetic graphic (screenshot-like)
g = np.full((400, 600, 3), 245, np.uint8); g[50:120, 50:550] = (30, 90, 200); g[200:380, 100:300] = (220, 40, 40)
save(Image.fromarray(g), 'flat_graphic.png')
print('ok', W, H)
