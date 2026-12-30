import Toybox.Application;

// Entry point. manifest.xml names this class; the watch creates it and asks it
// for the first screen (a View that draws + a Delegate that handles input).
class QuarcHomeApp extends Application.AppBase {

    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() {
        var view = new LightView();
        return [view, new LightDelegate(view)];
    }
}
