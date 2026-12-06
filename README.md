# Ace Vibration Check

A one-page vibration and sound check for motors, pumps and fans, by Ace Electric Motor & Pump Co.

Live page: https://jjnaisbitt-beep.github.io/ace-vib-check/

- Plug a Digiducer USB sensor into the phone, or just use the phone's microphone.
- Tap START, and the page gives a level from 1 GOOD to 5 CALL ACE, what it hears, a recommendation, its source, and how closely the reading matches known problem patterns.
- Everything runs on the phone. Nothing is uploaded unless the user taps Send to Ace.

## How it avoids false alarms
- **Quality check first.** Every recording is checked before it is diagnosed. Clipped, too quiet, too short or unsteady recordings (talking, bumps, the phone moving, a fart in the mic) get **NO READING** with the reason, and nothing is saved.
- **Only the steady part is used.** Short noises during a good recording (a door, a cough) are left out, and the result says how much was dropped.
- **It has to hear a machine.** The mic check needs a steady machine tone (motor hum, running speed or its multiples), or a sound that matches this spot's saved normal.
- **Bearing calls need repeating impacts.** Random clicks don't count. The impacts must keep repeating at a steady rate, and the page says whether that rate is a whole multiple of running speed (more like looseness or rubbing) or not (consistent with bearing damage).
- **Two checks to confirm.** A WATCH IT or worse reading stays "not confirmed" until a second check within 30 minutes finds the same kind of problem.
- **Confidence.** Each result says High, Medium or Low confidence and why.

## Site View export
The overview screen has **Export for Site View**. It saves a `ace-vib-export/1` JSON file with each machine's level, last reading, what it heard and the confidence, for Ace's 3D site dashboard. It contains no audio.

The recommendations and their sources are listed in [REFERENCES.md](REFERENCES.md).
