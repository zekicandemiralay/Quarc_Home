"""Measuring the delays with the webcam and the microphone.

A webcam is slow in two ways, and both matter here:
  * it takes a picture only every ~32 ms. Each change is timed by interpolating
    between the frames around it, and many changes at random moments are
    averaged, which evens out where in the frame each one happened.
  * a picture reaches the program some tens of milliseconds after the light
    did. That delay is measured by flashing the laptop's own screen, so that
    it can be taken off again. (The screen's own delay has to be assumed.)
The microphone's delay also has to be assumed. Both assumptions are small and
stated below; the result is good to about 20 ms, which the nudge on the web
page can finish off by eye.

Only brightness values and timings are kept. No pictures or sound are saved.
"""
import random
import threading
import time

import numpy as np

from .audio import SR
from .bulb import LanBulb, Light

SCREEN_DELAY = 0.030  # from drawing to the laptop panel showing it (assumed)
MIC_DELAY = 0.010     # from sound at the microphone to the program (assumed)
CAMERA_USUAL = 40     # ms, if the camera's delay cannot be measured
GRID = np.arange(-0.25, 0.60, 0.002)


class Camera:
    def __init__(self, index=0, exposure=-5):
        import cv2
        self.cap = cv2.VideoCapture(index, cv2.CAP_DSHOW)
        if not self.cap.isOpened():
            raise RuntimeError("no camera")
        self.cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 0.25)  # manual: brightness must not adapt
        self.cap.set(cv2.CAP_PROP_EXPOSURE, exposure)
        self.times, self.levels = [], []
        self._stop = False
        self._thread = threading.Thread(target=self._run, daemon=True)
        self._thread.start()
        time.sleep(1.5)

    def _run(self):
        while not self._stop:
            ok, frame = self.cap.read()
            if ok:
                now = time.perf_counter()
                grey = frame[::8, ::8].mean(axis=2)
                h, w = grey.shape[0] // 6 * 6, grey.shape[1] // 8 * 8
                # 6 x 8 block brightnesses: enough to find where the light falls
                self.levels.append(grey[:h, :w].reshape(6, h // 6, 8, w // 8).mean(axis=(1, 3)).ravel())
                self.times.append(now)

    def series(self):
        n = min(len(self.times), len(self.levels))
        return np.array(self.times[:n]), np.array(self.levels[:n])

    def fps(self):
        t, _ = self.series()
        return 1 / np.median(np.diff(t[-90:]))

    def close(self):
        self._stop = True
        self._thread.join(timeout=2)
        self.cap.release()


def watch(times, blocks, events):
    """One brightness series from the block brightnesses, weighted towards the
    parts of the picture that react to the events."""
    steps = []
    for at, sign in events:
        before = (times >= at - 0.3) & (times < at)
        after = (times >= at + 0.35) & (times < at + 0.6)
        if before.any() and after.any():
            steps.append((blocks[after].mean(axis=0) - blocks[before].mean(axis=0)) * sign)
    if len(steps) < 4:
        return blocks.mean(axis=1)
    steps = np.array(steps)
    signal = np.median(steps, axis=0)
    spread = np.median(np.abs(steps - signal), axis=0) + 0.02
    weight = np.maximum(signal, 0) / spread ** 2
    if not weight.sum():
        return blocks.mean(axis=1)
    return blocks @ (weight / weight.sum())


def step_delay(times, blocks, events):
    """events: [(time of the command, +1 brighter | -1 darker)]. The delay until
    the brightness is half way there, from all of them together:
    (seconds, size of the change in camera levels, how far above the noise)."""
    levels = watch(times, blocks, events)
    traces = []
    for at, sign in events:
        if times[0] > at + GRID[0] or times[-1] < at + GRID[-1]:
            continue
        trace = np.interp(at + GRID, times, levels)
        trace = (trace - trace[GRID < 0].mean()) * sign
        traces.append(trace)
    if len(traces) < 8:
        return None, 0.0, 0.0
    traces = np.array(traces)
    cut = len(traces) // 8  # leave out the extremes: somebody moving
    mean = np.mean(np.sort(traces, axis=0)[cut:-cut], axis=0)
    size = float(mean[GRID > 0.4].mean() - mean[GRID < 0].mean())
    each = traces[:, GRID > 0.4].mean(axis=1)
    noise = float(np.median(np.abs(each - np.median(each))) * 1.48 / np.sqrt(len(each))) + 1e-9
    if size <= 0:
        return None, size, 0.0
    above = np.nonzero((mean >= size / 2) & (GRID >= 0))[0]
    return (float(GRID[above[0]]) if len(above) else None), size, size / noise


def screen_events(count=30, say=print):
    """Flash the whole screen slowly (under one flash a second)."""
    import tkinter

    root = tkinter.Tk()
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    root.configure(bg="black", cursor="none")
    cancelled = []
    root.bind("<Escape>", lambda e: cancelled.append(True))
    label = tkinter.Label(root, text="Measuring the camera's delay: the screen will flash slowly for 20 s.\n"
                          "Esc cancels.", fg="#888", bg="black", font=("Segoe UI", 20))
    label.pack(expand=True)
    root.focus_force()
    for _ in range(60):  # time to read it, and to cancel
        root.update()
        time.sleep(0.1)
    label.destroy()
    root.update()
    time.sleep(1.0)
    events = []
    for i in range(count):
        root.update()
        if cancelled:
            events = []
            break
        bright = i % 2 == 0
        root.configure(bg="white" if bright else "black")
        at = time.perf_counter()
        root.update()
        events.append((at, 1 if bright else -1))
        time.sleep(0.65 + random.random() * 0.25)
    root.destroy()
    return events


def in_the_dark(bulb, work):
    """Run `work` with the bulb switched off, so that only the screen lights
    the picture; afterwards the bulb is as it was."""
    was_on = bool((bulb.read() or {}).get("20"))
    if was_on:
        bulb.switch(False)
        time.sleep(1.0)
    try:
        result = work()
        time.sleep(0.8)
        return result
    finally:
        if was_on:
            bulb.switch(True)
            time.sleep(1.0)


def bulb_events(bulb, count=30):
    bulb.show(Light(white=0.6, v=0.0))
    time.sleep(1.0)
    events = []
    for i in range(count):
        bright = i % 2 == 0
        events.append((time.perf_counter(), 1 if bright else -1))
        bulb.show(Light(white=0.6, v=1.0 if bright else 0.0))
        time.sleep(0.65 + random.random() * 0.25)
    return events


class Microphone:
    """The default microphone, stamped with times like the loopback."""

    def __init__(self):
        import pyaudiowpatch as pyaudio
        self.pa = pyaudio.PyAudio()
        wasapi = self.pa.get_host_api_info_by_type(pyaudio.paWASAPI)
        info = self.pa.get_device_info_by_index(wasapi["defaultInputDevice"])
        self.rate, channels = int(info["defaultSampleRate"]), info["maxInputChannels"]
        self.name = info["name"]
        self.chunks, self._starts, self._heard = [], [], 0

        def chunk(data, frames, time_info, status):
            now = time.perf_counter()
            self._heard += frames
            self._starts.append(now - self._heard / self.rate)
            self.chunks.append(np.frombuffer(data, np.float32).reshape(-1, channels).mean(axis=1).copy())
            return None, pyaudio.paContinue

        self.stream = self.pa.open(format=pyaudio.paFloat32, channels=channels, rate=self.rate, input=True,
                                   input_device_index=info["index"], frames_per_buffer=self.rate // 100,
                                   stream_callback=chunk)

    def recording(self):
        """(time of the first sample, samples at 22 kHz)."""
        import soxr
        x = np.concatenate(self.chunks)
        return float(np.percentile(self._starts, 2)), soxr.resample(x, self.rate, SR)

    def close(self):
        self.stream.stop_stream()
        self.stream.close()
        self.pa.terminate()


def play(samples, rate, volume):
    """Play mono samples on the default speakers; returns when done."""
    import pyaudiowpatch as pyaudio
    pa = pyaudio.PyAudio()
    out = pa.open(format=pyaudio.paFloat32, channels=2, rate=rate, output=True)
    out.write(np.repeat((samples * volume).astype(np.float32), 2).tobytes())
    out.stop_stream()
    out.close()
    pa.terminate()


def speaker_delay(volume=0.3, say=print):
    """Seconds from the loopback's moment to the sound being in the air."""
    from .capture import Loopback

    rate = 48000
    rng = np.random.default_rng(0)
    signal = np.zeros(int(rate * 9), np.float32)
    at = 1.0
    while at < 8.5:
        n = int(0.008 * rate)
        signal[int(at * rate):int(at * rate) + n] = rng.standard_normal(n) * np.hanning(n) * 0.5
        at += 0.45 + rng.random() * 0.3
    mic, loop = Microphone(), Loopback()
    heard = []
    player = threading.Thread(target=play, args=(signal, rate, volume))
    player.start()
    while player.is_alive():
        heard += loop.read()
        time.sleep(0.02)
    time.sleep(0.5)
    heard += loop.read()
    mic_start, mic_audio = mic.recording()
    mic.close()
    loop.close()
    if not heard:
        return None, 0.0
    # Both onto one clock at 1 ms steps, then slide one against the other.
    t0 = heard[0][0]
    length = 10000
    def envelope(start, samples):
        out = np.zeros(length)
        ms = ((start - t0 + np.arange(len(samples)) / SR) * 1000).astype(int)
        keep = (ms >= 0) & (ms < length)
        np.maximum.at(out, ms[keep], np.abs(samples[keep]))
        return np.maximum(np.diff(out, prepend=0), 0)
    played = sum(envelope(t, y) for t, y in heard)
    recorded = envelope(mic_start, mic_audio)
    lags = np.arange(-50, 400)
    fit = np.array([np.dot(played, np.roll(recorded, -lag)) for lag in lags])
    best = int(np.argmax(fit))
    clear = float(fit[best] / (np.median(fit) + 1e-12))
    return lags[best] / 1000 - MIC_DELAY, clear


def run(settings, say=print):
    """Measure the camera, the bulb and the speakers; returns the figures."""
    bulb = LanBulb()
    bulb.connect()
    out = {}
    camera = Camera()
    try:
        say(f"camera: {camera.fps():.1f} frames a second")
        say("flashing the screen slowly, for the camera's own delay (20 s)...")
        events = in_the_dark(bulb, lambda: screen_events(say=say))
        delay, size, sure = step_delay(*camera.series(), events)
        if delay is not None and sure > 8 and 0.0 < delay - SCREEN_DELAY < 0.25:
            out["camera_ms"] = round(1000 * (delay - SCREEN_DELAY))
            say(f"  screen change seen after {1000 * delay:.0f} ms (change of {size:.2f} levels) "
                f"-> camera delay about {out['camera_ms']} ms")
        else:
            say(f"  the camera cannot see the screen's light well enough (change {size:.2f}, {sure:.0f} x noise); "
                f"taking {CAMERA_USUAL} ms, usual for a webcam")
        say("flashing the bulb (25 s)...")
        events = bulb_events(bulb)
        time.sleep(0.8)
        delay, size, _ = step_delay(*camera.series(), events)
        if delay is None:
            say("  the camera cannot see the bulb")
        else:
            out["bulb_seen_ms"] = round(1000 * delay)
            say(f"  bulb change seen after {out['bulb_seen_ms']} ms (change of {size:.1f} levels)")
    finally:
        camera.close()
        bulb.release()
        bulb.close()
    say("playing clicks, for the speakers' delay (9 s)...")
    delay, clear = speaker_delay(say=say)
    if delay is None or clear < 4:
        say(f"  the microphone did not hear them clearly ({clear:.1f})")
    else:
        out["speaker_ms"] = round(1000 * delay)
        say(f"  speaker delay about {out['speaker_ms']} ms")
    if "bulb_seen_ms" in out:
        out["bulb_ms"] = max(0, out["bulb_seen_ms"] - out.get("camera_ms", CAMERA_USUAL))
        # Negative when the speakers are slower than the bulb: then the light waits.
        out["latency_ms"] = max(-150, min(250, out["bulb_ms"] - out.get("speaker_ms", 30)))
        say(f"bulb delay {out['bulb_ms']} ms -> send {out['latency_ms']} ms before the sound")
    return out
