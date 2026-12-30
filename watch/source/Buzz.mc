import Toybox.Attention;
import Toybox.System;

module Buzz {

    // A short tap on the wrist: the touch was taken. Quiet if the watch's own
    // vibration setting is off.
    function tap() as Void {
        if (Attention has :vibrate && System.getDeviceSettings().vibrateOn) {
            Attention.vibrate([new Attention.VibeProfile(50, 40)]);
        }
    }
}
