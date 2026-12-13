# Turns the rendered invoice into a phone photo: the page lying on a desk, slightly turned, with soft light and a shadow.
import sys, numpy as np
from PIL import Image, ImageFilter, ImageDraw
src = Image.open(sys.argv[1]).convert('RGB'); out = sys.argv[2]
W, H = 1500, 2000
def coeffs(dst, srcp):
    A = []; B = []
    for (x, y), (u, v) in zip(dst, srcp):
        A.append([x, y, 1, 0, 0, 0, -u * x, -u * y]); A.append([0, 0, 0, x, y, 1, -v * x, -v * y]); B += [u, v]
    return np.linalg.solve(np.array(A, float), np.array(B, float)).tolist()
sw, sh = src.size
dst = [(205, 175), (1330, 128), (1395, 1855), (150, 1900)]          # page corners in the photo
rng = np.random.default_rng(7)
yy, xx = np.mgrid[0:H, 0:W]
bg = np.zeros((H, W, 3), float)
base = np.array([86, 74, 62], float)                                 # a dark wooden desk
grain = (np.sin(xx / 9.0 + np.sin(yy / 140.0) * 3) * 6 + rng.normal(0, 4, (H, W)))
bg[:] = base; bg += grain[..., None] * np.array([1, .85, .7])
bgi = Image.fromarray(np.clip(bg, 0, 255).astype('uint8'))
mask = Image.new('L', (W, H), 0); ImageDraw.Draw(mask).polygon(dst, fill=255)
shadow = Image.new('L', (W, H), 0); ImageDraw.Draw(shadow).polygon([(x + 22, y + 30) for x, y in dst], fill=150)
shadow = shadow.filter(ImageFilter.GaussianBlur(28))
bgi = Image.composite(Image.new('RGB', (W, H), (25, 20, 16)), bgi, shadow)
page = src.transform((W, H), Image.PERSPECTIVE, coeffs(dst, [(0, 0), (sw, 0), (sw, sh), (0, sh)]), Image.BICUBIC)
img = Image.composite(page, bgi, mask)
a = np.asarray(img).astype(float)
light = 0.86 + 0.2 * np.exp(-(((xx - W * .62) / (W * .7)) ** 2 + ((yy - H * .3) / (H * .75)) ** 2))   # window light from the top right
a *= light[..., None]; a *= np.array([1.02, 1.0, .95]); a += rng.normal(0, 2.2, a.shape)
img = Image.fromarray(np.clip(a, 0, 255).astype('uint8')).filter(ImageFilter.GaussianBlur(0.6))
img.save(out, quality=88)
print('photo', out, img.size)
