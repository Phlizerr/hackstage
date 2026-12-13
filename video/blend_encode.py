# Average each frame's sub-frame JPEGs (motion blur) and pipe the frames, in order, to ffmpeg (H.264, BT.709).
# usage: python3 blend_encode.py <subdir> <out.mp4> <from_s> <to_s>
import sys, os, re, glob, subprocess
import numpy as np
from PIL import Image
from multiprocessing import Pool
sub, out, a, b = sys.argv[1], sys.argv[2], float(sys.argv[3]), float(sys.argv[4])
FPS = 30
groups = {}
for f in os.listdir(sub):
    m = re.match(r'f_(\d+)_(\d+)\.', f)
    if m: groups.setdefault(int(m.group(1)), []).append(os.path.join(sub, f))
n0, n1 = round(a * FPS), round(b * FPS)
miss = [n for n in range(n0, n1) if n not in groups]
if miss: sys.exit(f'{len(miss)} frames missing, e.g. {miss[:8]}')
def job(n):
    acc = None
    for f in groups[n]:
        x = np.asarray(Image.open(f).convert('RGB'), dtype=np.float32)
        acc = x if acc is None else acc + x
    return np.clip(acc / len(groups[n]) + 0.5, 0, 255).astype(np.uint8).tobytes()
cmd = ['ffmpeg', '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', '1920x1080', '-r', str(FPS), '-i', '-',
       '-vf', 'scale=out_color_matrix=bt709:out_range=tv,format=yuv420p', '-c:v', 'libx264', '-preset', 'slow', '-crf', '15',
       '-profile:v', 'high', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
       '-movflags', '+faststart', out]
ff = subprocess.Popen(cmd, stdin=subprocess.PIPE)
with Pool(4) as pool:
    for i, buf in enumerate(pool.imap(job, range(n0, n1), chunksize=4)):
        ff.stdin.write(buf)
        if i % 300 == 0: print('frame', n0 + i, flush=True)
ff.stdin.close(); ff.wait()
print('encoded', n1 - n0, 'frames ->', out)
