package net.quarc.rover;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Binder;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.Process;
import android.system.Os;
import android.util.Log;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TimeZone;

/**
 * Runs the whole program on the phone, for use without a computer: in a process of
 * its own, so that ending the process ends Node with it. It stays while the app is
 * looked at, while the robot is out and shortly before a set time; else it goes
 * after a few minutes. An alarm brings it back for the next set time.
 */
public class RoverService extends Service {
    static final String PROCESS = ":rover";
    static final String WAKE = "net.quarc.rover.WAKE", END = "net.quarc.rover.END";
    private static final int NOTE = 1;
    /** How long it stays with nothing to do, how long a login may take, and how early it wakes. */
    private static final long IDLE = 5 * 60_000, LOGIN = 20 * 60_000, AHEAD = 3 * 60_000;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private PowerManager.WakeLock awake;
    private WifiManager.WifiLock wifi;
    private boolean started, bound, ending, pretend, busy;
    private long quietSince, loginSince, set = -1;
    private String language = "tr", shown = "";

    static File data(Context context) { return new File(context.getFilesDir(), "data"); }

    /** Where the program says how far it is; null if it has not said. */
    static JSONObject status(Context context) {
        try { return new JSONObject(read(new File(data(context), "status.json"))); } catch (IOException | JSONException e) { return null; }
    }

    private static String read(File file) throws IOException {
        try (InputStream in = new FileInputStream(file)) {
            byte[] all = new byte[(int) file.length()];
            int n = 0, got;
            while (n < all.length && (got = in.read(all, n, all.length - n)) > 0) n += got;
            return new String(all, 0, n, StandardCharsets.UTF_8);
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        awake = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rover:out");
        awake.setReferenceCounted(false);
        WifiManager manager = (WifiManager) getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        wifi = manager.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "rover:out");
        wifi.setReferenceCounted(false);
        NotificationChannel channel = new NotificationChannel("rover", "Quarc Rover", NotificationManager.IMPORTANCE_LOW);  // never a sound
        channel.setShowBadge(false);
        getSystemService(NotificationManager.class).createNotificationChannel(channel);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        String action = intent == null ? null : intent.getAction();
        if (intent != null && intent.hasExtra("lang")) language = intent.getStringExtra("lang");
        if (intent != null && intent.getBooleanExtra("pretend", false)) pretend = true;
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTE, note(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
            else startForeground(NOTE, note());
        } catch (RuntimeException e) {  // Android does not let it start from where it was
            Log.w("rover", e);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (END.equals(action)) {
            alarm(this, 0);
            end();
            return START_NOT_STICKY;
        }
        if (WAKE.equals(action)) {  // a set time is near: stay awake until the robot has its order
            PowerManager.WakeLock once = getSystemService(PowerManager.class).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "rover:set");
            once.acquire(AHEAD + 90_000);
        }
        if (!started) {
            started = true;
            run();
            handler.postDelayed(watch, 1000);
        }
        return pretend ? START_NOT_STICKY : START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        bound = true;
        return new Binder();
    }

    @Override
    public boolean onUnbind(Intent intent) {
        bound = false;
        return true;  // tell of the next one too
    }

    @Override
    public void onRebind(Intent intent) { bound = true; }

    private void run() {
        File data = data(this);
        data.mkdirs();
        new File(data, "status.json").delete();
        new Thread(null, () -> {
            try {
                File program = unpack();
                Os.setenv("TZ", TimeZone.getDefault().getID(), true);
                Os.setenv("HOME", getFilesDir().getPath(), true);
                Os.setenv("TMPDIR", getCacheDir().getPath(), true);
                List<String> args = new ArrayList<>(Arrays.asList("node", new File(program, "game/phone.mjs").getPath(), data.getPath(), "--lang=" + language));
                if (pretend) args.add("--pretend");
                Log.i("rover", "the program ended with " + Node.start(args.toArray(new String[0])));
            } catch (Exception | UnsatisfiedLinkError e) {
                Log.e("rover", "the program could not run", e);
            }
            handler.post(this::gone);
        }, "node", 4 << 20).start();
    }

    /** The program comes in the apk; Node reads it from files. Written anew after an update. */
    private File unpack() throws Exception {
        File program = new File(getFilesDir(), "program"), mark = new File(program, "of");
        String version = String.valueOf(getPackageManager().getPackageInfo(getPackageName(), 0).lastUpdateTime);
        if (mark.isFile() && read(mark).equals(version)) return program;
        remove(program);
        copy("nodejs", program);
        try (OutputStream out = new FileOutputStream(mark)) { out.write(version.getBytes(StandardCharsets.UTF_8)); }
        return program;
    }

    private static void remove(File file) {
        File[] inside = file.listFiles();
        if (inside != null) for (File one : inside) remove(one);
        file.delete();
    }

