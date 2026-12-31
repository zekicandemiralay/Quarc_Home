"""Screen glow: the screen as one colour for the lamp, and if wanted as bright as
the sound is loud.

Only a 64 x 36 copy of the picture is made, in memory, turned into a colour and
thrown away. Protected video may read as black: Windows does not hand it out.
"""
import colorsys
import ctypes
import math
from ctypes import wintypes

import numpy as np

from .bulb import Light

EVERY = 0.08         # seconds between looks while the picture moves
STILL_EVERY = 0.25   # ...and once it has not changed for a while, to spare the laptop
STILL_AFTER = 2.0
LISTEN = 0.02        # seconds between hearing how loud it is, so a bang is not late
# The bulb follows some 16 changes a second. A sudden brightening need not wait its turn.
SPACING, SOONEST, LEAP = 0.065, 0.03, 0.08

# The lamp, as measured with the webcam (December 2026). Only its coloured light
# is used: its white light cannot go dim (at its lowest it still outshines a
# blue or an orange), and changing between the two makes a jump.
BLUE_SCALE = 0.5     # its blue is strong: without this, greys and mixes lean blue
FADE_FROM = 0.5      # softness from which its own fade is used; that takes 0.3 s

GREY_UNDER = 0.12    # colourfulness under which the picture counts as grey
RED_SATURATION = 0.8  # flashing saturated red is the most provoking: never quite
MIX_IN, MIX_OUT = 0.1, 0.5  # seconds over which the sound takes hold, and lets go

AREAS = ("whole", "middle", "window")


