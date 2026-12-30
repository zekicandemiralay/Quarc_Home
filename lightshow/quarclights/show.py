"""What the light does, and when. Times are in the song's own seconds; getting
them to the bulb on time is the engine's job.

Looks:
  auto    follows the song: slow colour in quiet bars, flashes on the beat when
          the drums are in, a rise before them and a white hit when they land
  pulse   a soft swell on every beat
  strobe  hard white flashes on the kick drum
  calm    one slow colour change per bar
"""
from bisect import bisect_left, bisect_right

from .bulb import Light

LOOKS = ("auto", "pulse", "strobe", "calm")
# No pure red: flashing saturated red is the riskiest kind for photosensitivity.
PALETTES = {
    "neon": (300, 195, 265, 170),
    "sunset": (28, 330, 45, 285),
    "ocean": (205, 235, 172, 262),
    "forest": (125, 85, 165, 55),
}
SATURATION = 0.95


def _levels(settings):
    peak = 0.3 + 0.7 * max(0.0, min(1.0, settings.get("intensity", 0.8)))
    return peak, max(0.02, peak * 0.08)


def _palette(settings, seed):
    name = settings.get("palette", "auto")
    if name in PALETTES:
        return PALETTES[name]
    return list(PALETTES.values())[seed % len(PALETTES)]


def _flash(t, period, hue, top, floor, white=None):
    """A jump to `top` on the beat, then easing down until the next one."""
    hold = min(0.09, period * 0.3)
    return [(t, Light(hue, SATURATION, top, white)),
            (t + hold, Light(hue, SATURATION, floor, white, fade=True))]


