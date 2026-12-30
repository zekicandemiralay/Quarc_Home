import Toybox.Lang;

// What the app believes about the bulb, and the commands still to be sent. No
// network or screen in here, so it can be unit tested (Tests.mc).
//
// A tap changes the belief at once and queues a command. While commands are on
// their way the server's answers are out of date, so they are ignored.
class Model {

    // After a command the cloud may go on reporting the old state for a moment.
    const SETTLE_MS = 3000;

    var have as Boolean = false;    // got the state at least once
    var on as Boolean = false;
    var brightness as Number = 0;   // 0..100
    var colour as Boolean = false;  // false: white light
    var temp as Number = 50;        // white: 0 warm .. 100 cool
    var hue as Number = 0;          // colour: 0..359

    private var _queue as Array<Command> = [] as Array<Command>;
    private var _sending as Command or Null = null;
    private var _sentAt as Number or Null = null;  // when the last command got through

    function toggle() as Void {
        on = !on;
        add(new Command("power", on ? "on" : "off", null));
    }

    // One tap on - or +: to the next multiple of ten, and never down to 0.
    function step(up as Boolean) as Void {
        var next = up ? (brightness / 10 + 1) * 10 : ((brightness + 9) / 10 - 1) * 10;
        brightness = next > 100 ? 100 : (next < 1 ? 1 : next);
        on = true;  // the service turns the bulb on when it sets brightness
        add(new Command("level", "brightness", { "value" => brightness }));
    }

    function setWhite(value as Number) as Void {
        colour = false;
        temp = value;
        on = true;
        add(new Command("light", "white", { "temp" => value }));
    }

    function setColour(value as Number) as Void {
        colour = true;
        hue = value;
        on = true;
        add(new Command("light", "colour", { "hue" => value }));
    }

    // A newer command of the same kind replaces a waiting one, and goes last so
    // that the latest tap decides how the bulb ends up.
    private function add(command as Command) as Void {
        var kept = [] as Array<Command>;
        for (var i = 0; i < _queue.size(); i++) {
            if (!_queue[i].kind.equals(command.kind)) {
                kept.add(_queue[i]);
            }
        }
        kept.add(command);
        _queue = kept;
    }

    // The command to send now, or null if there is none or one is on its way.
    function next() as Command or Null {
        if (_sending != null || _queue.size() == 0) {
            return null;
        }
        var command = _queue[0];
        _queue = _queue.slice(1, null);
        _sending = command;
        return command;
    }

    // The answer to the command that next() gave out, at time `now`.
    function sent(ok as Boolean, now as Number) as Void {
        _sending = null;
        if (ok) {
            _sentAt = now;
        } else {
            // Drop the rest, and let the next answer put the screen right.
            _queue = [] as Array<Command>;
            _sentAt = null;
        }
    }

    function busy() as Boolean {
        return _sending != null || _queue.size() > 0;
    }

    // A state answer to a request made at `askedAt`. False if it was ignored.
    function apply(data as Dictionary, askedAt as Number) as Boolean {
        var sentAt = _sentAt;
        if (busy() || (sentAt != null && askedAt - sentAt < SETTLE_MS)) {
            return false;
        }
        have = true;
        var power = data["on"];
        var mode = data["mode"];
        on = power instanceof Boolean ? power as Boolean : false;
        brightness = number(data, "brightness", brightness);
        colour = mode instanceof String ? mode.equals("colour") as Boolean : false;
        temp = number(data, "temp", temp);
        hue = number(data, "hue", hue);
        return true;
    }

    private function number(data as Dictionary, key as String, otherwise as Number) as Number {
        var value = data[key];
        return value instanceof Number ? value : otherwise;
    }
}

// One request to the service. `kind` says which waiting commands it replaces.
class Command {
    var kind as String;
    var path as String;
    var body as Dictionary<Object, Object> or Null;

    function initialize(kind_ as String, path_ as String, body_ as Dictionary<Object, Object> or Null) {
        kind = kind_;
        path = path_;
        body = body_;
    }
}
