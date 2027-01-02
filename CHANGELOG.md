# Ace Reliability: change log

Every build since the repository started (Dec 1, 2026). Dates are UTC from the commit history. The live site is this repository's `main` branch on GitHub Pages; each line gives the commit that went live. All sample data in the app is made up.

## Builds

| Build | Live | Commit | What changed |
|---|---|---|---|
| First upload | Dec 1–2, 2026 | 10290f1 to 28bdeb5 | Vibration check page: phone mic and sensor, machine types, trend chart per spot, customer sites with share links, site overview. |
| Motor cost | Dec 12, 2026 | ae34b08 to 17541af | Motor running cost calculator; sharper phone mic capture. |
| One site | Dec 23, 2026 | f2b700e, 3ed0e36 | Every Ace tool on one site; vibration charts with a sharp low end. |
| Build 1 to 2 | Dec 26, 2026 | 68bd3a8 to 3b8690f | New look, one job per tab, PM route walk one step at a time, live view on START, sample plant, reports with a cover, tablet layout, grading and data fixes. |
| Build 3 | Dec 27–28, 2026 | b6e3972 to c9a229f | Honest answers (cut-off, quiet and not-the-sensor readings never graded GOOD), lost-reading fixes, accuracy fixes, app version line in Settings. |
| Build 3.1 to 3.1.2 | Dec 28–31, 2026 | b1ff6ad to bdb6390 | Site file send and open, tools marked paid and priced per machine, every channel kept in recordings, site map buttons over the aerial photo. |
| Build 3.3 | Jan 1, 2027 | 1ec8fcd | Early bearing check, running speed from the recording, route first, report fixes. |
| Build 3.4 | Jan 1, 2027 | 4ee9b9b | Phone 3D site map, tech's own take, amps and thermal picture, bearing numbers, Ace and customer report copies, 2x rule only past GOOD. |
| Build 3.4.1 | Jan 2, 2027 | 94d996c | Sensor readings saved at exactly 0.000 in/s show as NO READING, never GOOD. |
| Build 3.5 | Jan 2, 2027 | 4dc92f5 | New steel look, site status page, Site map opens in 3D with little motor, pump, fan and blower models, sensor tap check for a one-channel input, sample plant pump story. |
| Build 3.6 | Jan 2, 2027 | 14904ba | Maintenance system in the app (jobs, PMs, plant board, parts, machine tags), its ready-made PM library marked Not yet checked by Ace; Home's All tools list opens every tool; customer request form (Ask Ace) that builds an email the person sends. No prices in the app: Ace will quote them. |
| Build 3.7 | Jan 2, 2027 | fda0f0e | The vibration recordings can be saved in a file of their own beside the backup, and restored; Home reminds after 14 days of work with no backup. Every button on the route, the vibration check and the 3D map is at least 48 px; route steps keep a readable width on a tablet on its side. Every push runs the whole test suite, opens data from every build since Dec 24 and goes back, and checks the pages in Chrome. |
| Build 3.7.1 | Jan 2, 2027 | this commit | From a walk through the demo path: a machine with a spot left out no longer counts as done on the route, the sample-reading message is one short line, and two dates read like the rest. Nothing saved, graded or scaled differently. |

## Bugs fixed (main ones)

- Cut-off, near-silent and phone-mic readings could be graded GOOD (Build 3).
- Readings lost on a double tap or a slow second tap on the route (Build 3).
- Reopened recordings lost their sensor scale (Build 3).
- Old report drew only about 10 charts on an iPhone (canvas memory, Build 3.3).
- Very low vibration with a high 2x ratio showed WATCH IT (Build 3.4).
- Dead sensor input saved as 0.000 in/s showed GOOD (Build 3.4.1).
- A one-channel input that isn't the sensor (room noise, hum) could be graded CALL ACE (Build 3.5: tap check).
- Site map opened flat, with 3D hidden behind a small button; machines drawn as boxes (Build 3.5).

## Open

- Readings from one tablet on Dec 23, 2026 were about 10 times higher than a reference meter; cause not found. Needs a side-by-side test on the real tablet.
- Tap check thresholds come from made-up signals; not yet tried with the real sensor.
- The sensor's scale on each phone or tablet is not yet confirmed against a reference meter.
- Nothing in Build 3.4, 3.5 or 3.6 has been tried on a real phone or tablet before going live.
- The ready-made PM library has not been reviewed by a qualified person at Ace; it says so on screen.
- Crews on different phones don't share maintenance records yet (each device keeps its own; a backup file moves them).
