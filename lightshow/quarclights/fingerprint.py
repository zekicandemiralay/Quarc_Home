"""Which song is this, and where in it are we?

Landmark fingerprinting, the Shazam idea: the loudest points of a spectrogram
survive volume changes, resampling and noise. Pairs of nearby points become
hashes; a captured snippet matches a song when many of its hashes agree on the
same time shift. That shift is the position in the song.
"""
import numpy as np
from scipy.ndimage import maximum_filter

from .audio import SR

N_FFT = 1024
HOP = 256
FRAME = HOP / SR          # seconds per spectrogram frame (11.6 ms)
FAN = 5                   # pairs made from each peak
MAX_DT = 100              # frames between the two points of a pair
MAX_DF = 90               # bins between them
PEAKS_PER_SECOND = 30
_WINDOW = np.hanning(N_FFT).astype(np.float32)


def spectrogram(y):
    """Log magnitudes, frames x bins. Frame i covers samples from i*HOP."""
    if len(y) < N_FFT:
        return np.zeros((0, N_FFT // 2 + 1), np.float32)
    frames = np.lib.stride_tricks.sliding_window_view(y, N_FFT)[::HOP]
    out = np.empty((len(frames), N_FFT // 2 + 1), np.float32)
    for i in range(0, len(frames), 2048):  # in blocks, to keep memory small
        out[i:i + 2048] = np.abs(np.fft.rfft(frames[i:i + 2048] * _WINDOW, axis=1))
    return np.log1p(20 * out)


def peaks(y):
    """(frame, bin) of the spectrogram's local maxima, in time order."""
    spec = spectrogram(y)
    if not len(spec):
        return np.zeros((0, 2), np.int32)
    spec = spec[:, 4:420]  # ~90 Hz to 9 kHz
    local = (spec == maximum_filter(spec, size=(15, 25))) & (spec > 0.5)
    t, f = np.nonzero(local)
    keep = int(PEAKS_PER_SECOND * len(spec) * FRAME) + 1
    if len(t) > keep:  # the strongest ones, measured against each half second
        block = max(1, int(0.5 / FRAME))
        floor = np.array([spec[i:i + block].mean() for i in range(0, len(spec), block)])
        strength = spec[t, f] - floor[t // block]
        chosen = []
        per_block = int(PEAKS_PER_SECOND * block * FRAME) + 1
        for b in np.unique(t // block):
            idx = np.nonzero(t // block == b)[0]
            chosen.extend(idx[np.argsort(strength[idx])[::-1][:per_block]])
        chosen = np.sort(np.array(chosen))
        t, f = t[chosen], f[chosen]
    return np.stack([t, f], axis=1).astype(np.int32)


def hashes(pk):
    """(hash, frame of the first point) for pairs of nearby peaks."""
    if len(pk) < 2:
        return np.zeros(0, np.int64), np.zeros(0, np.int32)
    t, f = pk[:, 0].astype(np.int64), pk[:, 1].astype(np.int64)
    out_h, out_t = [], []
    made = np.zeros(len(t), np.int32)
    for step in range(1, 40):
        if step >= len(t):
            break
        dt = t[step:] - t[:-step]
        df = f[step:] - f[:-step]
        ok = (dt >= 1) & (dt <= MAX_DT) & (np.abs(df) <= MAX_DF) & (made[:-step] < FAN)
        idx = np.nonzero(ok)[0]
        made[idx] += 1
        out_h.append((f[idx] << 17) | ((df[idx] + MAX_DF) << 8) | dt[idx])
        out_t.append(t[idx])
    if not out_h:
        return np.zeros(0, np.int32), np.zeros(0, np.int32)
    return np.concatenate(out_h).astype(np.int32), np.concatenate(out_t).astype(np.int32)


def of(y):
    return hashes(peaks(y))


class Index:
    """All songs' hashes in one sorted array."""

    def __init__(self, songs):
        """songs: list of (hashes, frames), one per song."""
        # Hashes fit in 27 bits and song numbers in 16: small types halve the memory.
        h = np.concatenate([s[0] for s in songs]).astype(np.int32) if songs else np.zeros(0, np.int32)
        t = np.concatenate([s[1] for s in songs]) if songs else np.zeros(0, np.int32)
        ids = np.concatenate([np.full(len(s[0]), i, np.int16) for i, s in enumerate(songs)]) if songs else np.zeros(0, np.int16)
        order = np.argsort(h, kind="stable")
        self.h, self.t, self.id = h[order], t[order], ids[order]
        self.count = len(songs)

    def match(self, y, only=None, near=None, tolerance=2.0):
        """Best (song, position, score, rival) for a snippet of audio, or None.

        position: where in the song the snippet *starts*, in seconds.
        score: hashes agreeing on that shift. rival: the best score anywhere else.
        only/near: look at one song only, within `tolerance` s of `near`.
        """
        return self.match_hashes(*of(y), only=only, near=near, tolerance=tolerance)

    def match_hashes(self, qh, qt, only=None, near=None, tolerance=2.0, skip=None):
        """match(), for a snippet already turned into hashes."""
        if not len(qh):
            return None
        qh = qh.astype(self.h.dtype)  # else numpy widens the whole index on every search
        lo = np.searchsorted(self.h, qh, "left")
        hi = np.searchsorted(self.h, qh, "right")
        n = hi - lo
        n[n > 400] = 0  # hashes found everywhere say nothing
        if not n.sum():
            return None
        rows = np.repeat(lo - np.concatenate([[0], np.cumsum(n)[:-1]]), n) + np.arange(n.sum())
        ids = self.id[rows]
        shift = self.t[rows] - np.repeat(qt, n)
        if only is not None:
            keep = ids == only
            if near is not None:
                keep &= np.abs(shift * FRAME - near) <= tolerance
            ids, shift = ids[keep], shift[keep]
        if skip is not None:
            ids, shift = ids[ids != skip], shift[ids != skip]
        if not len(ids):
            return None
        # Votes per (song, shift), with neighbouring frames counted together.
        key = ids.astype(np.int64) * (1 << 24) + (shift + (1 << 22))
        keys, votes = np.unique(key, return_counts=True)
        total = votes.astype(np.float64)
        adjacent = np.nonzero(np.diff(keys) == 1)[0]
        total[adjacent] += votes[adjacent + 1]
        total[adjacent + 1] += votes[adjacent]
        best = int(np.argmax(total))
        song = int(keys[best] >> 24)
        frames = int((keys[best] & ((1 << 24) - 1)) - (1 << 22))
        # Sharpen the shift with the votes on both sides.
        around = [(d, votes[j]) for d in (-1, 0, 1)
                  for j in [np.searchsorted(keys, keys[best] + d)] if j < len(keys) and keys[j] == keys[best] + d]
        fine = frames + sum(d * v for d, v in around) / sum(v for _, v in around)
        far = np.abs(keys - keys[best]) > 8
        rival = float(total[far].max()) if far.any() else 0.0
        return song, fine * FRAME, float(total[best]), rival
