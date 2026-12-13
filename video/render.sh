#!/bin/bash
# render.sh <out.mp4> [sub=3] [workers=4] [subhi=10]
#   parallel headless captures (interleaved frames, sub-frame samples as JPEG) → blend_encode.py (average → ffmpeg H.264)
set -e
cd "$(dirname "$0")"
OUT=$(realpath -m "$1"); SUB=${2:-3}; WK=${3:-4}; SUBHI=${4:-10}
HIWIN="4.5-6.95,9.0-11.55,12.05-12.95,26.05-26.95,34.6-35.2,41.55-42.45,56.55-57.45,65.9-68.2,70.25-71.05,72.4-73.0,73.55-74.45,84.8-85.55,87.35-87.95,90.55-91.45,104.55-105.45,106.3-107.0,108.4-109.35,115.2-116.1,121.55-122.95,129.7-130.35,136.55-137.45,137.95-138.6,154.55-155.45,158.6-159.7"
WORK=${WORK:-${SCRATCH:-/tmp/uan-video}/render}; rm -rf "$WORK"; mkdir -p "$WORK/sub" "$WORK/tmp"
export HFT_BROWSER=/opt/pw-browsers/chromium-1243/chrome-linux64/chrome CAP_TMP="$WORK/tmp"
T0=$(date +%s)
for i in $(seq 0 $((WK-1))); do
  F=$(python3 -c "print((round(${FROM:-0}*30)+$i)/30)")
  EXTRA=(); [ -n "$TO" ] && EXTRA+=(--to "$TO")
  CAP_PORT=$((9700+i*13)) node capture.mjs film/index.html "$WORK/sub" --from $F --every $WK --sub $SUB --subhi $SUBHI --hiwin "$HIWIN" --jpg "${EXTRA[@]}" > "$WORK/log_$i.txt" 2>&1 &
done
wait
grep -h "SCENE ERRORS\|EXC\|did not" "$WORK"/log_*.txt | sort -u | head -8 || true
echo "captured in $(( $(date +%s) - T0 )) s"
python3 blend_encode.py "$WORK/sub" "$OUT" ${FROM:-0} ${TO:-164}
echo "-> $OUT  ($(( $(date +%s) - T0 )) s)"