class Screen:
    """grab() gives the main screen, or a part of it, as (36, 64, 3) in 0..1, or
    None when Windows will not hand it out (a locked PC)."""
    WIDTH, HEIGHT = 64, 36

    def __init__(self):
        class Header(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("width", wintypes.LONG), ("height", wintypes.LONG),
                        ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("compression", wintypes.DWORD),
                        ("image", wintypes.DWORD), ("x", wintypes.LONG), ("y", wintypes.LONG),
                        ("used", wintypes.DWORD), ("important", wintypes.DWORD)]

        u = self._user = ctypes.WinDLL("user32")
        g = self._gdi = ctypes.WinDLL("gdi32")
        self._dwm = ctypes.WinDLL("dwmapi")
        u.SetProcessDPIAware()  # else a scaled screen is only partly copied
        u.GetDC.restype, u.GetDC.argtypes = wintypes.HDC, [wintypes.HWND]
        u.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
        for window in (u.GetForegroundWindow, u.GetShellWindow, u.GetDesktopWindow):
            window.restype = wintypes.HWND
        u.GetWindowRect.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.RECT)]
        self._dwm.DwmGetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
        g.CreateCompatibleDC.restype, g.CreateCompatibleDC.argtypes = wintypes.HDC, [wintypes.HDC]
        g.CreateDIBSection.restype = wintypes.HBITMAP
        g.CreateDIBSection.argtypes = [wintypes.HDC, ctypes.c_void_p, wintypes.UINT, ctypes.POINTER(ctypes.c_void_p),
                                       wintypes.HANDLE, wintypes.DWORD]
        g.SelectObject.restype, g.SelectObject.argtypes = wintypes.HGDIOBJ, [wintypes.HDC, wintypes.HGDIOBJ]
        g.SetStretchBltMode.argtypes = [wintypes.HDC, ctypes.c_int]
        g.StretchBlt.argtypes = [wintypes.HDC] + [ctypes.c_int] * 4 + [wintypes.HDC] + [ctypes.c_int] * 4 + [wintypes.DWORD]
        self._memory = g.CreateCompatibleDC(None)
        header = Header(ctypes.sizeof(Header), self.WIDTH, -self.HEIGHT, 1, 32)
        bits = ctypes.c_void_p()
        picture = g.CreateDIBSection(self._memory, ctypes.byref(header), 0, ctypes.byref(bits), None, 0)
        if not picture:
            raise OSError("cannot make a picture to copy the screen into")
        g.SelectObject(self._memory, picture)
        g.SetStretchBltMode(self._memory, 4)  # average the pixels, do not just pick some
        self._view = np.ctypeslib.as_array(ctypes.cast(bits, ctypes.POINTER(ctypes.c_uint8)),
                                           (self.HEIGHT, self.WIDTH, 4))

    def _front(self, width, height):
        """(left, top, width, height) of the window in front, or None if there is
        no window worth following."""
        u = self._user
        window = u.GetForegroundWindow()
        if not window or window in (u.GetShellWindow(), u.GetDesktopWindow()):
            return None
        box = wintypes.RECT()
        # The frame as seen; GetWindowRect includes an invisible border.
        if self._dwm.DwmGetWindowAttribute(window, 9, ctypes.byref(box), ctypes.sizeof(box)):
            u.GetWindowRect(window, ctypes.byref(box))
        left, top = max(0, box.left), max(0, box.top)
        right, bottom = min(width, box.right), min(height, box.bottom)
        if right - left < 200 or bottom - top < 150:  # the taskbar, a small pop-up
            return None
        return left, top, right - left, bottom - top

    def grab(self, area="whole"):
        u = self._user
        width, height = u.GetSystemMetrics(0), u.GetSystemMetrics(1)
        box = (0, 0, width, height)
        if area == "middle":
            box = (width // 5, height // 5, width * 3 // 5, height * 3 // 5)
        elif area == "window":
            box = self._front(width, height) or box
        source = u.GetDC(None)
        try:
            done = self._gdi.StretchBlt(self._memory, 0, 0, self.WIDTH, self.HEIGHT, source, *box, 0x00CC0020)
        finally:
            u.ReleaseDC(None, source)
        return self._view[..., 2::-1].astype(np.float32) / 255 if done else None


def without_bars(picture):
    """Cut off black bars (a wide or a narrow film): only when both sides have
    one, so that a dark scene stays dark."""
    dark = picture.max(axis=2) < 0.03

    def bars(flags):
        n = 0
        while n < int(len(flags) * 0.14) and flags[n] and flags[-1 - n]:
            n += 1
        return n

    rows, columns = bars(dark.all(axis=1)), bars(dark.all(axis=0))
    return picture[rows:picture.shape[0] - rows, columns:picture.shape[1] - columns]


def analyse(picture, prefer=None):
    """(tint, level, hue): the picture's main colour as (r, g, b) with the
    largest 1, how light the picture is 0..1, and that colour's hue.

    The main colour is the most present hue, not the average: a film frame of
    blue sky and orange faces averages to mud. `prefer` is the hue of the last
    look, which wins a near tie, so that two equal colours do not take turns."""
    picture = without_bars(np.asarray(picture, np.float64))
    rows, columns = picture.shape[:2]
    # The middle counts for more than the rim, where menus and task bars are.
    across, down = np.abs(np.linspace(-1, 1, columns)), np.abs(np.linspace(-1, 1, rows))
    weight = (1 - 0.5 * np.maximum(across[None, :], down[:, None]) ** 2).ravel()
    rgb = picture.reshape(-1, 3)
    top = rgb.max(1)
    spread = top - rgb.min(1)  # saturation x value: how colourful a pixel is
    level = float(np.average(top, weights=weight))
    colour = spread * weight
    if colour.sum() <= GREY_UNDER * (top * weight).sum():
        mean = np.average(rgb, axis=0, weights=weight)
        return (mean / mean.max() if mean.max() > 0.01 else np.ones(3)), level, prefer
    r, g, b = rgb.T
    safe = np.where(spread > 0, spread, 1)
    hue = 60 * np.where(top == r, ((g - b) / safe) % 6, np.where(top == g, (b - r) / safe + 2, (r - g) / safe + 4))
    bins = np.bincount((hue // 10).astype(int) % 36, weights=colour, minlength=36)
    bins = bins + 0.5 * (np.roll(bins, 1) + np.roll(bins, -1))
    if prefer is not None:
        bins[np.abs((np.arange(36) * 10 + 5 - prefer + 180) % 360 - 180) <= 20] *= 1.3
    peak = int(np.argmax(bins)) * 10 + 5
    near = np.abs((hue - peak + 180) % 360 - 180) <= 30
    share = colour[near]
    angle = np.radians(hue[near])
    mean_hue = math.degrees(math.atan2((np.sin(angle) * share).sum(), (np.cos(angle) * share).sum())) % 360
    saturation = float((spread[near] / np.where(top[near] > 0, top[near], 1) * share).sum() / share.sum())
    return np.array(colorsys.hsv_to_rgb(mean_hue / 360, saturation, 1.0)), level, mean_hue


class Glow:
    """Turns looks at the screen into changes of the lamp."""

    def __init__(self):
        self.tint = self.level = self.hue = None
        self._picture = None         # (tint, level) of the last look, unsmoothed
        self.mix = None              # how much of the brightness is the sound's now
        self.mixed_at = 0.0
        self.current = None          # what the lamp should show now
        self.seen = None             # the same as the screen has it, for the page
        self.at = self.changed_at = 0.0
        self.sent, self.sent_at = None, -1e9

    def next(self, picture, now, settings, sound=None):
        """Look, and give the light to send (None if nothing changed enough)."""
        self.look(picture, now, settings)
        return self.light(now, settings, sound)

    def look(self, picture, now, settings):
        """Take in the picture."""
        tint, level, self.hue = analyse(picture, self.hue)
        softness = self._softness(settings)
        before = self._picture
        if before is None or abs(level - before[1]) > 0.01 or np.abs(tint - before[0]).max() > 0.02:
            self.changed_at = now
        self._picture = tint, level
        if self.tint is None:
            self.tint, self.level = tint, level
        else:
            slow = 0.02 + 1.2 * softness ** 2
            # A cut to another scene is followed faster than a slow change.
            jump = max(abs(level - self.level), float(np.abs(tint - self.tint).max()))
            part = 1 - math.exp(-(now - self.at) / (slow / 3 if jump > 0.4 else slow))
            self.tint = self.tint + part * (tint - self.tint)
            self.level = self.level + part * (level - self.level)
        self.at = now

    def light(self, now, settings, sound=None):
        """What the lamp should show now, or None if it shows that already or
        was told something a moment ago.
        `sound`: how loud it is, 0..1, or None for no sound (the picture alone
        then sets the brightness)."""
        wanted = 0.0 if sound is None else max(0.0, min(1.0, settings.get("screen_sound", 0.5)))
        if self.mix is None:
            self.mix = wanted
        else:
            over = MIX_IN if wanted > self.mix else MIX_OUT
            self.mix += (1 - math.exp(-(now - self.mixed_at) / over)) * (wanted - self.mix)
        self.mixed_at = now
        self.current = light = self._compose(settings, sound or 0.0)
        since = now - self.sent_at
        if not self._differs(light) and since < 2:  # repeated now and then, in case one was lost
            return None
        if self.sent is not None and since < SPACING and not (since >= SOONEST and light.v - self.sent.v > LEAP):
            return None
        self.sent, self.sent_at = light, now
        return light

    def missed(self):
        """The last light did not reach the lamp: offer it again."""
        self.sent = None

    def pause(self, now):
        """Seconds until the next look is worth it."""
        return STILL_EVERY if now - self.changed_at > STILL_AFTER else EVERY

    @staticmethod
    def _softness(settings):
        return max(0.0, min(1.0, settings.get("screen_smooth", 0.3)))

    def _compose(self, settings, sound):
        floor = max(0.0, min(0.6, settings.get("screen_floor", 0.08)))
        # Steeper than the numbers: the eye's dark is darker than they say, and
        # half as loud should look clearly less than loud.
        shown = (1 - self.mix) * self.level ** 1.5 + self.mix * sound ** 2
        brightness = settings.get("screen_brightness", 0.8) * (floor + (1 - floor) * shown)
        hue, saturation, _ = colorsys.rgb_to_hsv(*self.tint)
        self.seen = Light(hue * 360, saturation, brightness)
        # The lamp corrects its colours less than a screen does: deepen them to match.
        lamp = self.tint ** (0.5 + 1.5 * max(0.0, min(1.0, settings.get("screen_colour", 0.5))))
        lamp[2] *= BLUE_SCALE
        hue, saturation, _ = colorsys.rgb_to_hsv(*(lamp / lamp.max()))
        hue *= 360
        if hue < 20 or hue > 340:
            saturation = min(saturation, RED_SATURATION)
        # The lamp's own fade takes 0.3 s: too slow to follow sound with.
        return Light(hue, saturation, brightness, fade=self._softness(settings) >= FADE_FROM and self.mix < 0.1)

    def _differs(self, light):
        old = self.sent
        if old is None or old.fade != light.fade or abs(old.v - light.v) > max(0.004, 0.03 * old.v):
            return True
        return abs((old.h - light.h + 180) % 360 - 180) > 3 or abs(old.s - light.s) > 0.03
