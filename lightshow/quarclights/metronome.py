"""A ticking "song" with exactly known beats, for setting the nudge by eye.

The engine hears, recognises and lights it like any other song, so what you
adjust is the real thing. Every tick has its own pitch, which lets the place in
the track be told apart.
"""
import numpy as np

from . import analyze
from .audio import SR

KEY, NAME = "builtin-metronome", "Calibration metronome"
PERIOD = 0.75  # 80 BPM
SECONDS = 120


def make():
    """(samples at 22 kHz, beat map)."""
    rng = np.random.default_rng(80)
    y = np.zeros(int(SR * SECONDS), np.float32)
    y += 0.006 * rng.standard_normal(len(y)).astype(np.float32)  # a faint hiss: never silent, so never "paused"
    beats = np.arange(1.0, SECONDS - 1, PERIOD)
    for i, t in enumerate(beats):
        n = int(0.09 * SR)
        x = np.arange(n) / SR
        tone = sum(np.sin(2 * np.pi * f * x) for f in rng.uniform(500, 4000, 3)) / 3
        tone *= np.exp(-x * 45) * (1.0 if i % 4 == 0 else 0.6)
        start = int(t * SR)
        y[start:start + n] += tone.astype(np.float32)
    bar = 4 * PERIOD
    downs = beats[::4]
    beatmap = {
        "version": analyze.VERSION, "duration": float(SECONDS), "bpm": 60 / PERIOD,
        "beats": [float(t) for t in beats], "downbeats": [float(t) for t in downs],
        "kick": [1.0] * len(beats), "kicks": [[float(t), 1.0] for t in beats],
        "bars": [[0.0, 1.0, 1.0]] + [[float(t), 1.0, 1.0] for t in downs if t >= bar / 2],
    }
    return y, beatmap
