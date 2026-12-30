"""The whole chain with real hardware: a song from the library is played through
the speakers (with a pause and a jump), the program follows it and drives the
real bulb, and the webcam and microphone judge the result independently.

The microphone says when each beat was heard (by recognising the song in what
it records), the camera says when the light jumped. Nothing is saved.

    python tests/e2e_hardware.py [part of a song name] [volume 0-1]

The default volume is very low: about the least a laptop microphone picks up.
"""
import sys
import threading
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np

from quarclights import audio, fingerprint, measure, paths, show
from quarclights.app import App
from quarclights.bulb import LanBulb
from quarclights.capture import Loopback
from quarclights.library import Library

RATE = 48000
# (seconds to play, where from: a position, "resume" or a jump ahead; or a pause)
SCRIPT = [("play", 30.0, 17), ("pause", None, 4), ("play", "resume", 13), ("play", +50.0, 13), ("pause", None, 4)]


def player(sound, volume, log):
    """Plays the script, noting (wall time, song position or None)."""
    import pyaudiowpatch as pyaudio
    pa = pyaudio.PyAudio()
    out = pa.open(format=pyaudio.paFloat32, channels=2, rate=RATE, output=True, frames_per_buffer=960)
    position = 0.0
    for kind, where, seconds in SCRIPT:
        if isinstance(where, float):
            position = where if where == 30.0 else position + where
        log.append((time.perf_counter(), position if kind == "play" else None))
        for _ in range(int(seconds * RATE / 960)):
            piece = np.zeros(960, np.float32)
            if kind == "play":
                i = int(position * RATE)
                part = sound[i:i + 960]
                piece[:len(part)] = part * volume
                position += 960 / RATE
            out.write(np.repeat(piece, 2).tobytes())
    out.stop_stream()
    out.close()
    pa.terminate()


def rises(times, blocks):
    """Moments the picture gets sharply brighter (half way up), from the blocks
    that change most."""
    weight = blocks.std(axis=0) ** 2
    level = blocks @ (weight / weight.sum())
    top = np.percentile(level, 98) - np.percentile(level, 2)
    out = []
    i = 1
    while i < len(level) - 2:
        if level[i] - level[i - 1] > 0.12 * top:
            base = level[i - 1]
            peak = level[i:i + 3].max()
            if peak - base > 0.3 * top:
                half = base + (peak - base) / 2
                j = i + int(np.argmax(level[i:i + 3] >= half))
                f = (half - level[j - 1]) / (level[j] - level[j - 1] + 1e-9)
                out.append(times[j - 1] + f * (times[j] - times[j - 1]))
                i = j + 3
                continue
        i += 1
    return np.array(out), top


