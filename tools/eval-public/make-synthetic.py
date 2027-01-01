# Made-up recordings for the harness's own self-test (README.md, "Self-test"). NOT data about any real machine.
# Writes MAT v5 files shaped like the Ottawa time-varying set as sets.json describes it (Channel_1 accelerometer in volts at
# 100 mV/g, Channel_2 a 1024-pulse encoder, 200 kHz, 10 s), so the whole path (MAT reading, scaling, encoder speed, resampling,
# windows, the app's checks, the tables) can be tried before the real data is in.
#   python3 -I tools/eval-public/make-synthetic.py <outdir>
# Each fault is a train of impacts at the bearing's rate (ER16K geometry, with 1% random spacing for slip) ringing a 5 kHz
# resonance, as in Randall and Antoni (2011); the inner race one is also amplitude-modulated once per turn.
import os, sys
import numpy as np
from scipy.io import savemat

out = sys.argv[1]
os.makedirs(out, exist_ok=True)
fs, T = 200000, 10.0
n = int(fs * T)
t = np.arange(n) / fs
rng = np.random.default_rng(7)
z, d, D = 9, 7.94, 38.52
r = d / D
BPFO, BPFI, BSF = z / 2 * (1 - r), z / 2 * (1 + r), D / (2 * d) * (1 - r * r)

def shaft(profile):
    # speed in Hz over time, and the shaft angle in turns
    f = {'A': 24 + 0.2 * t / T, 'B': 26 - 0.2 * t / T}[profile]
    return f, np.cumsum(f) / fs

def impacts(rate_per_turn, turns, amp, fr, am=0.0):
    x = np.zeros(n)
    k = np.arange(0, turns[-1] * rate_per_turn)
    k = k + rng.normal(0, 0.01, k.size)                      # slip: spacing wanders about 1%
    pos = np.searchsorted(turns * rate_per_turn, k)
    pos = pos[(pos > 0) & (pos < n - 2000)]
    ring = np.exp(-t[:2000] / 0.0008) * np.sin(2 * np.pi * 5000 * t[:2000])
    for p in pos:
        a = amp * (1 + am * np.cos(2 * np.pi * turns[p]))
        x[p:p + 2000] += a * ring
    return x

for cls in 'HIOB':
    for prof in 'AB':
        f, turns = shaft(prof)
        g = 0.3 * np.sin(2 * np.pi * turns) + 0.05 * rng.standard_normal(n)
        if cls == 'O': g += impacts(BPFO, turns, 1.5, f)
        if cls == 'I': g += impacts(BPFI, turns, 1.5, f, am=0.8)
        if cls == 'B': g += impacts(2 * BSF, turns, 1.0, f)
        enc = (np.floor(turns * 1024 * 2) % 2).astype(float) * 5.0
        savemat(os.path.join(out, '%s-%s-1.mat' % (cls, prof)), {'Channel_1': (g * 0.1).reshape(-1, 1), 'Channel_2': enc.reshape(-1, 1)})
print('wrote', out)
