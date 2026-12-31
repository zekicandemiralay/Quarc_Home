import Toybox.Lang;

// The bulb's taps, for the first screen and the colours. Ignored until the first
// answer: there is nothing to change from yet.
class Light extends Link {

    var model as Model;

    function initialize() {
        var bulb = new Model();
        Link.initialize(bulb, "home", "Bulb");
        model = bulb;
    }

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
}
