"""A song's beat map: when the beats and bars fall, how hard the kick hits and
how much is going on in each bar.

Beats and downbeats come from the Beat This! model (CPJKU, ISMIR 2024). Their
timing is then nudged onto the audible onsets, and the kick drum is measured
from the low end of the spectrum.
"""
import numpy as np

from .audio import SR

VERSION = 3
_N_FFT = 1024
_HOP = 128
_STEP = _HOP / SR  # 5.8 ms
# A frame's flux peaks when the attack sits about this far into its window;
# measured on clicks at known times (tests/test_analyze.py).
_ATTACK_AT = 0.74 * _N_FFT / SR
KICK = 0.55  # a kick drum stands this high; bass notes reach about half

_trackers = {}


def beat_tracker(model="final0"):
    """(samples, sr) -> (beat times, downbeat times). Loaded on first use."""
    if model not in _trackers:
        from beat_this.inference import Audio2Beats
        _trackers[model] = Audio2Beats(checkpoint_path=model, device="cpu", dbn=False)
    return _trackers[model]


def onset_envelope(y, fmin=0, fmax=SR / 2):
    """How suddenly the band gets louder, every 5.8 ms: (strength, times)."""
    if len(y) < _N_FFT:
        return np.zeros(0, np.float32), np.zeros(0)
    frames = np.lib.stride_tricks.sliding_window_view(y, _N_FFT)[::_HOP]
    lo, hi = int(fmin * _N_FFT / SR), max(int(fmax * _N_FFT / SR) + 1, int(fmin * _N_FFT / SR) + 2)
    window = np.hanning(_N_FFT).astype(np.float32)
    env = np.zeros(len(frames), np.float32)
    last = None
    for i in range(0, len(frames), 4096):
        mag = np.log1p(50 * np.abs(np.fft.rfft(frames[i:i + 4096] * window, axis=1)[:, lo:hi]) / 256).astype(np.float32)
        joined = mag if last is None else np.concatenate([last, mag])
        rise = np.maximum(np.diff(joined, axis=0), 0).mean(axis=1)
        env[i + len(mag) - len(rise):i + len(mag)] = rise
        last = mag[-1:]
    return env, np.arange(len(frames)) * _STEP + _ATTACK_AT


def peaks(env, times, apart=0.1, over=0.25):
    """Onsets: local maxima standing out from their surroundings, as
    (time, strength 0..1)."""
    if len(env) < 3 or env.max() <= 0:
        return []
    from scipy.ndimage import maximum_filter1d, uniform_filter1d
    top = np.percentile(env, 99.5) or env.max()
    local = env == maximum_filter1d(env, int(apart / _STEP) | 1)
    stands_out = env - uniform_filter1d(env, int(0.5 / _STEP))
    idx = np.nonzero(local & (stands_out > over * top))[0]
    return [(float(times[i]), float(min(1.0, env[i] / top))) for i in idx]


def nudge(beats, env, times, reach=0.07):
    """Shift all beats by the typical distance to the onset next to them."""
    if not len(beats) or not len(env):
        return beats
    offsets, weights = [], []
    for b in beats:
        a, z = np.searchsorted(times, [b - reach, b + reach])
        if z - a < 2:
            continue
        i = a + int(np.argmax(env[a:z]))
        offsets.append(times[i] - b)
        weights.append(env[i])
    if not offsets:
        return beats
    offsets, weights = np.array(offsets), np.array(weights)
    strong = offsets[weights >= np.median(weights)]  # quiet beats have no onset to trust
    return beats + float(np.median(strong))


def _strength_at(env, times, at, reach=0.06):
    out = np.zeros(len(at))
    for k, t in enumerate(at):
        a, z = np.searchsorted(times, [t - reach, t + reach])
        if z > a:
            out[k] = env[a:z].max()
    return out


def analyze(y, tracker=None):
    """The beat map, ready to be saved as JSON."""
    tracker = tracker or beat_tracker()
    beats, downbeats = tracker(y, SR)
    beats = np.asarray(beats, float)
    downbeats = np.asarray(downbeats, float)
    full, times = onset_envelope(y)
    low, _ = onset_envelope(y, 30, 130)
    shifted = nudge(beats, full, times)
    shift = float(np.median(shifted - beats)) if len(beats) else 0.0
    beats, downbeats = shifted, downbeats + shift

    strength = _strength_at(low, times, beats)
    top = np.percentile(strength, 90) if len(strength) else 0
    kick = np.clip(strength / top, 0, 1) if top > 0 else np.zeros(len(beats))
    # A tail of bass is not a kick: it must rise clearly above the track's usual rise.
    floor = np.percentile(low, 75) * 2 if len(low) else 0
    kick[strength <= floor] = 0

    return {
        "version": VERSION,
        "duration": round(len(y) / SR, 3),
        "bpm": round(float(60 / np.median(np.diff(beats))), 2) if len(beats) > 3 else 0,
        "beats": [round(float(t), 3) for t in beats],
        "downbeats": [round(float(t), 3) for t in downbeats],
        "kick": [round(float(k), 2) for k in kick],
        "kicks": [[round(t, 3), round(s, 2)] for t, s in peaks(low, times, apart=0.12) if s >= KICK],
        "bars": _bars(y, beats, downbeats, kick),
    }


def _bars(y, beats, downbeats, kick):
    """[start, energy 0..1, share of beats with a kick] for every bar."""
    edges = list(downbeats)
    if not edges:  # no bars found: take four seconds at a time
        edges = list(np.arange(0, len(y) / SR, 4.0))
    if edges[0] > 0.5:
        edges = [0.0] + edges
    ends = edges[1:] + [len(y) / SR]
    rms = np.array([np.sqrt(np.mean(np.square(y[int(a * SR):int(z * SR)]))) if int(z * SR) > int(a * SR) else 0.0
                    for a, z in zip(edges, ends)])
    loud = np.percentile(rms, 90) if len(rms) else 0
    out = []
    for a, z, r in zip(edges, ends, rms):
        inside = (beats >= a - 0.05) & (beats < z - 0.05)
        share = float((kick[inside] >= KICK).mean()) if inside.any() else 0.0
        energy = float(np.clip((20 * np.log10(r / loud + 1e-9) + 18) / 18, 0, 1)) if loud > 0 else 0.0
        out.append([round(float(a), 3), round(energy, 2), round(share, 2)])
    return out
