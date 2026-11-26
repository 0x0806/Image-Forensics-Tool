"""Second corpus: independent clean sources (held-out set) + positives with location ground truth."""
import io, os, sys, json, shutil, subprocess
import numpy as np
from PIL import Image, ImageFilter, PngImagePlugin

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(11)
truth = {}

def jpeg_bytes(img, q):
    b = io.BytesIO(); img.save(b, 'JPEG', quality=q); return b.getvalue()

def reload(b):
    return Image.open(io.BytesIO(b)).convert('RGB')

# ---- clean, independent real-world files, copied untouched ----
clean_src = {
    'clean_redstone.jpg': '/usr/share/sddm/themes/Red-Stone/background.jpg',
    'clean_iggy.jpg': '/usr/share/rofi/themes/iggy.jpg',
    'clean_shell_screenshot.jpg': '/usr/share/hyde-cli/shell_fish.jpg',
    'clean_maldives_orig.jpg': '/usr/share/sddm/themes/maldives/background.jpg',
    'clean_vnc.png': '/usr/share/backgrounds/gnome/vnc-l.png',
}
for k, v in clean_src.items():
    if os.path.exists(v): shutil.copy(v, os.path.join(OUT, k))
# render-like images (gnome jxl wallpaper → png, kde png) downsized
for name, src in [('clean_render_amber.png', '/usr/share/backgrounds/gnome/amber-l.jxl'), ('clean_kde_next.png', '/usr/share/wallpapers/Next/contents/images/5120x2880.png')]:
    if os.path.exists(src):
        subprocess.run(['magick', src, '-resize', '1600x1600>', os.path.join(OUT, name)], check=True)

# ---- positives on a second independent photo (redstone) ----
rs = Image.open('/usr/share/sddm/themes/Red-Stone/background.jpg').convert('RGB')
a = np.asarray(rs).copy()
H, W = a.shape[:2]
# copy-move with an arbitrary shift, saved as q92 JPEG
sx, sy, s, dx, dy = 400, 600, 200, 517, -263
a2 = a.copy(); a2[sy + dy:sy + dy + s, sx + dx:sx + dx + s] = a[sy:sy + s, sx:sx + s]
Image.fromarray(a2).save(os.path.join(OUT, 'pos_copymove_redstone.jpg'), quality=92)
truth['pos_copymove_redstone.jpg'] = {'module': 'copymove', 'rects': [[sx, sy, s, s], [sx + dx, sy + dy, s, s]]}

# splice: paste a region from iggy (different camera / compression) into redstone, save q90
ig = Image.open('/usr/share/rofi/themes/iggy.jpg').convert('RGB')
ig = reload(jpeg_bytes(ig.resize((W, int(ig.height * W / ig.width))), 55))
iga = np.asarray(ig)
py, px, ph, pw = 300, 1100, 320, 380
a3 = np.asarray(reload(jpeg_bytes(rs, 70))).copy()
a3[py:py + ph, px:px + pw] = iga[100 + 3:100 + 3 + ph, 200 + 5:200 + 5 + pw]
Image.fromarray(a3).save(os.path.join(OUT, 'pos_splice_redstone.jpg'), quality=90)
truth['pos_splice_redstone.jpg'] = {'module': 'splice', 'rects': [[px, py, pw, ph]]}

# PNG stego with gAMA chunk (tests decode colour conversion), sequential text 30%
msg = b'Attack at dawn. ' * 50000
bits = np.unpackbits(np.frombuffer(msg, np.uint8))
flat = np.asarray(Image.open('/usr/share/backgrounds/gnome/vnc-l.png').convert('RGB')).reshape(-1).copy()
n = min(len(bits), int(flat.size * 0.3)); flat[:n] = (flat[:n] & 0xFE) | bits[:n]
img = Image.fromarray(flat.reshape(np.asarray(Image.open('/usr/share/backgrounds/gnome/vnc-l.png').convert('RGB')).shape))
p = os.path.join(OUT, 'pos_stego_gamma.png'); img.save(p)
subprocess.run(['magick', p, '-define', 'png:include-chunk=gAMA', '-gamma', '1.0', '-set', 'gamma', '0.6', 'PNG24:' + p], check=True)
truth['pos_stego_gamma.png'] = {'module': 'stego'}

# ---- false-positive traps ----
base = Image.open('/usr/share/sddm/themes/maldives/background.jpg').convert('RGB')
base = base.resize((1200, 812), Image.LANCZOS)
p = os.path.join(OUT, 'trap_orient180_h812.jpg'); base.save(p, quality=90)
subprocess.run(['exiftool', '-q', '-overwrite_original', '-Orientation#=3', p], check=True)
p = os.path.join(OUT, 'trap_caption_imagen.jpg'); base.save(p, quality=90)
subprocess.run(['exiftool', '-q', '-overwrite_original', '-ImageDescription=Imagen de la playa, Firefly cove', '-Make=Apple', '-Model=iPhone 13', p], check=True)
# phone-style multi-picture JPEG: primary + MPF secondary image appended (gain map style)
p = os.path.join(OUT, 'trap_mpf_gainmap.jpg')
prim = jpeg_bytes(base, 90); sec = jpeg_bytes(base.resize((300, 203)).convert('L').convert('RGB'), 80)
# insert a minimal MPF APP2 segment after SOI so the parser knows it's multi-picture
mpf_body = b'MPF\x00' + b'MM\x00\x2a\x00\x00\x00\x08' + b'\x00\x00' + b'\x00\x00\x00\x00'
seg = b'\xff\xe2' + (len(mpf_body) + 2).to_bytes(2, 'big') + mpf_body
open(p, 'wb').write(prim[:2] + seg + prim[2:] + sec)
# Google motion photo: JPEG + MP4 trailer, XMP declares MotionPhoto
p = os.path.join(OUT, 'trap_motionphoto.jpg'); base.save(p, quality=90)
subprocess.run(['exiftool', '-q', '-overwrite_original', '-XMP-GCamera:MicroVideo=1', '-XMP-GCamera:MicroVideoOffset=40', p])
open(p, 'ab').write(b'\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom' + b'\x00' * 16)
# noise inconsistencies in a noisy PNG (needs corpus/clean.png from make_corpus.py, passed as argv[2])
if len(sys.argv) > 2:
    im = Image.open(sys.argv[2]).convert('RGB'); a = np.asarray(im).copy(); x, y, w, h = 500, 250, 300, 260
    b = a.copy(); b[y:y + h, x:x + w] = np.asarray(im.filter(ImageFilter.GaussianBlur(1.3)))[y:y + h, x:x + w]
    Image.fromarray(b).save(os.path.join(OUT, 'pos_noise_denoised.png')); truth['pos_noise_denoised.png'] = {'module': 'noise', 'rects': [[x, y, w, h]]}
    c = a.astype(np.float32); c[y:y + h, x:x + w] += np.random.default_rng(3).normal(0, 6, (h, w, 3))
    Image.fromarray(np.clip(c, 0, 255).astype(np.uint8)).save(os.path.join(OUT, 'pos_noise_extra.png')); truth['pos_noise_extra.png'] = {'module': 'noise', 'rects': [[x, y, w, h]]}
json.dump(truth, open(os.path.join(OUT, 'truth.json'), 'w'), indent=1)
print('done')
