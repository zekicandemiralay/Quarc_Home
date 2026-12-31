"""Decoding music files and naming them."""
import json
import math
import subprocess
import threading

import numpy as np

SR = 22050  # everything is analysed as mono at this rate
AUDIO_SUFFIXES = {".mp3", ".m4a", ".flac", ".ogg", ".opus", ".wav", ".aac", ".webm"}


class Loudness:
    """How loud it is now against what has been loud lately, 0..1. Against what
    was loud lately, because what is captured follows the volume slider: the
    same film must give the same light turned up or down."""
    RANGE = 24.0      # dB under the recent loudest that counts as quiet
    FORGET = 1.0      # dB a second the recent loudest is forgotten at
    ATTACK = 0.02     # seconds: a shot shows at once
    RELEASE = 0.2     # ...and its light dies away over about a second, not flickers
    GONE_AFTER = 1.5  # seconds of silence after which nothing is playing

    def __init__(self, silent):
        self.silent = silent  # RMS under which there is no sound
        self._lock = threading.Lock()
        self._power = 0.0
        self._top = None      # the recent loudest, dB
        self._level = self._peak = 0.0
        self._heard = -1e9

    def feed(self, t, samples, rate=SR):
        """Audio that was playing from time t."""
        if not len(samples):
            return
        seconds = len(samples) / rate
        power = float(np.mean(np.square(samples, dtype=np.float64)))
        with self._lock:
            self._take_in(t, seconds, power)

    def _take_in(self, t, seconds, power):
        if power > self.silent ** 2:
            self._heard = t + seconds
        towards = self.ATTACK if power > self._power else self.RELEASE
        self._power += (1 - math.exp(-seconds / towards)) * (power - self._power)
        db = 10 * math.log10(self._power + 1e-20)
        if self._power > self.silent ** 2:
            self._top = db if self._top is None else max(db, self._top - seconds * self.FORGET)
        self._level = 0.0 if self._top is None else max(0.0, min(1.0, 1 + (db - self._top) / self.RANGE))
        self._peak = max(self._peak, self._level)

    def take(self, now):
        """The loudest since it was last asked, or None: nothing is playing."""
        with self._lock:
            if now - self._heard > self.GONE_AFTER:
                return None
            peak, self._peak = self._peak, self._level
            return peak


def decode(path, sr=SR):
    """The whole file as mono float32 samples."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-nostdin", "-i", str(path), "-vn", "-ac", "1", "-ar", str(sr), "-f", "f32le", "-"],
        capture_output=True, check=True,
    ).stdout
    return np.frombuffer(raw, dtype=np.float32)


def title(path):
    """'Artist - Title' from the file's tags, else its name."""
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format_tags=title,artist", "-of", "json", str(path)],
            capture_output=True, check=True,
        ).stdout
        tags = {k.lower(): v for k, v in json.loads(out).get("format", {}).get("tags", {}).items()}
        name = " - ".join(x for x in (tags.get("artist"), tags.get("title")) if x)
        if name:
            return name
    except (subprocess.CalledProcessError, ValueError, OSError):
        pass
    return path.stem
