#!/bin/bash
# still.sh "t1,t2,…" outdir [scale]  → PNG stills of the film, plus a contact sheet at 1/3 size
cd "$(dirname "$0")"
mkdir -p "${SCRATCH:-/tmp/uan-video}"
OUT=${2:-${SCRATCH:-/tmp/uan-video}/stills}; mkdir -p "$OUT"; rm -f "$OUT"/still_*.png
HFT_BROWSER=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome CAP_PORT=${CAP_PORT:-9611} CAP_TMP=${SCRATCH:-/tmp/uan-video} \
  node capture.mjs film/index.html "$OUT" --stills "$1" 2>&1 | grep -v "^frame" | tail -15
python3 - "$OUT" <<'PY'
import sys,glob
from PIL import Image
fs=sorted(glob.glob(sys.argv[1]+'/still_*.png'), key=lambda f: float(f.split('_')[-1][:-4]))
ims=[Image.open(f).convert('RGB').resize((640,360)) for f in fs]
if not ims: sys.exit()
cols=2 if len(ims)>1 else 1; rows=(len(ims)+cols-1)//cols
sh=Image.new('RGB',(cols*644,rows*364),'white')
for i,im in enumerate(ims): sh.paste(im,((i%cols)*644,(i//cols)*364))
sh.save(sys.argv[1]+'/sheet.png'); print('sheet', len(ims))
PY
