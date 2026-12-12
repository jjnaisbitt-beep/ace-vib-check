# Ace Vibration Check

A one-page vibration and sound check for motors, pumps and fans, by Ace Electric Motor & Pump Co.

Live page: https://jjnaisbitt-beep.github.io/ace-vib-check/

- Plug a Digiducer USB sensor into the phone, or just use the phone's microphone.
- Tap START, and the page gives a level from 1 GOOD to 5 CALL ACE, what it hears, a recommendation, its source, and how closely the reading matches known problem patterns.
- Everything runs on the phone. Nothing is uploaded unless the user taps Send to Ace.
- Phone mic mode turns off the phone's voice processing and keeps every sample, so knocks and changes from normal come through clean. A phone mic hears sound, not vibration, so it gives no in/s number.
- The [Ace mic probe](probe/) is a 3D-printable clip-on that carries sound from the spot its tip touches into the phone's mic and blocks room noise.

The recommendations and their sources are listed in [REFERENCES.md](REFERENCES.md).

# Ace Motor Running Cost

What an electric motor costs to run each year, from horsepower and hours a day.

Live page: https://jjnaisbitt-beep.github.io/ace-vib-check/motor-cost/

- Load (75%), efficiency (NEMA Premium minimum for the size and speed, 10 CFR 431.25) and rate (California industrial average, U.S. EIA) are filled in and can be changed.
- A link can carry the inputs, for QR codes and quotes: `motor-cost/?hp=50&h=24` (also `rpm`, `d` days a week, `load`, `eff`, `rate`, `old=1` to compare with an older motor).
