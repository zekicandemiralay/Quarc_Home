import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// The vacuum's screen: what it is doing, Start/Stop and Dock, and the suction.
// The water row is there only while a water box is fitted.
class VacuumView extends WatchUi.View {

    const SUCTION = ["Silent", "Basic", "Strong", "Full"];
    const WATER = ["Low", "Medium", "High"];

    private var _vacuum as Vacuum;
    private var _light as Light;

    function initialize(vacuum as Vacuum, light as Light) {
        View.initialize();
        _vacuum = vacuum;
        _light = light;
    }

    // Only the screen in front asks the service for its device.
    function onShow() as Void {
        _light.stop();
        _vacuum.start();
    }

    function onHide() as Void {
        _vacuum.stop();
        _light.start();
    }

    // Middle: left = start/stop, right = dock. Below: suction, then water.
    function tap(x as Number, y as Number) as Void {
        var w = System.getDeviceSettings().screenWidth;
        var h = System.getDeviceSettings().screenHeight;
        if (y > h * 0.86 && _vacuum.model.waterBox) {
            _vacuum.nextWater();
        } else if (y > h * 0.72) {
            _vacuum.nextSuction();
        } else if (y > h * 0.40) {
            if (x < w / 2) {
                _vacuum.startStop();
            } else {
                _vacuum.dock();
            }
        }
    }

    private function words(model as VacuumModel) as String {
        if (!model.have) { return "..."; }
        if (model.state.equals("cleaning")) { return "Cleaning"; }
        if (model.state.equals("returning")) { return "Going home"; }
        if (model.state.equals("charging")) { return "On the dock"; }
        if (model.state.equals("paused")) { return "Paused"; }
        if (model.state.equals("error")) { return "Error " + model.fault; }
        return "Stopped";
    }

    function onUpdate(dc as Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var model = _vacuum.model;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();

        var message = _vacuum.message();
        dc.setColor(message == null ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.11, Graphics.FONT_SMALL, message == null ? "Vacuum" : message, center);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.23, Graphics.FONT_MEDIUM, words(model), center);

        // Battery, and a worn part beside it.
        var worn = model.worn;
        var line = model.have ? "Battery " + model.battery + "%" : "";
        if (worn != null) {
            line = model.battery + "%  " + worn;
        }
        dc.setColor(worn == null ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_ORANGE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.34, Graphics.FONT_XTINY, line, center);

        button(dc, w * 0.29, h * 0.56, model.moving() ? "Stop" : "Start",
            model.moving() ? 0xFF7700 : 0x22DD44);
        button(dc, w * 0.71, h * 0.56, "Dock", 0x5599FF);

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        if (model.have) {
            dc.drawText(cx, h * 0.79, Graphics.FONT_SMALL, "Suction: " + SUCTION[model.suction % 4], center);
            if (model.waterBox) {
                dc.drawText(cx, h * 0.91, Graphics.FONT_XTINY, "Water: " + WATER[(model.water + 2) % 3], center);
            }
        }
    }

    private function button(dc as Dc, x as Numeric, y as Numeric, label as String, shade as Number) as Void {
        var radius = dc.getWidth() * 0.15;
        dc.setColor(shade, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x, y, radius);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(x, y, radius - 5);
        dc.setColor(shade, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, y, Graphics.FONT_SMALL, label,
            Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }
}

// The top button starts and stops. Back and swiping right return to the bulb.
class VacuumDelegate extends WatchUi.BehaviorDelegate {

    private var _view as VacuumView;
    private var _vacuum as Vacuum;

    function initialize(view as VacuumView, vacuum as Vacuum) {
        BehaviorDelegate.initialize();
        _view = view;
        _vacuum = vacuum;
    }

    function onTap(event as ClickEvent) as Boolean {
        var at = event.getCoordinates();
        _view.tap(at[0], at[1]);
        return true;
    }

    function onKey(event as KeyEvent) as Boolean {
        if (event.getKey() == WatchUi.KEY_ENTER) {
            _vacuum.startStop();
            return true;
        }
        return false;
    }
}
