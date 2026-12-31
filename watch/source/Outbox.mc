import Toybox.Lang;

// The commands still to be sent to one device. A tap changes what a model
// believes at once and queues a command; while commands are on their way the
// server's answers are out of date, so they are not believed. No network or
// screen in here, so the models can be unit tested (Tests.mc).
class Outbox {

    // After a command the cloud may go on reporting the old state for a moment.
    private var _settleMs as Number;
    private var _queue as Array<Command> = [] as Array<Command>;
    private var _sending as Command or Null = null;
    private var _sentAt as Number or Null = null;  // when the last command got through

    function initialize(settleMs as Number) {
        _settleMs = settleMs;
    }

    // A newer command of the same kind replaces a waiting one, and goes last so
    // that the latest tap decides how the device ends up.
    function add(command as Command) as Void {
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

    // Whether the answer to a request made at `askedAt` can be believed.
    function fresh(askedAt as Number) as Boolean {
        var sentAt = _sentAt;
        return !busy() && (sentAt == null || askedAt - sentAt >= _settleMs);
    }

    // Each model takes in a state answer here. False if it was not believed.
    function apply(data as Dictionary, askedAt as Number) as Boolean {
        return false;
    }

    function number(data as Dictionary, key as String, otherwise as Number) as Number {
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