    private void copy(String asset, File to) throws IOException {
        String[] inside = getAssets().list(asset);
        if (inside != null && inside.length > 0) {
            to.mkdirs();
            for (String name : inside) copy(asset + "/" + name, new File(to, name));
            return;
        }
        try (InputStream in = getAssets().open(asset); OutputStream out = new FileOutputStream(to)) {
            byte[] part = new byte[16384];
            for (int n; (n = in.read(part)) > 0; ) out.write(part, 0, n);
        }
    }

    /** Every two seconds: what the program says decides what the phone has to do for it. */
    private final Runnable watch = new Runnable() {
        @Override
        public void run() {
            if (ending) return;
            JSONObject status = status(RoverService.this);
            String stage = status == null ? "starting" : status.optString("stage");
            if ("closed".equals(stage)) {  // closed from the app's own page
                alarm(RoverService.this, 0);
                gone();
                return;
            }
            long now = System.currentTimeMillis();
            long next = status == null ? 0 : status.optLong("next", 0);
            busy = "ready".equals(stage) && status.optBoolean("busy");
            if (busy) {  // asleep, the phone could not follow the run, nor give back what it borrowed
                awake.acquire(60_000);
                wifi.acquire();
            } else {
                if (awake.isHeld()) awake.release();
                if (wifi.isHeld()) wifi.release();
            }
            if (!pretend && ("ready".equals(stage) || next > 0) && next != set) alarm(RoverService.this, set = next);
            if (!"login".equals(stage)) loginSince = 0;
            else if (loginSince == 0) loginSince = now;

            boolean needed = bound || busy || (next > 0 && next - now < AHEAD + 120_000) || (loginSince > 0 && now - loginSince < LOGIN);
            if (needed) quietSince = 0;
            else if (quietSince == 0) quietSince = now;
            else if (now - quietSince > IDLE) {
                end();
                return;
            }
            Notification note = note();
            String what = String.valueOf(note.extras.getCharSequence(Notification.EXTRA_TITLE));
            if (!what.equals(shown)) {
                shown = what;
                getSystemService(NotificationManager.class).notify(NOTE, note);
            }
            handler.postDelayed(this, 2000);
        }
    };

    private String spoken() {
        try {
            File prefs = new File(data(this), (pretend ? "pretend/" : "") + "rover/prefs.json");
            return new JSONObject(read(prefs)).optString("language", language);
        } catch (IOException | JSONException e) { return language; }
    }

    private Notification note() {
        boolean english = "en".equals(spoken());
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent close = PendingIntent.getService(this, 1, new Intent(this, RoverService.class).setAction(END), PendingIntent.FLAG_IMMUTABLE);
        String title = busy ? (english ? "The robot is out" : "Robot çalışıyor") : (english ? "Ready for the robot" : "Robot için hazır");
        return new Notification.Builder(this, "rover").setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentIntent(open)
                .setOngoing(true).setShowWhen(false)
                .addAction(new Notification.Action.Builder(null, english ? "Close" : "Kapat", close).build()).build();
    }

    /** Asks the program to close, which stops the wheels and gives back what was borrowed, then goes. */
    private void end() {
        if (ending) return;
        ending = true;
        new Thread(() -> {
            JSONObject status = status(this);
            if (status != null && "ready".equals(status.optString("stage"))) {
                try {
                    HttpURLConnection quit = (HttpURLConnection) new URL("http://127.0.0.1:" + status.optInt("port") + "/api/quit").openConnection();
                    quit.setRequestMethod("POST");
                    quit.setRequestProperty("x-key", status.optString("key"));
                    quit.setConnectTimeout(3000);
                    quit.setReadTimeout(3000);
                    quit.getResponseCode();
                    for (int n = 0; n < 40; n++) {
                        JSONObject now = status(this);
                        if (now != null && "closed".equals(now.optString("stage"))) break;
                        Thread.sleep(200);
                    }
                } catch (IOException | InterruptedException e) {
                    Log.w("rover", "closing: " + e.getMessage());
                }
            }
            handler.post(this::gone);
        }).start();
    }

    private void gone() {
        ending = true;
        if (awake.isHeld()) awake.release();
        if (wifi.isHeld()) wifi.release();
        stopForeground(true);
        stopSelf();
        handler.postDelayed(() -> Process.killProcess(Process.myPid()), 400);  // Node cannot be started twice
    }

    /** An alarm a little before `next` (0: none). */
    static void alarm(Context context, long next) {
        AlarmManager alarms = context.getSystemService(AlarmManager.class);
        PendingIntent wake = PendingIntent.getForegroundService(context, 2, new Intent(context, RoverService.class).setAction(WAKE),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        alarms.cancel(wake);
        if (next <= System.currentTimeMillis()) return;
        long at = Math.max(next - AHEAD, System.currentTimeMillis() + 1000);
        if (Build.VERSION.SDK_INT < 31 || alarms.canScheduleExactAlarms()) alarms.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
        else alarms.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, wake);
    }
}
