import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// One screen for the bulb: a power circle (on/off) and a brightness row. It
// asks the service for the real state every few seconds while it is open.
class LightView extends WatchUi.View {

    private var _on = false;
    private var _brightness = 0;
    private var _have = false;              // got state at least once?
    private var _status = "Connecting...";  // short line at the top, or ""
    private var _hold = 0;                  // polls to keep a message on screen
    private var _busy = false;
    private var _timer = null;

    function initialize() {
        View.initialize();
    }

    function onShow() as Void {
        _timer = new Timer.Timer();
        _timer.start(method(:poll), 5000, true);
        poll();
    }

    function onHide() as Void {
        if (_timer != null) {
            _timer.stop();
            _timer = null;
        }
    }

    // ── State ───────────────────────────────────────────────────────────────

    function poll() as Void {
        if (_busy) {
            return;
        }
        if (!System.getDeviceSettings().phoneConnected) {
            _status = "No phone";
            WatchUi.requestUpdate();
            return;
        }
        _busy = true;
        Api.get("state", method(:onState));
    }

    function onState(code as Number, data as Dictionary or String or Null) as Void {
        _busy = false;
        if (code == 200 && data instanceof Dictionary) {
            _on = data["on"] == true;
            if (data["brightness"] != null) {
                _brightness = data["brightness"];
            }
            _have = true;
            if (_hold > 0) {
                _hold -= 1;
            } else {
                _status = "";
            }
        } else {
            _status = Api.describe(code);
            _hold = 1;
        }
        WatchUi.requestUpdate();
    }

    // ── Commands ────────────────────────────────────────────────────────────

    function toggle() as Void {
        if (!_have || _busy) {
            return;
        }
        send(_on ? "off" : "on", null);
    }

    function dim() as Void {
        if (_have) {
            setBrightness(clamp(_brightness - 10));
        }
    }

    function brighten() as Void {
        if (_have) {
            setBrightness(clamp(_brightness + 10));
        }
    }

    private function setBrightness(pct) as Void {
        _brightness = pct;
        _on = true;  // the service turns the bulb on when it sets brightness
        send("brightness", { "value" => pct });
    }

    private function clamp(v) {
        return v < 0 ? 0 : (v > 100 ? 100 : v);
    }

    private function send(path, body) as Void {
        if (_busy) {
            return;
        }
        _busy = true;
        _status = "...";
        _hold = 0;
        Api.post(path, body, method(:onDone));
        WatchUi.requestUpdate();
    }

    function onDone(code as Number, data as Dictionary or String or Null) as Void {
        _busy = false;
        if (code == 200) {
            _status = "";
            poll(); // read back the real state
        } else {
            _status = Api.describe(code);
            _hold = 2;
        }
        WatchUi.requestUpdate();
    }

    // ── Input ───────────────────────────────────────────────────────────────

    // Middle band = on/off. Bottom band: left = dimmer, right = brighter.
    function tap(x, y) as Void {
        var w = System.getDeviceSettings().screenWidth;
        var h = System.getDeviceSettings().screenHeight;
        if (y > h * 0.70) {
            if (x < w * 0.5) { dim(); } else { brighten(); }
        } else if (y > h * 0.22) {
            toggle();
        }
    }

    // ── Screen ──────────────────────────────────────────────────────────────

    function onUpdate(dc as Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();

        // Top: a short message, or the device name.
        var top = _status.equals("") ? "Bulb" : _status;
        dc.setColor(_status.equals("") ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.14, Graphics.FONT_SMALL, top,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Power circle: green when on, grey when off.
        var cy = h * 0.45;
        var r = 62;
        dc.setColor(_on ? Graphics.COLOR_GREEN : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, r);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, r - 9);
        dc.setColor(_on ? Graphics.COLOR_GREEN : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        var label = _have ? (_on ? "ON" : "OFF") : "...";
        dc.drawText(cx, cy, Graphics.FONT_MEDIUM, label,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);

        // Brightness row: -   NN%   +
        var by = h * 0.80;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(w * 0.18, by, Graphics.FONT_LARGE, "-",
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(w * 0.82, by, Graphics.FONT_LARGE, "+",
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        dc.drawText(cx, by, Graphics.FONT_MEDIUM, _have ? _brightness.toString() + "%" : "--",
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}
