import Toybox.Graphics;
import Toybox.WatchUi;

// The strip in the list you get by swiping up from the watch face. Tapping it
// opens the app. Glances run in little memory, hence the annotation: only what
// is marked (:glance) is loaded.
(:glance)
class HomeGlance extends WatchUi.GlanceView {

    function initialize() {
        GlanceView.initialize();
    }

    function onUpdate(dc as Dc) as Void {
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(0, dc.getHeight() / 2, Graphics.FONT_GLANCE, "Quarc Home",
            Graphics.TEXT_JUSTIFY_LEFT | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}
