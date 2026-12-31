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
    logic. A flash is a rise from where the light had got down to, however many
    small steps it comes in, and the next one only counts after a fall."""
    STEP = 0.1  # a rise or fall in luminance this large counts

    def __init__(self, per_second):
        self.per_second = per_second
        self.rises = deque()
        self.up = False    # since the last flash, not yet come down
        self.level = 0.0   # the furthest it has been: highest while up, lowest after
        self.dropped = 0

    def allows(self, light, now):
        level = light.luminance()
        if self.up:
            self.level = max(self.level, level)
            if self.level - level >= self.STEP:
                self.up, self.level = False, level
            return True
        if level - self.level >= self.STEP:
            while self.rises and now - self.rises[0] >= 1.0:
                self.rises.popleft()
            if len(self.rises) >= int(self.per_second):
                self.dropped += 1
                return False
            self.rises.append(now)
            self.up, self.level = True, level
        else:
            self.level = min(self.level, level)
        return True


RETRY_AT_MOST = 3.0  # seconds between attempts while a show wants the bulb


class LanBulb:
    """Nothing here makes the show wait: a bulb that cannot be reached (lamp
    off at the wall, Wi-Fi gone) is retried in the background and its flashes
    are dropped meanwhile."""
    # It answers within 0.35 s. Not for this long: its Wi-Fi is stuck, and changes
    # sent now would all arrive together later, off the beat.
    STUCK = 0.7
    SILENT_TOO_LONG = 3.0  # and this much means gone

    def __init__(self, conf=None):
        self.conf = conf or json.loads(paths.BULB.read_text(encoding="utf-8-sig"))
        self._own_file = conf is None  # only then may a new address be saved
        self._dev = None
        self._lock = threading.Lock()
        self._connecting = None
        self._next_try = 0.0
        self._failures = 0
        self._last_send = 0.0
        self._asked = None  # when the oldest message with no answer since was sent
        self.error = None

    def _device(self, persistent):
        import tinytuya
        c = self.conf
        dev = tinytuya.BulbDevice(c["id"], c["ip"], c["key"], version=c["version"])
        dev.set_socketTimeout(2)
        dev.set_socketRetryLimit(1)
        dev.set_socketPersistent(persistent)
        return dev

    # --- connecting, on a thread of its own ---

    def connect(self, wait=True):
        """Open the connection (the handshake takes ~0.4 s). With wait=False it
        only gets one going and returns at once."""
        if self._dev:
            return True
        thread = self._connecting
        if not (thread and thread.is_alive()):
            if not wait and time.monotonic() < self._next_try:
                return False
            thread = self._connecting = threading.Thread(target=self._open, daemon=True)
            thread.start()
        if wait:
            thread.join(30)
        return self._dev is not None

    def _open(self):
        try:
            dev = self._device(True)
            answer = dev.status() or {}
            error = answer.get("Error")
        except OSError as problem:
            dev, error = None, str(problem)
        if not error:
            with self._lock:
                self._dev, self.error, self._failures = dev, None, 0
                self._asked = None
            return
        if dev:
            dev.close()
        self.error = error
        self._failures += 1
        # A dropout lasts some 20 s: try often, so little is added to it.
        self._next_try = time.monotonic() + min(RETRY_AT_MOST, 2.0 ** self._failures)
        if self._failures % 8 == 0:
            self._look_for_it()

    def _look_for_it(self):
        """The router may have given the bulb a new address."""
        import tinytuya
        try:
            ip = (tinytuya.find_device(self.conf["id"]) or {}).get("ip")
        except OSError:
            return
        if ip and ip != self.conf["ip"]:
            self.conf["ip"] = ip
            self._next_try = 0.0
            if self._own_file:
                paths.BULB.write_text(json.dumps(self.conf), encoding="utf-8")

    # --- sending ---

    def _drop(self, why=None):
        if self._dev:
            self._dev.close()
        self._dev = None
        if why:
            self.error = why

    def _drain(self):
        """Throw away the bulb's replies: nothing waits for them, and unread
        they would fill the connection up. Also notices a closed connection."""
        sock = self._dev.socket if self._dev else None
        if self._dev and not sock:  # sending now would reconnect, and wait
            self._drop("connection lost")
        while sock and select.select([sock], [], [], 0)[0]:
            if not sock.recv(65536):
                self._drop("the bulb closed the connection")
                return
            self._asked = None

    def _unanswered(self):
        """Seconds the bulb has left messages without any answer. Some changes
        never get one, so a time in which nothing was asked does not count."""
        now = time.monotonic()
        return 0.0 if self._asked is None or now - self._last_send > 1 else now - self._asked

    def _send(self, message, change=False):
        """message(dev) under the lock. True if it went out."""
        with self._lock:
            try:
                self._drain()
                if not self._dev or (change and self._unanswered() > self.STUCK):
                    return False
                answer = message(self._dev)
                if answer and answer.get("Error"):
                    self._drop(answer["Error"])
                    return False
                now = time.monotonic()
                if not self._unanswered():
                    self._asked = now
                self._last_send = now
                return True
            except OSError as error:
                self._drop(str(error))
                return False

    def show(self, light):
        if not self._dev:
            self.connect(wait=False)
            return False
        return self._send(lambda dev: dev.set_value("28", light.payload(), nowait=True), change=True)

    def keep_alive(self, busy=False):
        """A small message when nothing has been said for a while. During a
        show (`busy`) ten a second: the bulb's Wi-Fi then does not doze, and
        late flashes (over 80 ms) drop from about 7 % to under 2 %. Much
        faster than that and the bulb closes the connection."""
        now = time.monotonic()
        if not self._dev:
            if busy:
                self.connect(wait=False)
            return
        if busy and self._unanswered() > self.SILENT_TOO_LONG:
            with self._lock:
                try:
                    self._drain()  # after a quiet spell an answer may be waiting
                    if self._unanswered() > self.SILENT_TOO_LONG:
                        self._drop("the bulb stopped answering")
                except OSError as error:
                    self._drop(str(error))
            return
        if now - self._last_send > (0.1 if busy else 8):
            self._send(lambda dev: dev.heartbeat(nowait=True))

    # --- the bulb's own settings, over connections of their own ---

    def read(self):
        """The bulb's stored settings (a connection with unread replies would
        answer with old news, so a fresh one)."""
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

    def connect(self, wait=True):
        return True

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
