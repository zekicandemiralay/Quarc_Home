"""Following music that is not in the library.

Nothing can be known ahead, but beats repeat: find the tempo and where the last
beats fell, then say when the next ones will be. Flashes are sent for those
predicted beats, so they land on time despite the delays.

Two trackers with the same face:
  NeuralTracker  runs the small Beat This! model on the last few seconds
  CombTracker    autocorrelation and a comb filter on the onset strength
`tests/eval_live.py` compares them on real songs.
"""
import numpy as np

from .analyze import beat_tracker, onset_envelope
from .audio import SR

MIN_BPM, MAX_BPM = 60, 200


class Grid:
    """Beats at anchor + k * period."""

    def __init__(self, anchor, period, confidence, downbeat=None):
        self.anchor, self.period, self.confidence, self.downbeat = anchor, period, confidence, downbeat

    def beats(self, start, end):
        """(time, is_downbeat) for the beats in [start, end)."""
        k = int(np.ceil((start - self.anchor) / self.period - 1e-9))
        out = []
        while (t := self.anchor + k * self.period) < end:
            down = self.downbeat is not None and round((t - self.downbeat) / self.period) % 4 == 0
            out.append((t, down))
            k += 1
        return out


def fit_grid(beats, downbeats=()):
    """A steady grid through the latest detected beats, or None."""
    beats = np.asarray(beats, float)[-12:]
    if len(beats) < 4:
        return None
    gaps = np.diff(beats)
    period = float(np.median(gaps))
    if not 60 / MAX_BPM * 0.9 <= period <= 60 / MIN_BPM * 1.1:
        return None
    k = np.round((beats - beats[-1]) / period)
    if len(np.unique(k)) < 4:
        return None
    weight = np.linspace(0.3, 1.0, len(beats))  # the latest beats count most
    period_fit, anchor = np.polyfit(k, beats, 1, w=weight)
    miss = np.abs(beats - (anchor + k * period_fit))
    confidence = float((miss < 0.05).mean()) * float((np.abs(gaps - period) < 0.12 * period).mean())
    down = None
    if len(downbeats):
        down = anchor + round((float(downbeats[-1]) - anchor) / period_fit) * period_fit
    return Grid(float(anchor), float(period_fit), confidence, down)


class NeuralTracker:
    WINDOW = 12.0

    def __init__(self, model="small0"):
        self.model = model

    def estimate(self, audio, end):
        """audio: samples ending at stream time `end`. Returns a Grid or None."""
        audio = audio[-int(self.WINDOW * SR):]
        if len(audio) < 4 * SR:
            return None
        start = end - len(audio) / SR
        beats, downbeats = beat_tracker(self.model)(audio, SR)
        grid = fit_grid(np.asarray(beats) + start, np.asarray(downbeats) + start)
        # Beats found long ago mean the music has no pulse just now.
        if grid and len(beats) and end - (start + beats[-1]) > 2.5 * grid.period + 0.3:
            return None
        return grid


class CombTracker:
    WINDOW = 8.0

    def __init__(self):
        self.period = None

    def estimate(self, audio, end):
        audio = audio[-int(self.WINDOW * SR):]
        if len(audio) < 4 * SR:
            return None
        start = end - len(audio) / SR
        full, times = onset_envelope(audio)
        low, _ = onset_envelope(audio, 30, 130)
        env = full / (full.std() + 1e-9) + low / (low.std() + 1e-9)
        env = np.maximum(env - np.convolve(env, np.ones(87) / 87, "same"), 0)
        step = times[1] - times[0]

        ac = np.fft.irfft(np.abs(np.fft.rfft(env - env.mean(), 2 * len(env))) ** 2)[:len(env)]
        lags = np.arange(int(60 / MAX_BPM / step), int(60 / MIN_BPM / step) + 1)
        score = ac[lags] + 0.5 * ac[np.minimum(lags * 2, len(ac) - 1)]
        prior = np.exp(-0.5 * (np.log2(lags * step / 0.5) / 0.9) ** 2)  # around 120 BPM
        score = score * prior
        if self.period:  # stay with the tempo in hand unless another is clearly better
            score = score * (1 + 0.25 * np.exp(-0.5 * ((lags * step / self.period - 1) / 0.04) ** 2))
        best = int(np.argmax(score))
        if score[best] <= 0:
            return None
        lag = float(lags[best])
        if 0 < best < len(lags) - 1:
            a, b, c = score[best - 1:best + 2]
            if a - 2 * b + c < 0:
                lag += 0.5 * (a - c) / (a - 2 * b + c)
        period = lag * step

        # Phase: the comb that collects the most onset strength, newest first.
        offsets = np.arange(0, period, step)
        teeth = np.arange(int((times[-1] - times[0]) / period))
        at = times[-1] - offsets[:, None] - teeth[None, :] * period
        values = np.interp(at, times, env)
        decay = np.exp(-teeth * period / 4.0)
        total = (values * decay).sum(axis=1)
        phase = int(np.argmax(total))
        self.period = period
        confidence = float(np.clip((total[phase] / (np.median(total) + 1e-9) - 1) / 3, 0, 1))
        return Grid(start + float(times[-1] - offsets[phase]), float(period), confidence)
