import Toybox.Lang;

// What the app believes about the vacuum.
class VacuumModel extends Outbox {

    // Below this much life left, a brush or the filter is worth a word.
    const WORN = 10;

    var have as Boolean = false;
    var state as String = "";       // cleaning, returning, charging, idle, paused, error
    var battery as Number = 0;
    var fault as Number = 0;
    var suction as Number = 1;      // 0 silent .. 3 full
    var water as Number = 2;        // 1 low .. 3 high
    var waterBox as Boolean = false;
    var worn as String or Null = null;  // e.g. "Brush 8%"

    function initialize() {
        Outbox.initialize(5000);    // it takes a few seconds to get going
    }

    // Driving, whether to clean or to get home.
    function moving() as Boolean {
        return state.equals("cleaning") || state.equals("returning");
    }

    function startStop() as Void {
        var stop = moving();
        state = stop ? "idle" : "cleaning";
        add(new Command("drive", stop ? "stop" : "start", null));
    }

    function dock() as Void {
        state = "returning";
        add(new Command("drive", "dock", null));
    }

    function nextSuction() as Void {
        suction = (suction + 1) % 4;
        add(new Command("suction", "suction", { "value" => suction }));
    }

    function nextWater() as Void {
        water = water % 3 + 1;
        add(new Command("water", "water", { "value" => water }));
    }

    function apply(data as Dictionary, askedAt as Number) as Boolean {
        if (!fresh(askedAt)) {
            return false;
        }
        have = true;
        var what = data["state"];
        state = what instanceof String ? what : "unknown";
        battery = number(data, "battery", battery);
        fault = number(data, "fault", 0);
        suction = number(data, "suction", suction);
        water = number(data, "water", water);
        var box = data["waterBox"];
        waterBox = box instanceof Boolean ? box as Boolean : false;

        worn = null;
        var lowest = WORN + 1;
        var brushes = data["brushes"];
        if (brushes instanceof Array) {
            for (var i = 0; i < brushes.size(); i++) {
                var left = brushes[i];
                if (left instanceof Number && left < lowest) {
                    lowest = left;
                    worn = "Brush " + left + "%";
                }
            }
        }
        var filter = data["filter"];
        if (filter instanceof Number && filter < lowest) {
            worn = "Filter " + filter + "%";
        }
        return true;
    }
}
