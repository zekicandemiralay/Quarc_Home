import Toybox.WatchUi;

// Input for the light screen. A screen tap arrives in onTap with its position;
// the top button (ENTER) toggles on/off.
class LightDelegate extends WatchUi.BehaviorDelegate {

    private var _view;

    function initialize(view) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onTap(event) {
        var at = event.getCoordinates();
        _view.tap(at[0], at[1]);
        return true;
    }

    function onKey(event) {
        if (event.getKey() == WatchUi.KEY_ENTER) {
            _view.toggle();
            return true;
        }
        return false;
    }
}
