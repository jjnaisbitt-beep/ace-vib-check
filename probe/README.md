# Ace mic probe v1

A clip-on boot for the phone's bottom edge. A tube with a small bell at the tip carries sound from the one spot the tip touches straight into the phone's bottom mic, and the boot blocks most room noise. It works like a mechanic's stethoscope, but for the phone.

![preview](probe-preview.png)

## Files

- `ace-mic-probe-bare-iphone.stl`: iPhone 15 / 16 / Pro with no case (71.8 x 8.3 mm)
- `ace-mic-probe-slim-case.stl`: phone in a slim case (75 x 11 mm)
- `ace-mic-probe-rugged-case.stl`: phone in a thick case (78 x 14 mm)
- `make_probe.py`: change the sizes at the top and run it to make a new fit (`pip install trimesh manifold3d numpy`)

## Printing

- **Material:** PETG first. TPU (95A) seals and grips better once the fit is right.
- **Orientation:** as the STL comes, open pocket on the bed and tip up. No supports.
- **Settings:** 0.2 mm layers, 4 walls, 30% infill. 4 walls keep the tube airtight.
- **Seal:** put a thin strip of foam tape on the floor around the channel, so the phone's edge seals on it. A leak lets room noise in.

## Fitting it

1. Slide the phone's bottom edge into the boot.
2. The small raised dot goes on the side with the mic grille, not the speaker grille. On most iPhones the mic is the left grille with the screen facing you. To be sure, play music: the grille the sound comes out of is the speaker, so put the dot on the other side. Turn the boot around to swap sides.
3. In the check page, switch to Phone mic and tick **Ace probe clip is on**.
4. Press the bell flat on the spot, keep fingers off the tube, and tap START.

## How it should change the readings

- **Room noise drops a lot.** The bell sealed on the metal makes a small closed air pocket. The machine surface pumps that air, and the tube takes it to the mic. Sound from the room has a hard time getting in.
- **Knocks get clearer.** Bearing defects and rubs show as sharp spikes, so the knock score should rise when there is a real problem and stay low on a healthy machine.
- **Readings repeat better** because the tip is on the same spot every time, not "about an inch away".
- **Loudness numbers are different** with and without the probe. The page keeps a separate normal for each and won't compare one with the other.
- **It still isn't vibration in in/s.** Low pitches (under about 50 Hz, so 1x on most motors) stay weak. Use the Digiducer for the in/s number.

## What to test first

1. **Noise test:** on a quiet desk with the TV on loud, check once without the probe (phone an inch from the desk) and once with the probe pressed on the desk. The probe reading should be much quieter.
2. **Same spot, both ways:** on a running motor bearing, take 3 checks without the probe and 3 with it. Note the knock score and level each time. The probe should give closer numbers from check to check.
3. **Tap test:** with the probe on a bench, tap the bench lightly with a screwdriver 20 cm away. The knock score should jump.
4. **Known bad bearing:** if one is in the shop, compare it with a good one of the same size. That's the test that tells us if this is worth selling.
5. **Fit:** if it's loose, set `CLEAR = 0.3` and reprint. If it's too tight, set `0.5`.

## Ideas for v2

- A thin plastic diaphragm across the bell (like a real stethoscope) to seal better on rough or curved metal.
- A solid stinger rod that touches the bearing housing, for spots the bell can't sit flat on.
- A magnet in the bell to hold it on steel hands free.
