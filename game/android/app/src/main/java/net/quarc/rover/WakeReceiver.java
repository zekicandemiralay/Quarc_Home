package net.quarc.rover;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;

/**
 * Switching the phone off, or an update, forgets the alarm for the set times. If
 * there are any, the program starts for a few minutes and sets it again.
 */
public class WakeReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) return;
        if (!"own".equals(context.getSharedPreferences("rover", Context.MODE_PRIVATE).getString("mode", null))) return;
        File schedules = new File(RoverService.data(context), "rover/schedules.json");
        try {
            if (!schedules.isFile() || !new String(Files.readAllBytes(schedules.toPath())).contains("\"on\":true")) return;
            context.startForegroundService(new Intent(context, RoverService.class));
        } catch (IOException | RuntimeException e) {
            Log.w("rover", "the set times: " + e.getMessage());
        }
    }
}
