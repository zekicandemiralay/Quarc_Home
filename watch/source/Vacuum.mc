import Toybox.Lang;

// The vacuum's taps. Ignored until the first answer, like the bulb's.
class Vacuum extends Link {

    var model as VacuumModel;

    function initialize() {
        var robot = new VacuumModel();
        Link.initialize(robot, "vacuum", "Vacuum");
        model = robot;
    }

    function startStop() as Void {
        if (model.have) {
            model.startStop();
            act();
        }
    }

    function dock() as Void {
        if (model.have) {
            model.dock();
            act();
        }
    }

    function nextSuction() as Void {
        if (model.have) {
            model.nextSuction();
            act();
        }
    }

    function nextWater() as Void {
        if (model.have) {
            model.nextWater();
            act();
        }
    }
}
