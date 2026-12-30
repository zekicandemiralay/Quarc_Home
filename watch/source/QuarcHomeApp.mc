import Toybox.Application;
import Toybox.Lang;

// Entry point. manifest.xml names this class; the watch creates it and asks it
// for the first screen (a View that draws + a Delegate that handles input).
class QuarcHomeApp extends Application.AppBase {

    private var _light as Light or Null = null;

    function initialize() {
        AppBase.initialize();
    }

    // onStop also runs for the glance, where there is no Light.
    (:typecheck(disableGlanceCheck))
    function onStop(state as Dictionary or Null) as Void {
        var light = _light;
        if (light != null) {
            light.stop();
        }
    }

    (:glance)
    function getGlanceView() {
        return [new HomeGlance()];
    }

    // Only the full app comes through here, so the glance never starts polling.
    (:typecheck(disableGlanceCheck))
    function getInitialView() {
        var light = new Light();
        _light = light;
        var view = new LightView(light);
        light.start();
        return [view, new LightDelegate(view, light)];
    }
}
