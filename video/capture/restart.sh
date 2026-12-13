#!/bin/bash
# restarts the local UAN dev server (fresh in-memory demo) with the stand-in reader, then applies the film's setup
pkill -f 'node dev-server.mjs'; pkill -f fake-anthropic.mjs; sleep 1
mkdir -p "${SCRATCH:-/tmp/uan-video}/local"
(cd /home/user/hackstage/video/capture && DELAY=4000 nohup node fake-anthropic.mjs > ${SCRATCH:-/tmp/uan-video}/local/fake.log 2>&1 &)
cd /home/user/hackstage/tools
LOG=${SCRATCH:-/tmp/uan-video}/local/dev.log
ANTHROPIC_API_KEY=sk-local-standin ANTHROPIC_BASE_URL=http://127.0.0.1:8799 DEMO_TICK_MS=600000 DROP_TICK_MS=600000 nohup node dev-server.mjs --demo > $LOG 2>&1 &
until grep -q "dev server on" $LOG; do sleep 2; done
cd /home/user/hackstage/video/capture && node sql.mjs local-setup.sql | tail -2
