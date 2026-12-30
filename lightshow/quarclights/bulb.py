"""The bulb, driven over the local network.

A show uses the bulb's "live preview" data point (28): a change is seen about
0.1 s after sending, up to 16 a second are followed, and nothing is stored.
The bulb's own settings stay as the user left them, so ending a show is just
sending those settings again. A bulb that is switched off ignores previews,
so "off" from the watch or the app is respected without any extra work.
"""
import colorsys
import json
import select
import threading
import time
from collections import deque
from dataclasses import dataclass

from . import paths


@dataclass(frozen=True)
class Light:
    """One thing for the bulb to do. Colour (h 0-360, s and v 0-1) when
    `white` is None, else white light at that temperature (0 warm, 1 cool)
    with brightness v. `fade` eases there instead of jumping."""
    h: float = 0.0
    s: float = 1.0
    v: float = 0.0
    white: float | None = None
    fade: bool = False

    def payload(self):
        level = int(round(max(0.0, min(1.0, self.v)) * 1000))
        mode = 1 if self.fade else 0
        if self.white is None:
            return f"{mode}{int(self.h) % 360:04x}{int(round(self.s * 1000)):04x}{level:04x}00000000"
        return f"{mode}000000000000{level:04x}{int(round(self.white * 1000)):04x}"

    def luminance(self):
        """How bright it looks, 0-1 (relative luminance, as in the WCAG)."""
        if self.white is not None:
            return self.v
        rgb = colorsys.hsv_to_rgb((self.h % 360) / 360, self.s, self.v)
        linear = [c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4 for c in rgb]
        return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]


class Guard:
    """Never lets the light get sharply brighter more than `per_second` times
    in any second. Flashing light above three a second can trigger seizures in
    people with photosensitive epilepsy, so this sits last, after all show
    logic."""
    STEP = 0.1  # a rise in luminance this large counts as a flash

    def __init__(self, per_second):
        self.per_second = per_second
        self.rises = deque()
        self.level = 0.0
        self.dropped = 0

    def allows(self, light, now):
        level = light.luminance()
        if level - self.level >= self.STEP:
            while self.rises and now - self.rises[0] >= 1.0:
                self.rises.popleft()
            if len(self.rises) >= int(self.per_second):
                self.dropped += 1
                return False
            self.rises.append(now)
        self.level = level
        return True


class LanBulb:
    def __init__(self, conf=None):
        self.conf = conf or json.loads(paths.BULB.read_text(encoding="utf-8-sig"))
        self._dev = None
        self._lock = threading.Lock()
        self._last_send = 0.0
        self.error = None

    def _device(self, persistent):
        import tinytuya
        c = self.conf
        dev = tinytuya.BulbDevice(c["id"], c["ip"], c["key"], version=c["version"])
        dev.set_socketTimeout(2)
        dev.set_socketRetryLimit(1)
        dev.set_socketPersistent(persistent)
        return dev

    def connect(self):
        """Open the connection ahead of time (the handshake takes ~0.4 s)."""
        with self._lock:
            if self._dev is None:
                self._dev = self._device(True)
                answer = self._dev.status() or {}
                self.error = answer.get("Error")
                if self.error:
                    self._drop()

    def _drop(self):
        if self._dev:
            self._dev.close()
        self._dev = None

    def _drain(self):
        """Throw away the bulb's replies: nothing waits for them, and unread
        they would fill the connection up."""
        sock = self._dev.socket if self._dev else None
        while sock and select.select([sock], [], [], 0)[0]:
            if not sock.recv(65536):
                self._drop()
                return

    def show(self, light):
        self.connect()
        with self._lock:
            if not self._dev:
                return False
            try:
                answer = self._dev.set_value("28", light.payload(), nowait=True)
                self.error = (answer or {}).get("Error")
                if self.error:
                    self._drop()
                    return False
                self._drain()
                self._last_send = time.monotonic()
                return True
            except OSError as error:
                self.error = str(error)
                self._drop()
                return False

    def keep_alive(self, busy=False):
        """A small message when nothing has been said for a while. During a
        show (`busy`) ten a second: the bulb's Wi-Fi then does not doze, and
        late flashes (over 80 ms) drop from about 7 % to under 2 %. Much
        faster than that and the bulb closes the connection."""
        if self._dev and time.monotonic() - self._last_send > (0.1 if busy else 8):
            with self._lock:
                if self._dev:
                    try:
                        self._dev.heartbeat(nowait=True)
                        self._drain()
                    except OSError:
                        self._drop()
                    self._last_send = time.monotonic()

    def read(self):
        """The bulb's stored settings, over a fresh connection (a connection
        with unread replies would answer with old news)."""
        dev = self._device(False)
        answer = dev.status() or {}
        return answer.get("dps")

    def switch(self, on):
        """Really on or off, as the app or the watch would do it."""
        self._device(False).set_value("20", bool(on))

    def release(self):
        """Back to the light the user had chosen. Returns False if unreachable."""
        dps = self.read()
        if not dps:
            return False
        if dps.get("20"):  # switched off stays off
            values = {k: dps[k] for k in ("21", "22", "23", "24") if k in dps}
            self._device(False).set_multiple_values(values)
        return True

    def close(self):
        with self._lock:
            self._drop()


class NullBulb:
    """Stands in when there is no bulb (preview only, and in tests)."""
    error = None

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.sent = []      # (time, Light)
        self.released = []  # times

    def connect(self):
        pass

    def show(self, light):
        self.sent.append((self.clock(), light))
        return True

    def keep_alive(self, busy=False):
        pass

    def release(self):
        self.released.append(self.clock())
        return True

    def close(self):
        pass
