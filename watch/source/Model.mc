import Toybox.Lang;

// What the app believes about the bulb.
class Model extends Outbox {

    var have as Boolean = false;    // got the state at least once
    var on as Boolean = false;
    var brightness as Number = 0;   // 0..100
    var colour as Boolean = false;  // false: white light
    var temp as Number = 50;        // white: 0 warm .. 100 cool
    var hue as Number = 0;          // colour: 0..359

    function initialize() {
        Outbox.initialize(3000);
    }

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

    function apply(data as Dictionary, askedAt as Number) as Boolean {
        if (!fresh(askedAt)) {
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
}