def main():
    wanted = sys.argv[1] if len(sys.argv) > 1 else ""
    volume = float(sys.argv[2]) if len(sys.argv) > 2 else 0.05
    settings = {**paths.load_settings(), "look": "auto", "learn": False}

    class Recording(LanBulb):
        sent = []

        def show(self, light):
            self.sent.append((time.perf_counter(), light))
            return super().show(light)

    library = Library(settings["music_folders"])
    bulb = Recording()
    app = App(library, bulb, settings, Loopback())
    app.start()
    time.sleep(0.5)
    while app.loading is not None or not library.songs:
        time.sleep(0.5)

    if wanted:
        song = next(i for i, s in enumerate(library.songs) if wanted.lower() in s.name.lower() and s.path)
    else:  # one with a solid beat: most bars in full swing
        rng = np.random.default_rng(1)
        candidates = [i for i, s in enumerate(library.songs) if s.path and s.duration > 170]
        best, song = -1.0, None
        for i in rng.choice(candidates, 12, replace=False):
            kinds = show.sections(library.beatmap(int(i))["bars"])
            share = sum(k in ("drive", "groove") for k in kinds) / len(kinds) + 0.5 * kinds.count("drive") / len(kinds)
            if share > best:
                best, song = share, int(i)
    beatmap = library.beatmap(song)
    print(f"playing: {library.songs[song].name} ({beatmap['bpm']:.0f} BPM) at volume {volume}")
    sound = audio.decode(library.songs[song].path, RATE)

    camera = measure.Camera(exposure=-5)
    microphone = measure.Microphone()
    states, played = [], []
    playing = threading.Thread(target=player, args=(sound, volume, played))
    try:
        playing.start()
        while playing.is_alive():
            status = app.status()
            states.append((time.perf_counter(), status["state"], status.get("song"), status.get("position")))
            time.sleep(0.1)
        time.sleep(1.0)
        mic_start, mic = microphone.recording()
        frames = camera.series()
    finally:
        microphone.close()
        camera.close()
        app.stop()

    # --- what was truly heard, according to the microphone ---
    own = fingerprint.Index([fingerprint.of(audio.decode(library.songs[song].path))])
    spans = [(t, p, t + seconds) for (t, p), (_, _, seconds) in zip(played, SCRIPT) if p is not None]
    offsets = []  # per span: mic time minus song position
    for start, position, end in spans:
        found = []
        at = start + 1.0
        while at + 5 < end:
            i = int((at - mic_start) * audio.SR)
            y = mic[i:i + 5 * audio.SR]
            m = own.match(y * (0.1 / (np.sqrt(np.mean(y ** 2)) + 1e-9)), near=position + (at - start), tolerance=1.5)
            if m and m[2] >= 8:
                found.append(at - m[1])
            at += 1.5
        if not found:
            print(f"the microphone could not place the music from {position:.0f} s")
            offsets.append(None)
        else:
            offsets.append(float(np.median(found)))
            print(f"span from {position:5.1f} s: placed by {len(found)} mic windows, spread {1000 * np.std(found):.0f} ms")

    # --- what was seen ---
    camera_delay = 0.020  # measured with `measure`: screen seen after 50 ms, less ~30 ms for the screen
    seen, top = rises(*frames)
    seen = seen - camera_delay
    flashes = show.MapShow(beatmap, settings, seed=song)
    # every jump up on a beat (dim blue ones are small to a light meter, but seen)
    expected_song = [t for t, light in zip(flashes.times, flashes.lights) if not light.fade and light.v > 0.2]
    jumps = np.array([t for t, light in bulb.sent if not light.fade and light.v > 0.2])
    errors, expected_count, sending = [], 0, []
    for (start, position, end), offset in zip(spans, offsets):
        if offset is None:
            continue
        heard = np.array([offset + t - measure.MIC_DELAY for t in expected_song])
        heard = heard[(heard > start + 4.0) & (heard < end - 0.3)]  # after it has had time to find the place
        expected_count += len(heard)
        for h in heard:
            if len(seen) and np.min(np.abs(seen - h)) < 0.15:
                errors.append(1000 * (seen[np.argmin(np.abs(seen - h))] - h))
            if len(jumps) and np.min(np.abs(jumps - h)) < 0.15:
                sending.append(1000 * (h - jumps[np.argmin(np.abs(jumps - h))]))
    errors, sending = np.array(errors), np.array(sending)
    if len(sending):
        print(f"commands left the PC {np.median(sending):.0f} ms before the sound was heard (median), "
              f"10th {np.percentile(sending, 10):.0f}, 90th {np.percentile(sending, 90):.0f}")
    print(f"camera: {len(seen)} jumps of light seen (brightness swing {top:.0f} levels)")
    print(f"flashes expected {expected_count}, seen on time (within 150 ms) {len(errors)}")
    if len(errors):
        print(f"light minus sound: median {np.median(errors):+.0f} ms, middle half {np.percentile(errors, 25):+.0f} "
              f"to {np.percentile(errors, 75):+.0f}, 90% within {np.percentile(np.abs(errors - np.median(errors)), 90):.0f} ms of the median")
    pauses = [(t, seconds) for (t, p), (_, _, seconds) in zip(played, SCRIPT) if p is None]
    for t, seconds in pauses:
        stray = [x for x in seen if t + 0.6 < x < t + seconds]
        print(f"pause of {seconds} s: {len(stray)} flashes during it")
    print(f"commands sent {len(bulb.sent)} | flashes blocked by limiter {app.engine.guard.dropped} | bulb error {bulb.error}")
    for t, text in app.engine.log:
        print("  log:", text)
    for (start, position, end) in spans:
        right = next((t - start for t, s, _, p in states if t > start + 0.1 and s == "locked" and p is not None
                      and abs(p - (position + (t - start))) < 0.6), None)
        print(f"from {position:5.1f} s: in the right place after {'never' if right is None else f'{right:.1f} s'}")


if __name__ == "__main__":
    main()