def uneven(bars, beats, duration):
    """Bars whose beats are not evenly spaced: free playing, or the model
    guessing. Flashes there would look random."""
    out = []
    ends = [b[0] for b in bars[1:]] + [duration]
    for (start, _, _), end in zip(bars, ends):
        a, z = bisect_left(beats, start - 0.05), bisect_left(beats, end - 0.05)
        near = beats[max(0, a - 2):z + 2]
        gaps = [y - x for x, y in zip(near, near[1:])]
        if len(gaps) < 2:
            out.append(True)
            continue
        usual = sorted(gaps)[len(gaps) // 2]
        out.append(sum(abs(g - usual) <= 0.15 * usual for g in gaps) < 0.6 * len(gaps))
    return out


def sections(bars, ragged=()):
    """Each bar as 'calm', 'groove', 'drive', 'build' or 'drop'. ragged: per
    bar, whether its beats are uneven (then it is calm)."""
    kinds = []
    for _, energy, kicks in bars:
        if energy < 0.4 or (kicks < 0.25 and energy < 0.8):
            kinds.append("calm")
        elif kicks >= 0.5 and energy >= 0.7:
            kinds.append("drive")
        else:
            kinds.append("groove")
        if len(ragged) >= len(kinds) and ragged[len(kinds) - 1]:
            kinds[-1] = "calm"
    # A quiet stretch giving way to a full one: the bar before rises, the
    # first full bar hits.
    for i in range(2, len(kinds)):
        if kinds[i] == "drive" and kinds[i - 1] == "calm" and kinds[i - 2] == "calm":
            kinds[i - 1], kinds[i] = "build", "drop"
    return kinds


class MapShow:
    """The whole show for an analysed song, worked out ahead."""

    def __init__(self, beatmap, settings, seed=0):
        cues = self._build(beatmap, settings, seed)
        cues.sort(key=lambda c: c[0])
        self.times = [c[0] for c in cues]
        self.lights = [c[1] for c in cues]

    def cues(self, start, end):
        """(time, Light) with start <= time < end."""
        a, z = bisect_left(self.times, start), bisect_left(self.times, end)
        return list(zip(self.times[a:z], self.lights[a:z]))

    def _build(self, m, settings, seed):
        look = settings.get("look", "auto")
        peak, floor = _levels(settings)
        palette = _palette(settings, seed)
        gap = 0.98 / max(0.5, settings.get("max_flashes", 3.0))
        beats, kick = m["beats"], m["kick"]
        bars = m["bars"]
        starts = [b[0] for b in bars]
        ragged = uneven(bars, beats, m["duration"])
        kinds = sections(bars, ragged)
        downs = set(m["downbeats"])
        period = 60 / m["bpm"] if m["bpm"] else 0.5

        def bar_of(t):
            return max(0, bisect_right(starts, t + 0.05) - 1)

        def hue(bar):
            return palette[(bar // 4) % len(palette)]

        if look == "calm":
            return [(t, Light(palette[i % len(palette)], SATURATION, peak * (0.25 + 0.5 * e), fade=True))
                    for i, (t, e, _) in enumerate(bars)]

        if look == "strobe":
            hits = [t for t, _ in m["kicks"]] or beats
            out, last = [], -10.0
            for t in hits:
                if t - last >= gap:
                    out += [(t, Light(v=peak, white=0.8)), (t + 0.07, Light(v=0.0, white=0.8))]
                    last = t
            return out

        out = []
        stride = 1 if period >= gap else 2  # too fast to flash every beat
        in_bar, last_flash = 0, -10.0
        for i, t in enumerate(beats):
            in_bar = 0 if t in downs else in_bar + 1
            bar = bar_of(t)
            kind = kinds[bar] if kinds else "groove"
            h = hue(bar)
            strength = kick[i] if i < len(kick) else 0.0

            if look == "pulse":
                if in_bar % stride == 0:
                    out.append((t - 0.1, Light(h, SATURATION, peak * (1.0 if in_bar == 0 else 0.75), fade=True)))
                    out.append((t + period * 0.4, Light(h, SATURATION, floor * 2, fade=True)))
                continue

            if kind == "calm":
                if in_bar == 0:
                    out.append((t, Light(palette[bar % len(palette)], SATURATION, peak * 0.45, fade=True)))
                elif in_bar == 2:
                    out.append((t, Light(palette[bar % len(palette)], SATURATION, peak * 0.15, fade=True)))
                continue

            if in_bar % stride or t - last_flash < gap:
                continue
            last_flash = t
            if kind == "build":
                end = bars[bar + 1][0] if bar + 1 < len(bars) else m["duration"]
                progress = min(1.0, max(0.0, (t - bars[bar][0]) / max(0.1, end - bars[bar][0])))
                out += _flash(t, period, h, peak * (0.3 + 0.7 * progress), floor,
                              white=0.3 if progress > 0.6 else None)
            elif kind == "drop" and in_bar == 0:
                out += [(t, Light(v=1.0, white=0.7)), (t + min(0.22, period * 0.6), Light(h, SATURATION, floor, fade=True))]
            else:
                full = kind in ("drive", "drop")
                top = peak * (1.0 if in_bar == 0 else 0.75 if full else 0.55) * (0.8 + 0.2 * strength)
                accent = full and in_bar == 0 and bar % 4 == 0
                out += _flash(t, period, h, peak if accent else top, floor if full else floor * 2,
                              white=0.7 if accent else None)
        return out


def live_cues(grid, settings, start, end, energy=1.0, seed=0):
    """The show for music followed live: only the beats just ahead are known.
    energy: how loud it is now against its recent loudest, 0-1."""
    look = settings.get("look", "auto")
    peak, floor = _levels(settings)
    palette = _palette(settings, seed)
    gap = 0.98 / max(0.5, settings.get("max_flashes", 3.0))
    stride = 1 if grid.period >= gap else 2
    sure = grid.confidence >= 0.45 and energy >= 0.35
    out = []
    # A little before the window too: the easing down after a beat may fall in it.
    for t, down in grid.beats(start - grid.period, end + 0.1):
        number = int(round((t - (grid.downbeat if grid.downbeat is not None else grid.anchor)) / grid.period))
        hue = palette[(number // 16) % len(palette)]
        in_bar = number % 4
        if look == "calm" or not sure:
            if in_bar == 0:  # no clear beat: drift, do not guess
                out.append((t, Light(palette[(number // 4) % len(palette)], SATURATION,
                                     peak * (0.15 + 0.35 * energy), fade=True)))
            continue
        if number % stride:
            continue
        top = peak * (1.0 if down else 0.7) * (0.6 + 0.4 * energy)
        if look == "pulse":
            out.append((t - 0.1, Light(hue, SATURATION, top, fade=True)))
            out.append((t + grid.period * 0.4, Light(hue, SATURATION, floor * 2, fade=True)))
        elif look == "strobe":
            out += [(t, Light(v=peak, white=0.8)), (t + 0.07, Light(v=0.0, white=0.8))]
        else:
            out += _flash(t, grid.period, hue, top, floor)
    return sorted((c for c in out if start <= c[0] < end), key=lambda c: c[0])
