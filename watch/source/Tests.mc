import Toybox.Lang;
import Toybox.Test;

// Checks on Model, run with: .\watch\build.ps1 -Test
// They are left out of normal builds.

(:debug)
function state(on as Boolean, brightness as Number) as Dictionary {
    return { "on" => on, "brightness" => brightness, "mode" => "white", "temp" => 50, "hue" => 0 };
}

// A model that has heard from the service: on, at the given brightness.
(:debug)
function ready(brightness as Number) as Model {
    var model = new Model();
    model.apply(state(true, brightness), 0);
    return model;
}

(:debug)
function path(command as Command or Null) as String {
    return command == null ? "nothing" : command.path;
}

(:test)
function quickTapsAreNotLost(logger as Test.Logger) as Boolean {
    var model = ready(100);
    model.step(false);
    Test.assertEqual(path(model.next()), "brightness");
    // Four more taps while that one is on its way.
    for (var i = 0; i < 4; i++) {
        model.step(false);
    }
    Test.assertEqual(model.brightness, 50);
    Test.assertEqual(path(model.next()), "nothing");
    model.sent(true, 1000);
    var last = model.next() as Command;
    Test.assertEqual((last.body as Dictionary)["value"] as Number, 50);
    // The ones in between were merged into it.
    model.sent(true, 1100);
    Test.assertEqual(path(model.next()), "nothing");
    return true;
}

(:test)
function oldAnswersDoNotUndoATap(logger as Test.Logger) as Boolean {
    var model = ready(100);
    model.toggle();
    Test.assert(!model.apply(state(true, 100), 500));   // still waiting to be sent
    model.next();
    model.sent(true, 1000);
    Test.assert(!model.apply(state(true, 100), 900));   // asked before it got through
    Test.assert(!model.apply(state(true, 100), 2000));  // the cloud may still lag
    Test.assert(!model.on);
    Test.assert(model.apply(state(true, 100), 4500));   // e.g. the Smart app turned it on
    Test.assert(model.on);
    return true;
}

(:test)
function aFailedCommandDropsTheRest(logger as Test.Logger) as Boolean {
    var model = ready(50);
    model.toggle();
    model.next();
    model.step(true);
    model.sent(false, 1000);
    Test.assertEqual(path(model.next()), "nothing");
    Test.assert(model.apply(state(true, 50), 1000));    // put right at once
    return true;
}

(:test)
function theLastTapDecides(logger as Test.Logger) as Boolean {
    var model = ready(50);
    model.setColour(0);
    model.next();
    model.toggle();          // off
    model.step(true);        // brightness, which also turns on
    model.toggle();          // off again
    model.sent(true, 1000);
    Test.assertEqual(path(model.next()), "brightness");
    model.sent(true, 1100);
    Test.assertEqual(path(model.next()), "off");
    Test.assert(!model.on);
    return true;
}

(:test)
function brightnessStepsStayWithinOneAndHundred(logger as Test.Logger) as Boolean {
    var cases = [[100, false, 90], [53, false, 50], [11, false, 10], [10, false, 1], [1, false, 1],
        [1, true, 10], [53, true, 60], [90, true, 100], [100, true, 100]] as Array<Array>;
    for (var i = 0; i < cases.size(); i++) {
        var model = ready(cases[i][0] as Number);
        model.step(cases[i][1] as Boolean);
        Test.assertEqual(model.brightness, cases[i][2] as Number);
    }
    return true;
}

(:debug)
function robot(state as String) as VacuumModel {
    var model = new VacuumModel();
    model.apply({ "state" => state, "battery" => 98, "suction" => 1, "water" => 2,
        "waterBox" => false, "brushes" => [38, 8], "filter" => 79 }, 0);
    return model;
}

(:test)
function theOneButtonStartsOrStops(logger as Test.Logger) as Boolean {
    var model = robot("charging");
    model.startStop();
    Test.assertEqual(model.state, "cleaning");
    Test.assertEqual(path(model.next()), "start");
    model.sent(true, 1000);
    model.startStop();
    Test.assertEqual(path(model.next()), "stop");
    // Going home also counts as moving.
    Test.assert(robot("returning").moving());
    return true;
}

(:test)
function theLatestOfStartAndDockWins(logger as Test.Logger) as Boolean {
    var model = robot("idle");
    model.startStop();
    model.next();
    model.startStop();   // stop, waiting
    model.dock();        // replaces it
    model.sent(true, 1000);
    Test.assertEqual(path(model.next()), "dock");
    model.sent(true, 1100);
    Test.assertEqual(path(model.next()), "nothing");
    // The cloud may still say the old thing for a few seconds.
    Test.assert(!model.apply({ "state" => "idle" }, 5000));
    Test.assert(model.apply({ "state" => "returning" }, 7000));
    return true;
}

(:test)
function suctionAndWaterGoRound(logger as Test.Logger) as Boolean {
    var model = robot("idle");
    var want = [2, 3, 0] as Array<Number>;
    for (var i = 0; i < want.size(); i++) {
        model.nextSuction();
        Test.assertEqual(model.suction, want[i]);
    }
    model.nextWater();
    Test.assertEqual(model.water, 3);
    model.nextWater();
    Test.assertEqual(model.water, 1);
    return true;
}

(:test)
function aWornPartIsNamed(logger as Test.Logger) as Boolean {
    Test.assertEqual(robot("idle").worn as String, "Brush 8%");
    var model = new VacuumModel();
    model.apply({ "state" => "idle", "brushes" => [38, 60], "filter" => 5 }, 0);
    Test.assertEqual(model.worn as String, "Filter 5%");
    model.apply({ "state" => "idle", "brushes" => [38, 60], "filter" => 79 }, 0);
    Test.assert(model.worn == null);
    return true;
}
