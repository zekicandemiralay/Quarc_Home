"""Screen glow with sound, and "music, else screen", with real hardware: a plain
window fills the screen, sounds are played through the speakers, the program
drives the real bulb, and the webcam and microphone judge. Nothing is saved.

Takes over the screen for about 80 seconds (Esc stops it). The lamp must be on.

    python tests/e2e_glow.py [part of a song name] [volume 0-1]
"""
import sys
import tempfile
import threading
import time
import tkinter
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np

from quarclights import audio, measure, paths, show
from quarclights.app import App
from quarclights.bulb import LanBulb, Light
from quarclights.capture import Loopback
from quarclights.library import Library

RATE = 48000
WINDOW = "#1a8c8c"   # teal: unlike the colours of the music show used here
CAMERA_DELAY = 0.020
# Screen glow hearing game-like sounds: (name, seconds, loudness against `volume`)
SOUNDS = [("silence", 5, 0), ("loud", 2.5, 1), ("quiet", 2.5, 0.1), ("loud again", 2.5, 1),
          ("quiet again", 2.5, 0.1), ("shots", 5, -1), ("silence after", 6, 0)]
# Music, else screen: (name, seconds, is the song playing)
SONG = [("before", 5, False), ("song", 22, True), ("paused", 6, False), ("song again", 8, True),
        ("after", 6, False)]


