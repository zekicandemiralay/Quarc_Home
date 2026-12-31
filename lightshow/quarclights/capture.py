"""Hearing what the PC plays, through Windows' loopback of the speakers.

It does not matter which program plays it. Nothing is written to disk.
"""
import time
from collections import deque

import numpy as np

from .audio import SR


class Loopback:
    """read() returns [(time of the first sample, samples at 22 kHz)] since the
    last call. Times are time.perf_counter()."""

    def __init__(self, clock=time.perf_counter):
        self.clock = clock
        self.device = None
        self._pa = self._stream = None
        self._queue = deque()
        self._last_chunk = 0.0
        self._quiet_since = None
        self._look_after = 2  # seconds of silence before looking for a new output
        self.listener = None  # listener(time, samples, rate): each piece as it comes, not yet resampled
        self._open()

    def _open(self):
        import pyaudiowpatch as pyaudio
        import soxr

        self.close()
        self._pa = pyaudio.PyAudio()
        info = self._pa.get_default_wasapi_loopback()
        rate, channels = int(info["defaultSampleRate"]), info["maxInputChannels"]
        resampler = soxr.ResampleStream(rate, SR, 1, dtype="float32")
        heard = 0      # input samples so far
        made = 0       # output samples so far
        starts = deque(maxlen=150)  # estimates of when sample 0 was heard

        def chunk(data, frames, time_info, status):
            nonlocal heard, made
            now = self.clock()
            x = np.frombuffer(data, np.float32).reshape(-1, channels).mean(axis=1)
            heard += frames
            if self.listener:  # resampling would hold it back some 35 ms
                self.listener(now - frames / rate, x, rate)
            start = now - heard / rate
            if starts and abs(start - min(starts)) > 0.1:  # the stream stalled
                starts.clear()
            starts.append(start)
            y = resampler.resample_chunk(x)
            if len(y):
                # The earliest arrival is the one least delayed on the way.
                self._queue.append((min(starts) + made / SR, y.copy()))
                made += len(y)
            self._last_chunk = now
            return None, pyaudio.paContinue

        self._stream = self._pa.open(
            format=pyaudio.paFloat32, channels=channels, rate=rate, input=True,
            input_device_index=info["index"], frames_per_buffer=rate // 100, stream_callback=chunk)
        self.device = info["name"]
        self._last_chunk = self.clock()

    def read(self):
        out = []
        while self._queue:
            out.append(self._queue.popleft())
        now = self.clock()
        if any(np.abs(y).max() > 1e-5 for _, y in out):
            self._quiet_since, self._look_after = None, 2
        elif self._quiet_since is None:
            self._quiet_since = now
        # A long silence may mean sound now goes elsewhere (headphones plugged in).
        # Soon after silence begins (the output was just switched?), then now
        # and then. Looking means reopening, which takes 0.1 s.
        stalled = now - self._last_chunk > 5
        if stalled or (self._quiet_since and now - self._quiet_since > self._look_after):
            self._look_after = 10
            self._quiet_since = None
            try:
                self._open()
            except (OSError, LookupError) as error:
                print("no sound device:", error)
                self._last_chunk = now
        return out

    def close(self):
        if self._stream:
            self._stream.stop_stream()
            self._stream.close()
        if self._pa:
            self._pa.terminate()
        self._stream = self._pa = None


def now_playing_title():
    """The title Windows shows for what is playing, or None."""
    try:
        import asyncio

        from winrt.windows.media.control import GlobalSystemMediaTransportControlsSessionManager as Manager

        async def read():
            session = (await Manager.request_async()).get_current_session()
            if not session:
                return None
            info = await session.try_get_media_properties_async()
            return " - ".join(x for x in (info.artist, info.title) if x) or None

        return asyncio.run(read())
    except Exception:  # only ever a nicety
        return None
