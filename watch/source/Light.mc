import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// Keeps the model and the service in step: asks for the real state while the
// app is open and sends the queued commands one at a time. Both screens use it.
class Light {

    const POLL_MS = 5000;
    const ERROR_MS = 6000;  // how long a failed command stays on screen

    var model as Model = new Model();

    private var _message as String or Null = "Connecting...";
    private var _failedAt as Number or Null = null;
    private var _polling as Boolean = false;
    private var _askedAt as Number = 0;
    private var _timer as Timer.Timer or Null = null;

    function start() as Void {
        var timer = new Timer.Timer();
        timer.start(method(:poll), POLL_MS, true);
        _timer = timer;
        poll();
    }

    function stop() as Void {
        var timer = _timer;
        if (timer != null) {
            timer.stop();
        }
    }

    // The line at the top of a screen; null when there is nothing to say.
    function message() as String or Null {
        if (_message != null) {
            return _message;
        }
        return model.busy() ? "..." : null;
    }

    // ── Taps ────────────────────────────────────────────────────────────────
    // Ignored until the first answer: there is nothing to change from yet.

    function toggle() as Void {
        if (model.have) {
            model.toggle();
            act();
        }
    }

    function step(up as Boolean) as Void {
        if (model.have) {
            model.step(up);
            act();
        }
    }

    function setWhite(temp as Number) as Void {
        if (model.have) {
            model.setWhite(temp);
            act();
        }
    }

    function setColour(hue as Number) as Void {
        if (model.have) {
            model.setColour(hue);
            act();
        }
    }

    private function act() as Void {
        Buzz.tap();
        _message = null;
        _failedAt = null;
        pump();
        WatchUi.requestUpdate();
    }

    // ── Requests ────────────────────────────────────────────────────────────

    private function pump() as Void {
        var command = model.next();
        if (command != null) {
            Api.post(command.path, command.body, method(:onSent));
        }
    }

    function poll() as Void {
        if (_polling || model.busy()) {
            return;
        }
        if (!System.getDeviceSettings().phoneConnected) {
            _message = "No phone";
            WatchUi.requestUpdate();
            return;
        }
        _polling = true;
        _askedAt = System.getTimer();
        Api.get("state", method(:onState));
    }

    function onState(code as Number, data as Dictionary or String or Null) as Void {
        _polling = false;
        if (code == 200 && data instanceof Dictionary) {
            model.apply(data, _askedAt);
            var failedAt = _failedAt;
            if (failedAt == null || System.getTimer() - failedAt >= ERROR_MS) {
                _message = null;
            }
        } else {
            _message = Api.describe(code, data);
        }
        WatchUi.requestUpdate();
    }

    function onSent(code as Number, data as Dictionary or String or Null) as Void {
        model.sent(code == 200, System.getTimer());
        if (code == 200) {
            pump();
        } else {
            _message = Api.describe(code, data);
            _failedAt = System.getTimer();
            poll();  // find out what the bulb is really doing
        }
        WatchUi.requestUpdate();
    }
}