class Camera:
    """Block averages of linear red, green and blue."""

    def __init__(self):
        import cv2
        self.cap = cv2.VideoCapture(0, cv2.CAP_DSHOW)
        if not self.cap.isOpened():
            raise RuntimeError("no camera")
        self.cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 0.25)
        self.cap.set(cv2.CAP_PROP_EXPOSURE, -5)
        self.cap.set(cv2.CAP_PROP_AUTO_WB, 0)
        x = np.arange(256) / 255
        self.linear = np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4).astype(np.float32)
        self.frames, self.stop = [], False
        self.thread = threading.Thread(target=self.run, daemon=True)
        self.thread.start()

    def run(self):
        while not self.stop:
            ok, frame = self.cap.read()
            if ok:
                now = time.perf_counter()
                small = frame[::4, ::4, ::-1]
                h, w = small.shape[0] // 6 * 6, small.shape[1] // 8 * 8
                blocks = self.linear[small[:h, :w]].reshape(6, h // 6, 8, w // 8, 3).mean(axis=(1, 3))
                self.frames.append((now, blocks))

    def close(self):
        self.stop = True
        self.thread.join(timeout=2)
        self.cap.release()


def rumble(seconds, rng):
    """Noise without its sharp top: less harsh than hiss, and like a game's."""
    n = int(seconds * RATE)
    x = np.convolve(rng.standard_normal(n + 15), np.ones(16) / 16, "valid")[:n]
    return (x / (np.sqrt(np.mean(x ** 2)) + 1e-9)).astype(np.float32)


def game_sounds(volume):
    rng = np.random.default_rng(3)
    parts = []
    for _, seconds, level in SOUNDS:
        if level >= 0:
            parts.append(rumble(seconds, rng) * volume * level)
        else:  # five shots, one a second, in a quiet place
            y = rumble(seconds, rng) * volume * 0.1
            for i in range(int(seconds)):
                at = int((i + 0.5) * RATE)
                y[at:at + RATE // 8] = rumble(0.125, rng) * volume * 1.5
            parts.append(y)
    return np.clip(np.concatenate(parts), -1, 1)


def play(sound, log, stop):
    import pyaudiowpatch as pyaudio
    pa = pyaudio.PyAudio()
    out = pa.open(format=pyaudio.paFloat32, channels=2, rate=RATE, output=True, frames_per_buffer=960)
    log.append(time.perf_counter())
    for i in range(0, len(sound), 960):
        if stop.is_set():
            break
        out.write(np.repeat(sound[i:i + 960], 2).astype(np.float32).tobytes())
    out.stop_stream()
    out.close()
    pa.terminate()


def song_script(y, volume, start=40.0):
    position, parts = start, []
    for _, seconds, playing in SONG:
        n = int(seconds * RATE)
        if playing:
            piece = y[int(position * RATE):int(position * RATE) + n] * volume
            parts.append(np.pad(piece, (0, n - len(piece))))
            position += seconds
        else:
            parts.append(np.zeros(n, np.float32))
    return np.concatenate(parts).astype(np.float32)


class Run:
    """One script played while the window is up, with everything noted."""

    def __init__(self, root, app, stop):
        self.root, self.app, self.stop = root, app, stop
        self.states = []  # (time, screen has the lamp, state)

    def __call__(self, sound):
        started = []
        player = threading.Thread(target=play, args=(sound, started, self.stop))
        player.start()
        while player.is_alive():
            self.root.update()
            self.states.append((time.perf_counter(), self.app.engine.screen_has_lamp(), self.app.engine.state))
            time.sleep(0.03)
        return started[0]


def lamp_series(frames, since):
    """(times, light as (n, 3)) from the blocks that change most: the lamp's."""
    times = np.array([f[0] for f in frames])
    pix = np.array([f[1] for f in frames])
    keep = times >= since
    times, pix = times[keep], pix[keep]
    spread = pix.sum(axis=3).std(axis=0)
    weight = spread ** 2 / (spread ** 2).sum()
    return times, np.einsum("tijc,ij->tc", pix, weight)


def rise(times, values, onset, before=0.25, after=0.6, steps=False):
    """When `values` got half way from where they were to their peak. `steps`:
    they are commands, of which the last one before holds."""
    old = (times > onset - before) & (times <= onset)
    new = (times > onset) & (times < onset + after)
    if not (old.any() and new.any()):
        return None
    base = values[old][-1] if steps else np.median(values[old])
    up = new & (values > base + 0.5 * (values[new].max() - base))
    return float(times[np.argmax(up)]) if up.any() else None


def delays(events, heard, sent, seen, microphone):
    """For each sharp sound: when the PC had it, commanded, lit and was heard,
    as milliseconds after the first."""
    found = {"command": [], "light": [], "heard": []}
    t_heard, rms = heard
    for expected in events:
        near = (t_heard > expected - 0.3) & (t_heard < expected + 0.6)
        onset = float(t_heard[near][np.argmax(rms[near] > 0.4 * rms[near].max())])
        for name, series, extra in (("command", sent, {"before": 2.5, "steps": True}),
                                    ("light", seen, {}), ("heard", microphone, {})):
            at = rise(*series, onset, **extra)
            if at is not None:
                found[name].append(1000 * (at - onset))
    return found


def main():
    wanted = sys.argv[1] if len(sys.argv) > 1 else ""
    volume = float(sys.argv[2]) if len(sys.argv) > 2 else 0.08
    settings = {**paths.load_settings(), "learn": False, "mode": "screen", "screen_sound": 0.8,
                "screen_brightness": 0.8, "screen_floor": 0.1, "screen_colour": 0.6, "screen_smooth": 0.1,
                "screen_area": "whole", "palette": "sunset", "intensity": 0.8, "look": "auto",
                "flash_on": "beat", "glow": 0.08}
    paths.SETTINGS = Path(tempfile.mkdtemp()) / "lights.json"  # the user's stay as they are

    class Recording(LanBulb):
        sent = []

        def show(self, light):
            ok = super().show(light)
            self.sent.append((time.perf_counter(), light, ok))
            return ok

    bulb = Recording()
    if not bulb.connect():
        sys.exit(f"no bulb: {bulb.error}")
    if not (bulb.read() or {}).get("20"):
        sys.exit("the lamp is switched off: left alone")

    library = Library(settings["music_folders"])
    app = App(library, bulb, settings, Loopback())
    heard = []  # (time, loudness) as captured
    feed = app.engine.feed

    def noted(t, samples):
        heard.append((t, float(np.sqrt(np.mean(np.square(samples))))))
        feed(t, samples)

    app.engine.feed = noted
    app.start()
    while app.loading is not None or not library.songs:
        time.sleep(0.5)
    named = [i for i, s in enumerate(library.songs) if s.path and s.duration > 170]
    if wanted:
        song = next(i for i in named if wanted.lower() in library.songs[i].name.lower())
    else:  # one with a solid beat
        rng = np.random.default_rng(1)
        def solid(i):
            kinds = show.sections(library.beatmap(i)["bars"])
            return (kinds.count("drive") * 1.5 + kinds.count("groove")) / len(kinds)
        song = max((int(i) for i in rng.choice(named, 12, replace=False)), key=solid)
    y = audio.decode(library.songs[song].path, RATE)

    root = tkinter.Tk()
    root.attributes("-fullscreen", True)
    root.attributes("-topmost", True)
    root.configure(bg=WINDOW, cursor="none")
    stop = threading.Event()
    root.bind("<Escape>", lambda e: stop.set())
    root.focus_force()
    camera = microphone = None
    try:
        root.update()
        time.sleep(1.0)
        camera = Camera()
        microphone = measure.Microphone()
        time.sleep(1.5)
        began = time.perf_counter()
        run = Run(root, app, stop)
        first = run(game_sounds(volume))
        mic_start, mic = microphone.recording()
        dropped_glow = app.engine.guard.dropped
        sent_glow = len(bulb.sent)

        settings["mode"] = "both"
        second = run(song_script(y, volume))
    finally:
        frames = list(camera.frames) if camera else []
        if camera:
            camera.close()
        if microphone:
            microphone.close()
        root.destroy()
        app.stop()
    if stop.is_set():
        sys.exit("stopped")

    times, light = lamp_series(frames, began + 1.0)
    times = times - CAMERA_DELAY
    lum = light @ (0.2126, 0.7152, 0.0722)

    def part(start, end, skip=0.8):
        take = (times >= start + skip) & (times < end - 0.1)
        return (float(np.median(lum[take])), np.median(light[take], axis=0)) if take.any() else (float("nan"), None)

    def rgb(c):
        return np.round(c / max(c.max(), 1e-9), 2).tolist()

    print("\n--- screen glow with sound (teal window) ---")
    at, levels = first, {}
    for name, seconds, level in SOUNDS:
        value, c = part(at, at + seconds, skip=3.8 if name == "silence after" else 0.8)
        if name == "shots":
            take = (times >= at) & (times < at + seconds)
            print(f"{name:14s} light from {np.percentile(lum[take], 20):.4f} between to {np.percentile(lum[take], 96):.4f} at them")
        else:
            levels[name] = value
            print(f"{name:14s} light {value:.4f}  r g b {rgb(c)}")
        at += seconds

    # how long from a sharp sound to the lamp showing it
    events, at = [], first
    for name, seconds, level in SOUNDS:
        if name.startswith("loud"):
            events.append(at)
        if name == "shots":
            events += [at + i + 0.5 for i in range(int(seconds))]
        at += seconds
    step = audio.SR // 200  # the microphone's loudness in 5 ms pieces
    pieces = mic[:len(mic) // step * step].reshape(-1, step)
    mic_series = (mic_start + np.arange(len(pieces)) * step / audio.SR - measure.MIC_DELAY,
                  np.sqrt(np.mean(np.square(pieces), axis=1)))
    sent_series = (np.array([t for t, _, _ in bulb.sent[:sent_glow]]),
                   np.array([x.v for _, x, _ in bulb.sent[:sent_glow]]))
    captured = (np.array([h[0] for h in heard]), np.array([h[1] for h in heard]))
    found = delays(events, captured, sent_series, (times, lum), mic_series)
    for name, label in (("command", "command sent"), ("light", "lamp half way up"), ("heard", "heard by the microphone")):
        x = np.array(found[name])
        if len(x):
            print(f"{label:24s} {np.median(x):4.0f} ms after the PC had the sound "
                  f"({x.min():.0f} to {x.max():.0f}, {len(x)} of {len(events)})")
    span = sum(s for _, s, _ in SOUNDS)
    print(f"lights sent {sent_glow} in {span:.0f} s ({sent_glow / span:.1f} a second); held back by the limiter: {dropped_glow}")

    print("\n--- music, else screen ---")
    print("song:", library.songs[song].name)
    at = second
    for name, seconds, playing in SONG:
        states = [(t - at, lamp) for t, lamp, _ in run.states if at <= t < at + seconds]
        screen_share = np.mean([lamp for _, lamp in states])
        if playing:
            took = next((t for t, lamp in states if not lamp), None)
            when = f"the show took the lamp after {took:.1f} s" if took is not None else "the show never took the lamp"
        else:
            back = next((t for t, lamp in states if lamp), None)
            when = f"the screen had the lamp from {back:.1f} s" if back is not None else "the screen never got it"
        take = (times >= at + 3) & (times < at + seconds - 0.1)
        swing = np.percentile(lum[take], 95) - np.percentile(lum[take], 5) if take.any() else float("nan")
        _, c = part(at, at + seconds, skip=3.0)
        print(f"{name:11s} {when:36s} screen {100 * screen_share:3.0f} % of it | light swing {swing:.4f} | r g b {rgb(c)}")
        at += seconds

    sent = [(t, x) for t, x, ok in bulb.sent if ok]
    worst = max((sum(t <= u < t + 1 for u, _ in sent) for t, _ in sent), default=0)
    print(f"\nmost commands in one second: {worst} | limiter held back in all: {app.engine.guard.dropped} | bulb error: {bulb.error}")
    for _, text in app.engine.log:
        print("  log:", text)


if __name__ == "__main__":
    main()
