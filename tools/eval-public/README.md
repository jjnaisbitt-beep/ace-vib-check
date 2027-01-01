# Public data check (tools/eval-public)

Runs the app's own vibration code, **unchanged**, on public labelled recordings and counts what it says: the first honest test
of the rules on rigs they were never tuned on (builds/local-model-plan.md, "next 2 days", steps 1 to 3). Nothing here is part of
the app or its service worker (build-sw only walks app/). No model is trained here.

**The data never goes in this repo.** It lives under `/mnt/project-files/ace-app-swarm/public-data/<set>/`. Only this script,
`sets.json` and this README are committed.

## What it runs, per 10 s window (the phone's own sequence, from app/route/route.js and app/shared/bearing.js)

1. Read the recording: MAT v5 through `mat2bin.py` (scipy, run isolated with `python3 -I`, cached in /tmp/evalpub-cache), or CSV.
2. Scale to g as `sets.json` says (volts over the sensor's sensitivity, or m/s² over 9.80665, or already g).
3. Resample to 48 kHz, the phone's rate (`--native` keeps the set's own rate). Method (lib.js `resample`): band-limited
   interpolation with a Kaiser-windowed sinc (beta 8.6, 32 zero crossings a side), cutoff 0.45 × the lower of the two rates,
   polyphase tables for the L/M ratio (200 k → 48 k is 6/25, 42 k → 48 k is 8/7). Checked: a tone from 25 Hz to 8 kHz keeps its
   amplitude to 0.1%, 30 kHz from a 200 kHz file is gone. From 42 kHz the top is 18.9 kHz (the envelope band stops at 8 kHz).
4. Keep the samples as the app keeps a reading: x = g / 115.6 (Digiducer channel A full scale, `AceVib.FS.A`).
5. Cut into 10 s windows (`--win`); a record shorter than that is used whole and marked `short`.
6. Twice, once with the set's documented shaft speed typed in (encoder mean over the window, or the stated constant speed) and
   once with no speed (a tech who leaves it blank):
   - `AceVib.analyzeAuto(x, 48000, { fsG, typedRpm })` or `{ fsG }`: overall velocity (10–1000 Hz), the speed it used or found
   - `AceVib.level5(overall, twoXoverOneX, AceVib.limitsFor({ hp }))`: the 1–5 grade (lab rigs: means little, see below)
   - `AceVib.maybeStopped`, `AceVib.knock` (recorded only; the phone would ask the tech whether it runs, assumed yes here)
   - `AceVib.bearingCheck(x, sr, fsG, AceVib.bearingRef(out))`: the blind bearing check
   - where the set publishes the bearing geometry, `AceBearings.fromGeometry(z, d, D, angle)` and
     `AceVib.bearingCheck(x, sr, fsG, AceVib.bearingRef(out), { f, q: 0.0005, id, r: out })`: the known-rate check, exactly as the route passes it

## What it counts

Per set, class (healthy, inner, outer, ball, cage, combined, or the motor faults), stage (developing or faulty; the speed profile
for the time-varying set) and speed mode:

- **flagged / missed**: a bearing-fault window where the check found / didn't find a family
- **false alarm**: a healthy window it flagged. On non-bearing faults (unbalance, misalignment...) a flag is counted as flagged
  and listed apart, never as a hit
- **can't tell**: no envelope (under 2 s or under 8 kHz), or for the known-rate check no usable speed (`need: 'speed'`) or every
  rate too close to a running speed harmonic to tell
- **named right / wrong**: the rate the known-rate check named against the class (outer → BPFO, inner → BPFI, ball → BSF; a cage
  fault has no rate the app checks, so any name there is wrong; combined accepts any). The blind check's family is also matched to
  the nearest rate within 3% in `windows.csv` (`bOn`)
- **speed found right / wrong / unclear** (no speed given): `oneXHz` within 2% of the documented speed

Every window's numbers go to `<data>/_results/windows.csv`; `--report file.md` writes the tables.

## Adding or checking a set

```
node tools/eval-public/eval.js --inspect --sets uored-vafcls      # files, variables, lengths, min/max/rms, label match
```

Fill `sets.json` from the set's own README or data paper: file pattern and label rules (named groups `stage` and `unit`),
accelerometer variable and unit, speed (encoder channel and pulses per turn, or a constant), bearing geometry, motor HP. Empty its
`verify` list once each item is checked against the downloaded files; until then `eval.js` won't run it without `--allow-unverified`.

## Self-test

`node tools/eval-public/selftest.js` makes 8 made-up 200 kHz MAT files shaped like the Ottawa time-varying set (`make-synthetic.py`)
and checks that the whole path connects: encoder speed right, healthy not flagged, inner and outer flagged and named. It says
nothing about real machines.

## Limits to keep in mind when reading results

- Lab rigs: small bearings, small motors, stud or adhesive mounts, seeded faults. Their velocity levels aren't plant-scale, so the
  grade means little here; the bearing check and speed finding are what's tested.
- With no speed and no nameplate, the app only accepts a running speed inside an induction motor's slip window (19–20, 28.5–30,
  57–60 Hz). Rig shafts at other speeds come out `none`, and the known-rate check then can't tell. That is the app's design, and
  the count shows how often it bites.
- The Ottawa time-varying set ramps its speed inside each record; the app assumes a steady speed. The typed speed is the window's
  mean. `--win 2` gives shorter, steadier windows (report them apart from the 10 s run).
- The phone skips the bearing check on clipped recordings (over 0.05% of samples at full scale); here clipping is only recorded
  (`clipShare`, `peakG`).

## Credits (CC BY 4.0: credit the authors, link the licence, say what was changed)

Licence: Creative Commons Attribution 4.0 International, https://creativecommons.org/licenses/by/4.0/. Changes made here:
resampled to 48 kHz, scaled to g, cut into windows; no data is redistributed. Full author lists, titles, versions and DOIs
are to be copied from each set's Mendeley page when the data is downloaded (see `sets.json`).
