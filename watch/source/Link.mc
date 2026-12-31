import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

// Keeps one model and the service in step: asks for the real state while its
// screen is open and sends the queued commands one at a time.
class Link {

    const POLL_MS = 5000;
    const ERROR_MS = 6000;  // how long a failed command stays on screen

    private var _outbox as Outbox;
    private var _prefix as String;  // the service's part for this device
    private var _device as String;  // what to call it on screen
    private var _message as String or Null = "Connecting...";
    private var _failedAt as Number or Null = null;
    private var _polling as Boolean = false;
    private var _askedAt as Number = 0;
    private var _timer as Timer.Timer or Null = null;

    function initialize(outbox as Outbox, prefix as String, device as String) {
        _outbox = outbox;
        _prefix = prefix;
        _device = device;
    }

    function start() as Void {
        if (_timer != null) {
            return;
        }
        var timer = new Timer.Timer();
        timer.start(method(:poll), POLL_MS, true);
        _timer = timer;
        poll();
    }

    function stop() as Void {
        var timer = _timer;
        if (timer != null) {
            timer.stop();
            _timer = null;
        }
    }

    // The line at the top of a screen; null when there is nothing to say.
    function message() as String or Null {
        if (_message != null) {
            return _message;
        }
        return _outbox.busy() ? "..." : null;
    }

    // After a tap has changed the model.
    function act() as Void {
        Buzz.tap();
        _message = null;
        _failedAt = null;
        pump();
        WatchUi.requestUpdate();
    }

    private function pump() as Void {
        var command = _outbox.next();
        if (command != null) {
            Api.post(_prefix + "/" + command.path, command.body, method(:onSent));
        }
    }

    function poll() as Void {
        if (_polling || _outbox.busy()) {
            return;
        }
        if (!System.getDeviceSettings().phoneConnected) {
            _message = "No phone";
            WatchUi.requestUpdate();
            return;
        }
        _polling = true;
        _askedAt = System.getTimer();
        Api.get(_prefix + "/state", method(:onState));
    }

    function onState(code as Number, data as Dictionary or String or Null) as Void {
        _polling = false;
        if (code == 200 && data instanceof Dictionary) {
            _outbox.apply(data, _askedAt);
            var failedAt = _failedAt;
            if (failedAt == null || System.getTimer() - failedAt >= ERROR_MS) {
                _message = null;
            }
        } else {
            _message = Api.describe(code, data, _device);
        }
        WatchUi.requestUpdate();
    }

    function onSent(code as Number, data as Dictionary or String or Null) as Void {
        _outbox.sent(code == 200, System.getTimer());
        if (code == 200) {
            pump();
        } else {
            _message = Api.describe(code, data, _device);
            _failedAt = System.getTimer();
            poll();  // find out what the device is really doing
        }
        WatchUi.requestUpdate();
    }
}
