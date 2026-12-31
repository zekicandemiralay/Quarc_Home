"""Screen glow: the main screen as one colour for the lamp.

Only a 64 x 36 copy of the picture is made, in memory, turned into a colour and
thrown away. Protected video may read as black: Windows does not hand it out.
"""
import colorsys
import ctypes
import math
from ctypes import wintypes

import numpy as np

from .bulb import Light
from .show import Style

EVERY = 0.1          # seconds between looks: the bulb follows ten changes a second
GREY_UNDER = 0.12    # colourfulness under which the picture counts as grey
RED_SATURATION = 0.8  # flashing saturated red is the most provoking: never quite


class Screen:
    """grab() gives the main screen as (36, 64, 3) in 0..1, or None when Windows
    will not hand it out (a locked PC)."""
    WIDTH, HEIGHT = 64, 36

    def __init__(self):
        class Header(ctypes.Structure):
            _fields_ = [("size", wintypes.DWORD), ("width", wintypes.LONG), ("height", wintypes.LONG),
                        ("planes", wintypes.WORD), ("bits", wintypes.WORD), ("compression", wintypes.DWORD),
                        ("image", wintypes.DWORD), ("x", wintypes.LONG), ("y", wintypes.LONG),
                        ("used", wintypes.DWORD), ("important", wintypes.DWORD)]

        u = self._user = ctypes.WinDLL("user32")
        g = self._gdi = ctypes.WinDLL("gdi32")
        u.SetProcessDPIAware()  # else a scaled screen is only partly copied
        u.GetDC.restype, u.GetDC.argtypes = wintypes.HDC, [wintypes.HWND]
        u.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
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

    def grab(self):
        u = self._user
        source = u.GetDC(None)
        try:
            done = self._gdi.StretchBlt(self._memory, 0, 0, self.WIDTH, self.HEIGHT, source, 0, 0,
                                        u.GetSystemMetrics(0), u.GetSystemMetrics(1), 0x00CC0020)
        finally:
            u.ReleaseDC(None, source)
        return self._view[..., 2::-1].astype(np.float32) / 255 if done else None


def colour_of(pixels):
    """(tint, level): the picture's main colour as (r, g, b) with the largest 1,
    and how light the picture is, 0..1.

    The main colour is the most present hue, not the average: a film frame of
    blue sky and orange faces averages to mud."""
    rgb = np.asarray(pixels, np.float64).reshape(-1, 3)
    level = float((rgb @ (0.2126, 0.7152, 0.0722)).mean())
    top, spread = rgb.max(1), rgb.max(1) - rgb.min(1)  # spread = saturation x value
    if top.sum() <= 0 or spread.sum() / top.sum() < GREY_UNDER:
        mean = rgb.mean(0)
        return (mean / mean.max() if mean.max() > 0.01 else np.ones(3)), level
    r, g, b = rgb.T
    safe = np.where(spread > 0, spread, 1)
    hue = 60 * np.where(top == r, ((g - b) / safe) % 6, np.where(top == g, (b - r) / safe + 2, (r - g) / safe + 4))
    bins = np.bincount((hue // 10).astype(int) % 36, weights=spread, minlength=36)
    peak = int(np.argmax(bins + 0.5 * (np.roll(bins, 1) + np.roll(bins, -1)))) * 10 + 5
    near = np.abs((hue - peak + 180) % 360 - 180) <= 30
    weight = spread[near]
    angle = np.radians(hue[near])
    mean_hue = math.degrees(math.atan2((np.sin(angle) * weight).sum(), (np.cos(angle) * weight).sum())) % 360
    saturation = float((spread[near] / np.where(top[near] > 0, top[near], 1) * weight).sum() / weight.sum())
    # The lamp's colours look paler than the screen's: a little stronger.
    return np.array(colorsys.hsv_to_rgb(mean_hue / 360, min(1.0, 1.25 * saturation), 1.0)), level


class Glow:
    """Turns looks at the screen into gentle changes of the lamp."""

    def __init__(self):
        self.tint = self.level = None
        self.at = 0.0
        self.sent, self.sent_at = None, -1e9

    def next(self, pixels, now, settings):
        """The light to send for this look, or None if nothing changed enough."""
        tint, level = colour_of(pixels)
        if self.tint is None:
            self.tint, self.level = tint, level
        else:
            slow = 0.05 + 1.2 * max(0.0, min(1.0, settings.get("screen_smooth", 0.3)))
            # A cut to another scene is followed faster than a slow change.
            jump = max(abs(level - self.level), float(np.abs(tint - self.tint).max()))
            part = 1 - math.exp(-(now - self.at) / (slow / 3 if jump > 0.4 else slow))
            self.tint = self.tint + part * (tint - self.tint)
            self.level = self.level + part * (level - self.level)
        self.at = now
        light = self._light(Style(settings).peak)
        if now - self.sent_at < 2 and not self._differs(light):  # repeated now and then, in case one was lost
            return None
        self.sent, self.sent_at = light, now
        return light

    def _light(self, peak):
        hue, saturation, _ = colorsys.rgb_to_hsv(*self.tint)
        hue *= 360
        brightness = peak * (0.06 + 0.94 * self.level ** 0.7)
        if saturation < 0.18:  # near grey: the lamp's white does this better than its colours
            return Light(v=brightness, white=max(0.0, min(1.0, 0.5 + 3 * float(self.tint[2] - self.tint[0]))), fade=True)
        if hue < 20 or hue > 340:
            saturation = min(saturation, RED_SATURATION)
        return Light(hue, saturation, brightness, fade=True)

    def _differs(self, light):
        old = self.sent
        if old is None or (old.white is None) != (light.white is None):
            return True
        if abs(old.v - light.v) > 0.015:
            return True
        if light.white is not None:
            return abs(old.white - light.white) > 0.05
        return abs((old.h - light.h + 180) % 360 - 180) > 3 or abs(old.s - light.s) > 0.03
