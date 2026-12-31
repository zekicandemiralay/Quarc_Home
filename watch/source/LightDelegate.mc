import Toybox.Lang;
import Toybox.WatchUi;

// Input for the first screen. A tap arrives in onTap with its position; the top
// button (ENTER) toggles; swiping up opens the colours, swiping left the vacuum.
class LightDelegate extends WatchUi.BehaviorDelegate {

    private var _view as LightView;
    private var _light as Light;

    function initialize(view as LightView, light as Light) {
        BehaviorDelegate.initialize();
        _view = view;
        _light = light;
    }

    function onTap(event as ClickEvent) as Boolean {
        var at = event.getCoordinates();
        _view.tap(at[0], at[1]);
        return true;
    }

    function onKey(event as KeyEvent) as Boolean {
        if (event.getKey() == WatchUi.KEY_ENTER) {
            _light.toggle();
            return true;
        }
        return false;
    }

    function onSwipe(event as SwipeEvent) as Boolean {
        if (event.getDirection() == WatchUi.SWIPE_LEFT) {
            _view.openVacuum();
            return true;
        }
        return false;
    }

    function onNextPage() as Boolean {
        _view.openColours();
        return true;
    }
}
