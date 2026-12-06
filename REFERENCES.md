# References used by the check

The page cites these sources by name in each result. It does not copy their text, and no EASA documents are stored in this repository. EASA publications are for EASA members and stay in Ace's own files.

## Levels
- **ISO 10816-1**, vibration zones for small machines. The five levels split the zones at 0.03, 0.07, 0.11 and 0.18 in/s rms.

## EASA (Electrical Apparatus Service Association)
- **ANSI/EASA AR100-2025**, Recommended Practice for the Repair of Rotating Electrical Apparatus. Sec. 2 (mechanical repair: shafts, bearings, housings, fits) and Sec. 4 (testing, including vibration). https://easa.com/resources/resource-library/ansieasa-standard-ar100-2025-recommended-practice-for-the-repair-of-rotating-electrical-apparatus
- **Motor vibration: Is it electrical or is it mechanical?** High 1x running speed is often corrected by balancing; vibration at 2x line frequency (120 Hz) is traditionally attributed to air-gap problems or voltage or winding unbalance. https://easa.com/resources/resource-library/motor-vibration-is-it-electrical-or-is-it-mechanical-1
- **Vibration and Alignment** webinar series. A faulty machine base or foundation can lead to excessive vibration and premature failure; high vibration is a common problem when motors sit on top of vertical pumps. https://easa.com/ansi/vibration-and-alignment
- **EASA Technical Manual**, Sec. 10 (Mechanical).
- **Mechanical Repair Fundamentals of Electric Motors**, Sec. 12 (Vibration and Motor Geometry).
- **Mechanical Reference Handbook**, bearing fits and tolerances.
- **Removal and Installation of Couplings.**
- **Failures in Three-Phase Stator Windings**, voltage unbalance and single-phasing patterns.
- **Pump Reliability** seminar.
- **Quick Checks for Resonance** and **How to Conduct a Bump Test for Resonance.**

## Common vibration-analysis patterns
These are standard field rules, not quotes from EASA:
- Strong 2x running speed: misalignment, soft foot or looseness.
- Many running-speed harmonics: mechanical looseness.
- Sharp, repeating impacts (high kurtosis): bearing damage or loose parts.
- A tone at a whole multiple of running speed: vane pass, blade pass or gear mesh.

## Recording quality
- Steadiness: the recording is split into 1-second blocks. A block counts as steady when its level is within 4 dB of the typical block, its sound shape (octave bands) correlates 0.85 or better with the typical block, and its loudness doesn't jump around inside the block.
- Impacts: kurtosis of the high-pass signal (above 2 kHz for the mic, 1 kHz for the sensor), how many quarter-second pieces show it, and whether the impacts repeat (envelope autocorrelation). This is the standard envelope-analysis idea used for rolling-element bearings.

## About the pattern-match percentage
It shows how closely a reading fits the pattern for each problem. It is a rule-based score, not a proven probability, and Ace confirms every call. Scores can be tuned once Ace has confirmed repair findings matched to readings.
