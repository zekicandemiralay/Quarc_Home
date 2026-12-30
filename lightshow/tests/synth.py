"""Test tracks made from scratch, so that the true beat times are known.

A track has a drumless intro, verses, a break without drums and a final part,
with kick, snare, hi-hat, bass and chords. Different styles put the kick in
different places.
"""
import numpy as np

SR = 22050


def _env(n, decay):
    return np.exp(-np.arange(n) / (decay * SR))


def kick():
    n = int(0.25 * SR)
    freq = 45 + 90 * _env(n, 0.03)
    return np.sin(2 * np.pi * np.cumsum(freq) / SR) * _env(n, 0.09)


def snare(rng):
    n = int(0.2 * SR)
    tone = np.sin(2 * np.pi * 190 * np.arange(n) / SR) * _env(n, 0.04)
    return 0.6 * rng.standard_normal(n) * _env(n, 0.05) + 0.5 * tone


def hat(rng):
    n = int(0.05 * SR)
    noise = rng.standard_normal(n + 1)
    return np.diff(noise) * _env(n, 0.012)


def note(freq, seconds):
    n = int(seconds * SR)
    t = np.arange(n) / SR
    wave = sum(np.sin(2 * np.pi * freq * k * t) / k for k in (1, 2, 3))
    ramp = np.minimum(1, np.minimum(t / 0.01, (seconds - t) / 0.02))
    return wave * ramp


# Beat positions (in beats within a bar) of the drums in each style.
STYLES = {
    "four_on_floor": {"kick": [0, 1, 2, 3], "snare": [1, 3], "hat": [0.5, 1.5, 2.5, 3.5]},
    "rock": {"kick": [0, 2, 2.5], "snare": [1, 3], "hat": [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]},
    "half_time": {"kick": [0, 1.75], "snare": [2], "hat": [0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5]},
}


def track(bpm=120, style="four_on_floor", bars=32, seed=0, noise=0.005):
    """Returns (samples, beat_times, downbeat_times, kick_times)."""
    rng = np.random.default_rng(seed)
    beat = 60 / bpm
    lead = 0.37  # so beats do not start at exactly zero
    total = int((lead + bars * 4 * beat + 1) * SR)
    out = np.zeros(total)

    def add(sound, at, gain):
        i = int(round(at * SR))
        out[i:i + len(sound)] += gain * sound[: max(0, total - i)]

    roots = [55.0, 43.65, 65.41, 49.0]  # A, F, C, G
    drums = STYLES[style]
    beats, downbeats, kicks = [], [], []
    for bar in range(bars):
        start = lead + bar * 4 * beat
        downbeats.append(start)
        beats.extend(start + i * beat for i in range(4))
        quiet = bar < 4 or (bars // 2) <= bar < (bars // 2 + 4)  # intro and break
        root = roots[bar % 4]
        for ratio in (4, 5, 6):  # a soft chord all through
            add(note(root * ratio, 4 * beat), start, 0.04)
        for i in range(4):
            add(note(root, beat * 0.8), start + i * beat, 0.06 if quiet else 0.15)
        if quiet:
            continue
        for pos in drums["kick"]:
            add(kick(), start + pos * beat, 0.9)
            kicks.append(start + pos * beat)
        for pos in drums["snare"]:
            add(snare(rng), start + pos * beat, 0.35)
        for pos in drums["hat"]:
            add(hat(rng), start + pos * beat, 0.12)
    out += noise * rng.standard_normal(total)
    out *= 0.8 / np.max(np.abs(out))
    return out.astype(np.float32), np.array(beats), np.array(downbeats), np.array(kicks)


def f_measure(found, truth, window=0.07):
    """Share of beats matched one to one within the window (the usual 70 ms),
    and the median signed error of the matches in ms."""
    if len(found) == 0 or len(truth) == 0:
        return 0.0, float("nan")
    used = np.zeros(len(truth), bool)
    errors = []
    for t in found:
        d = np.abs(truth - t)
        d[used] = np.inf
        i = int(np.argmin(d))
        if d[i] <= window:
            used[i] = True
            errors.append((t - truth[i]) * 1000)
    hit = len(errors)
    precision, recall = hit / len(found), hit / len(truth)
    f = 0.0 if hit == 0 else 2 * precision * recall / (precision + recall)
    return f, float(np.median(errors)) if errors else float("nan")
