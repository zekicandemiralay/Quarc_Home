import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// The first screen: a power circle in the colour of the light, and a brightness
// row. The three small dots at the bottom lead to the colours, the arrow on the
// right to the vacuum.
class LightView extends WatchUi.View {

    private var _light as Light;
    private var _vacuum as Vacuum or Null = null;  // kept, to remember its state

    function initialize(light as Light) {
        View.initialize();
        _light = light;
    }

    // Middle band = on/off. Below it: left = dimmer, right = brighter.
    function tap(x as Number, y as Number) as Void {
        var w = System.getDeviceSettings().screenWidth;
        var h = System.getDeviceSettings().screenHeight;
        if (y > h * 0.89) {
            openColours();
        } else if (y > h * 0.70) {
            // The number in the middle is not a button.
            if (x < w * 0.40) {
                _light.step(false);
            } else if (x > w * 0.60) {
                _light.step(true);
            }
        } else if (y > h * 0.22) {
            if (x > w * 0.82) {
                openVacuum();
            } else {
                _light.toggle();
            }
        }
    }

    function openVacuum() as Void {
        var vacuum = _vacuum;
        if (vacuum == null) {
            vacuum = new Vacuum();
            _vacuum = vacuum;
        }
        var view = new VacuumView(vacuum, _light);
        WatchUi.pushView(view, new VacuumDelegate(view, vacuum), WatchUi.SLIDE_LEFT);
    }

    function openColours() as Void {
        var view = new ColourView(_light);
        WatchUi.pushView(view, new ColourDelegate(view, _light), WatchUi.SLIDE_UP);
    }

    function onUpdate(dc as Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var cx = w / 2;
        var model = _light.model;
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();

        // Top: a short message, or the device name.
        var message = _light.message();
        dc.setColor(message == null ? Graphics.COLOR_LT_GRAY : Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, h * 0.14, Graphics.FONT_SMALL, message == null ? "Bulb" : message, center);

        // Power circle: the light's own colour when on, grey when off.
        var cy = h * 0.45;
        var shade = Shades.of(model);
        dc.setColor(model.on ? shade : Graphics.COLOR_DK_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, w * 0.15);
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(cx, cy, w * 0.128);
        dc.setColor(model.on ? shade : Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.drawText(cx, cy, Graphics.FONT_MEDIUM, model.have ? (model.on ? "ON" : "OFF") : "...", center);

        // The way to the vacuum.
        var ax = w * 0.91;
        dc.setColor(Graphics.COLOR_LT_GRAY, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(4);
        dc.drawLine(ax - 6, cy - 14, ax + 6, cy);
        dc.drawLine(ax + 6, cy, ax - 6, cy + 14);
        dc.setPenWidth(1);

        // Brightness row: -   NN%   +
        var by = h * 0.78;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(w * 0.18, by, Graphics.FONT_LARGE, "-", center);
        dc.drawText(w * 0.82, by, Graphics.FONT_LARGE, "+", center);
        dc.drawText(cx, by, Graphics.FONT_MEDIUM, model.have ? model.brightness.toString() + "%" : "--", center);

        // The way to the colours.
        var dots = [0xFF3030, 0x30DD50, 0x3070FF] as Array<Number>;
        for (var i = 0; i < 3; i++) {
            dc.setColor(dots[i], Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(cx + (i - 1) * 24, h * 0.93, 7);
        }
    }
}
