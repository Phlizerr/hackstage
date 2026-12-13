# UAN demo film

A 164-second film (1920×1080, 30 fps) of UAN's key features, built as code: `film/index.html` draws frame *t* from real screenshots of UAN (`shots/`), and headless Chrome captures it frame by frame.

## Layout

| Path | What it is |
|---|---|
| `film/` | The film page. `engine.js` (easings, keyframes, typing cadence, seeded random), `kit.js` (browser frame, layers, rings, cursor, phone, captions, chapters), `scenes/*.js` (hook, nine chapters, outro), `data.js` (the shots' element positions), `cues.json` (sound cues). |
| `shots/` | PNG screenshots of UAN plus the JSON boxes of the elements the film points at. |
| `capture/` | How the shots were taken: `restart.sh` (fresh local UAN with the demo seeded and a stand-in invoice reader), `local-setup.sql`, `shoot.mjs` and the `r_*.mjs` recipes (Playwright, 1440 px), `tg.mjs` (Telegram updates fed to the bot's own database logic), `make-invoice.mjs` + `photo.py` (the photographed invoice). |
| `capture.mjs` | Headless capture of the film page (sub-frame samples for motion blur). |
| `still.sh` | `./still.sh "12.5,40" [outdir]`: stills and a contact sheet, for checking. |
| `render.sh` | `./render.sh out/uan_demo_nosound.mp4 4 4 10`: the full render (4 sub-frames, 10 in fast windows, 4 workers), then `blend_encode.py` averages and encodes with ffmpeg. |
| `sound.py` | The synth sound track (`out/sound.wav`), timed to `film/cues.json`. Placeholder quality: checked numerically, not by ear. |

Temporary files go to `$SCRATCH` (default `/tmp/uan-video`); `WORK` sets the render's folder. `out/` is not committed.

## Mux the sound

```bash
ffmpeg -i out/uan_demo_nosound.mp4 -i out/sound.wav -c:v copy -c:a aac -b:a 256k -shortest -movflags +faststart out/uan_demo.mp4
```

## What is real

- Every screen is UAN's own, at 1440 px. Writes (task assignment, budget move, invoice capture, Telegram decision) were done on a local UAN with the same code and demo seeds as https://uan-nine.vercel.app, so the hosted demo's data stays untouched. The assistant's answer was captured on the hosted UAN (nothing applied); the film streams it faster than it arrived.
- The invoice reading on the local server came from a stand-in for the reader's API that returns the values printed on the invoice; the reader is not deployed on the hosted UAN.
- The Telegram messages are what UAN's bot logic produced for simulated updates (no Telegram account was used). The "Înregistrează decizia" offer comes from a text rule, not from AI.
