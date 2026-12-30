"""How well can the live trackers foresee the beats of real songs?

Each song is played to the tracker in half-second pieces. It must name the
beats of the next half second before hearing them. They are compared with the
beats the large model finds with the whole song at hand.

    python tests/eval_live.py [music folder] [how many songs]
"""
import sys
import time
import warnings
from pathlib import Path

warnings.filterwarnings("ignore")
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np

from quarclights import analyze, audio, live, paths
from synth import f_measure

STEP, AHEAD, WARMUP, LENGTH = 0.5, 0.15, 8.0, 60.0


def run(tracker, y, every):
    predicted, grid, spent, calls = [], None, 0.0, 0
    for n in range(int(len(y) / audio.SR / STEP)):
        now = n * STEP  # audio heard so far ends here
        if n % every == 0 and now >= 4:
            t = time.perf_counter()
            fresh = tracker.estimate(y[:int(now * audio.SR)], now)
            spent += time.perf_counter() - t
            calls += 1
            grid = fresh or grid
        if grid:
            predicted += [t for t, _ in grid.beats(now + AHEAD, now + AHEAD + STEP)]
    return np.array(predicted), spent / max(calls, 1)


def main():
    folder = Path(sys.argv[1] if len(sys.argv) > 1 else paths.DEFAULT_MUSIC[0])
    count = int(sys.argv[2]) if len(sys.argv) > 2 else 20
    files = sorted(p for p in folder.iterdir() if p.suffix.lower() in audio.AUDIO_SUFFIXES)
    files = [files[i] for i in np.random.default_rng(3).permutation(len(files))[:count]]
    offline = analyze.beat_tracker("final0")
    methods = {"neural, every 1 s": (live.NeuralTracker, 2),
               "comb filter, every 0.5 s": (live.CombTracker, 1)}
    scores = {m: [] for m in methods}
    cost = {m: [] for m in methods}
    for path in files:
        y = audio.decode(path)
        middle = max(0, len(y) // 2 - int(LENGTH / 2 * audio.SR))
        y = y[middle:middle + int(LENGTH * audio.SR)]
        truth = np.asarray(offline(y, audio.SR)[0])
        truth = truth[truth >= WARMUP]
        line = []
        for name, (cls, every) in methods.items():
            found, each = run(cls(), y, every)
            found = found[(found >= WARMUP) & (found <= len(y) / audio.SR)]
            score, offset = f_measure(found, truth)
            scores[name].append(score)
            cost[name].append(each)
            line.append(f"{score:.2f} ({offset:+3.0f} ms)")
        bpm = 60 / np.median(np.diff(truth)) if len(truth) > 3 else 0
        print(f"{bpm:5.1f} BPM  " + "   ".join(line), flush=True)
    print()
    for name in methods:
        s = np.array(scores[name])
        print(f"{name:26} mean F {s.mean():.3f} | songs above 0.8: {(s > 0.8).sum()}/{len(s)} | "
              f"below 0.4: {(s < 0.4).sum()} | {1000 * np.mean(cost[name]):.0f} ms per estimate")


if __name__ == "__main__":
    main()
