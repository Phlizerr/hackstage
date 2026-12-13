"""Soundtrack for the UAN demo film, driven by the film's own cue list (film/cues.json, from capture.mjs --cues).
A placeholder mix: a calm bed (D major, 96 BPM), a soft hit on every chapter push, UI foley on the frames where the
picture clicks, types, pops, lands or ticks. Checked numerically (onsets), not by ear.
    python3 sound.py film/cues.json out/sound.wav
"""
import json, os, sys, glob
sys.path.insert(0, glob.glob(os.path.expanduser('~/.claude/plugins/synced/*/higgsfield-motion-saas/skills/higgsfield-motion-saas/scripts/code'))[0])
import numpy as np
import sound_kit as S

cues_path, out = sys.argv[1], sys.argv[2]
D = json.load(open(cues_path))
DUR = D['comp']['duration']
S.init(DUR, seed=11)
cues = D['cues']
PUSHES = [12.5, 26.5, 42, 57, 74, 91, 105, 122, 137, 155]   # chapter pushes (the needle peaks on these)
MARK, END = 6.5, 159.6

# ---------------------------------------------------------------- the bed
BPM = 96; beat = 60 / BPM; bar = 4 * beat
CH = [[50, 57, 62, 66, 69], [47, 54, 59, 62, 66], [43, 50, 59, 62, 66], [45, 52, 57, 61, 64]]   # Dmaj9 · Bm7 · Gmaj7 · A
t, k = MARK, 0
while t < END + .1:
    d = 2 * bar; ch = CH[k % 4]
    S.add(S.saw_pad(ch, d + 1.0, 1.0, lp=1300, atk=.5, rel=1.1), t, .16, bus='mus', hall=.25)
    for j in range(2): S.add(S.bass(ch[0] - 12, bar * .97, .8), t + j * bar, .22 if j == 0 else .18, bus='mus')
    if t >= 12.5:   # a soft arpeggio once the chapters start
        notes = [ch[2] + 12, ch[3] + 12, ch[4] + 12, ch[3] + 12]
        for i in range(16):
            tt_ = t + i * beat / 2
            if tt_ < END - .2: S.add(S.pluck(notes[i % 4], .32, 1.0), tt_, .045, pan=-.35 if i % 2 else .35, bus='mus', echo=.18)
    t += d; k += 1
# pulse from the first chapter: a soft kick on 1 and 3, hats on 8ths
t = 12.5
while t < END - .2:
    i = round((t - 12.5) / (beat / 2))
    if i % 4 == 0: S.add(S.kick_t(1.0, decay=7.5, click=.1, drive=1.2), t, .32, bus='drum')
    S.add(S.hat2(1.0, .028), t, .045 if i % 2 else .03, pan=.25 if i % 2 else -.25, bus='drum')
    t += beat / 2
# the hook: a low drone, scattered notification blips, the riser into the mark
S.add(S.saw_pad([38, 45, 50], MARK + .4, 1.0, lp=600, atk=1.5, rel=.3), 0, .2, bus='mus', hall=.3)
rr = np.random.default_rng(3)
for tt_ in np.sort(rr.uniform(.4, 4.3, 14)):
    S.add(S.blip(rr.choice([1320, 1560, 1760, 2090]), .07, 1.0), tt_, .07, pan=rr.uniform(-.7, .7), room=.3)
S.add_end(S.riser2(1.95), MARK, .5, hall=.15)
S.hit(MARK, 1.15, 1.0, chord=[62, 66, 69, 74], clap_g=.2, cym=.08)
S.add(S.bell(74, 2.0, 1.0), MARK + .02, .09, hall=.4)
# chapter pushes: a whip peaking on the cut, a light hit
for c in PUSHES:
    S.add_end(S.whip(.3), c + .04, .32)
    S.hit(c, .55 if c != 155 else .8, .55, chord=[x + 12 for x in CH[PUSHES.index(c) % 4][1:4]], stab_g=.12, cym=.03)
# the end card
S.hit(END, 1.1, 1.0, chord=[62, 66, 69, 74], clap_g=.15, cym=.1)
S.add(S.saw_pad([50, 57, 62, 66, 69], 4.0, 1.0, lp=1500, atk=.05, rel=2.5), END, .18, hall=.35)
S.add(S.bell(81, 2.5, 1.0), END + .03, .08, hall=.45)


# ---------------------------------------------------------------- foley from the picture
def cad(s, seed):   # FILM.cadence(s, 0, 1, seed) (Park–Miller), same as the page
    st = seed or 1; d = []
    def r():
        nonlocal st; st = (st * 16807) % 2147483647; return st / 2147483647
    for i in range(1, len(s)):
        v = .55 + .9 * r()
        if s[i] == ' ' or s[i - 1] == ',': v *= 1.3
        d.append(v)
    tot = sum(d) or 1; out = [0.0]
    for v in d: out.append(out[-1] + v / tot)
    return out
TYPING = [(12.5 + 5.95, 12.5 + 6.6, 'Irina', 7), (57 + 2.0, 57 + 4.2, 'Verifică cu Scena Pro amplasarea turnurilor de delay', 11),
          (74 + 7.0, 74 + 7.4, '25000', 5), (74 + 7.7, 74 + 9.2, 'A doua ambulanță pentru nopțile de vineri și sâmbătă', 9),
          (137 + 2.2, 137 + 3.7, 'Ce urmează pentru Producție și site în următoarele două săptămâni?', 19)]
for a, b, s, seed in TYPING:
    for u in cad(s, seed): S.add(S.keyclick(1.0, .35), a + u * (b - a), .09, pan=.1, room=.12)
check = []
for q in cues:
    kd, t = q['kind'], q['t']
    if q['name'] in ('mark', 'cut-mark', 'end', 'recap') or t in PUSHES: continue
    if kd == 'click': S.add(S.mclick(1.0), t, .3, pan=.12, room=.15); check.append((q['name'][:14], t, 'hf'))
    elif kd == 'tick': S.add(S.tick(1.0, 2600), t, .07, room=.2)
    elif kd == 'pop': S.add(S.wpop(820), t, .22, room=.18)
    elif kd == 'blip': S.add(S.boop(700, 1180, .14, 1.0), t, .13, room=.2)
    elif kd == 'success': S.add(S.chime(81, 1.0, .9), t, .07, hall=.25); S.add(S.chime(86, 1.0, .9), t + .07, .05, hall=.25)
    elif kd == 'swish': S.add(S.whoosh(.35, 500, 2500, 1500, 9000, 1.0), t - .05, .1)
    elif kd == 'whoosh': S.add(S.whoosh(.6, 250, 1500, 900, 7000, 1.0), t - .05, .16)
    elif kd == 'riser':
        if q['name'] == 'suck': continue
        S.decode(t, 1.4 if q['name'] == 'c7-scan' else 4.0, .022, width=.5)
    elif kd == 'ui': S.add(S.whoosh(1.2, 120, 900, 300, 2500, 1.0), t, .12, hall=.3)
S.add(S.whoosh(.9, 2000, 9000, 200, 1200, 1.0), 158.7, .18, hall=.3)   # the window closes into the mark
S.master(out, fade_from=DUR - 1.6, fade_len=1.5, duck_depth=.35)
S.verify([('mark', MARK, 'lf')] + [('push', c, 'lf') for c in PUSHES] + check)
