import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.WatchUi;

// How the light's colour looks on the watch screen.
module Shades {

    const WARM = 0xFFCC80;  // pale, to stand apart from the orange
    const NEUTRAL = 0xFFF6EA;
    const COOL = 0xCCDDFF;

    function of(model as Model) as Number {
        if (model.colour) {
            return ofHue(model.hue);
        }
        return model.temp < 34 ? WARM : (model.temp < 67 ? NEUTRAL : COOL);
    }

    // Full-strength RGB for a hue of 0..359.
    function ofHue(hue as Number) as Number {
        var x = 255 * (60 - ((hue % 120) - 60).abs()) / 60;
        var parts = [[255, x, 0], [x, 255, 0], [0, 255, x], [0, x, 255], [x, 0, 255], [255, 0, x]]
            as Array<Array<Number>>;
        var rgb = parts[(hue / 60) % 6];
        return (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
    }
}

// The second screen: three whites on top, six colours below, in a 3 x 3 grid.
class ColourView extends WatchUi.View {

    // Row by row. The first three are white temperatures, the rest hues.
    const WHITES = 3;
    const VALUES = [0, 50, 100, 0, 30, 120, 240, 275, 330];
    const SHADES = [Shades.WARM, Shades.NEUTRAL, Shades.COOL,
        0xFF2020, 0xFF7700, 0x22DD44, 0x2266FF, 0x8833FF, 0xFF3399];

    private var _light as Light;

    function initialize(light as Light) {
        View.initialize();
        _light = light;
    }

    function tap(x as Number, y as Number) as Void {
        var w = System.getDeviceSettings().screenWidth;
        var h = System.getDeviceSettings().screenHeight;
        // Cells are a quarter of the screen, centred on 1/4, 1/2 and 3/4.
        if (x < w / 8 || x >= w * 7 / 8 || y < h / 8 || y >= h * 7 / 8) {
            return;
        }
        var i = (y - h / 8) / (h / 4) * 3 + (x - w / 8) / (w / 4);
        if (i < WHITES) {
            _light.setWhite(VALUES[i] as Number);
        } else {
            _light.setColour(VALUES[i] as Number);
        }
    }

    function onUpdate(dc as Dc) as Void {
        var w = dc.getWidth();
        var h = dc.getHeight();
        var model = _light.model;
        var radius = w * 0.095;

        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();

        var message = _light.message();
        if (message != null) {
            dc.setColor(Graphics.COLOR_YELLOW, Graphics.COLOR_TRANSPARENT);
            dc.drawText(w / 2, h * 0.08, Graphics.FONT_XTINY, message,
                Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
        }

        for (var i = 0; i < VALUES.size(); i++) {
            var x = w * (i % 3 + 1) / 4;
            var y = h * (i / 3 + 1) / 4;
            dc.setColor(SHADES[i] as Number, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x, y, radius);

            var chosen = i < WHITES
                ? !model.colour && model.temp == VALUES[i]
                : model.colour && model.hue == VALUES[i];
            if (model.on && chosen) {
                dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
                dc.setPenWidth(4);
                dc.drawCircle(x, y, radius + 8);
                dc.setPenWidth(1);
            }
        }
    }
}

// Back (swipe right or the bottom button) and swiping down both return.
class ColourDelegate extends WatchUi.BehaviorDelegate {

    private var _view as ColourView;
    private var _light as Light;

    function initialize(view as ColourView, light as Light) {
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

    function onPreviousPage() as Boolean {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
        return true;
    }
}
