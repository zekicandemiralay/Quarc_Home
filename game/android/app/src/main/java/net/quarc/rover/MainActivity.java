package net.quarc.rover;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.ActivityNotFoundException;
import android.content.ComponentName;
import android.content.Intent;
import android.content.ServiceConnection;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.LinearLayout;

import com.google.zxing.client.android.Intents;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Shows the app. It runs either on this phone, in RoverService, or on the computer at
 * home: the code on the computer's screen says where that is; it is read once and
 * kept. All else is the same page as in a browser.
 *
 * The mode kept is "own" (this phone), "pretend" (this phone, a pretend robot) or
 * "computer".
 */
public class MainActivity extends Activity {
    private static final String START = "file:///android_asset/start.html";
    /** The home network, and nothing else. */
    private static final Pattern HOME = Pattern.compile("(10(\\.\\d{1,3}){3}|192\\.168(\\.\\d{1,3}){2}|172\\.(1[6-9]|2\\d|3[01])(\\.\\d{1,3}){2})");
    private static final int PICK = 1, SAVE = 2, NOTIFY = 3;

    private WebView web;
    private SharedPreferences kept;
    private ValueCallback<Uri[]> picking;
    private String saving;
    private int attempt;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean following, bound, signingIn;
    /** What of the phone's own program is on the screen. */
    private String shown;

    @Override
    @SuppressLint("SetJavaScriptEnabled")
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        kept = getSharedPreferences("rover", MODE_PRIVATE);
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setTextZoom(100);  // the page has large letters, and little room on its keys
        web.setBackgroundColor(getColor(R.color.floor));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        web.addJavascriptInterface(new Bridge(), "RoverPhone");
        web.setWebViewClient(new Client());
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (picking != null) picking.onReceiveValue(null);
                picking = callback;
                startActivityForResult(new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*"), PICK);
                return true;
            }
        });
        setContentView(frame());
        String address = kept.getString("address", null);
        if (alone()) {
            following = true;
            start("starting");  // onStart starts the program
        } else if ("computer".equals(mode()) && address != null) open(address);
        else start("new");
    }

    private String mode() {
        String mode = kept.getString("mode", null);
        if (mode != null) return mode;
        return kept.contains("address") ? "computer" : "";  // from before there was a choice
    }

    private boolean alone() { return "own".equals(mode()) || "pretend".equals(mode()); }

    private String language() { return kept.getString("language", "tr"); }

    private File login() { return new File(RoverService.data(this), "vacuum.json"); }

    // ── The program on this phone ────────────────────────────────────────────

    private void useThisPhone(String mode) {
        leave();
        kept.edit().putString("mode", mode).apply();
        following = true;
        start("starting");
        wake();
    }

    /** Is the process of the program there? */
    private boolean running() {
        java.util.List<ActivityManager.RunningAppProcessInfo> all = getSystemService(ActivityManager.class).getRunningAppProcesses();
        if (all != null) for (ActivityManager.RunningAppProcessInfo one : all) if (one.processName.equals(getPackageName() + RoverService.PROCESS)) return true;
        return false;
    }

    /** Starts the program, or finds it running, and follows what it says. */
    private void wake() {
        handler.removeCallbacks(again);
        askToNotify();
        boolean pretend = "pretend".equals(mode()), there = running();
        JSONObject status = RoverService.status(this);
        if (there && status != null && (status.optBoolean("pretend") != pretend || "closed".equals(status.optString("stage")))) {
            unbind();
            endProgram();  // the other one, or one that is on its way out
            handler.postDelayed(again, 600);
            return;
        }
        if (!there) {
            new File(RoverService.data(this), "status.json").delete();  // it is from last time
            shown = null;
        }
        Intent service = new Intent(this, RoverService.class).putExtra("pretend", pretend).putExtra("lang", language());
        startForegroundService(service);
        if (!bound) bound = bindService(service, link, BIND_AUTO_CREATE);
        handler.removeCallbacks(follow);
        handler.post(follow);
    }

    private final Runnable again = this::wake;

    private void endProgram() {
        if (running()) startService(new Intent(this, RoverService.class).setAction(RoverService.END));
    }

    private void unbind() {
        if (bound) unbindService(link);
        bound = false;
    }

    /** Away from the program's pages. It goes by itself after a while, unless it is needed. */
    private void leave() {
        following = signingIn = false;
        shown = null;
        handler.removeCallbacks(follow);
        handler.removeCallbacks(again);
        unbind();
    }

    private final ServiceConnection link = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) { }

        /** Its process is gone: closed from the app or the notification, or it fell over. */
        @Override
        public void onServiceDisconnected(ComponentName name) {
            JSONObject status = RoverService.status(MainActivity.this);
            if (!following) return;
            if (status != null && "closed".equals(status.optString("stage"))) finishAndRemoveTask();
            else {
                leave();
                start("stopped");
            }
        }
    };

    private final Runnable follow = new Runnable() {
        @Override
        public void run() {
            if (!following || isDestroyed()) return;
            JSONObject status = RoverService.status(MainActivity.this);
            if (status != null) show(status);
            if (following) handler.postDelayed(this, 700);
        }
    };

    private void show(JSONObject status) {
        String stage = status.optString("stage"), url = status.optString("url");
        if (signingIn && !"login".equals(stage)) {  // signed in on Xiaomi's page: back from the browser
            signingIn = false;
            startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP));
        }
        if ("closed".equals(stage)) {
            finishAndRemoveTask();
            return;
        }
        String why = "error".equals(stage) && status.optJSONObject("message") != null ? status.optJSONObject("message").optString(language()) : null;
        String now = stage + " " + url + " " + why;
        if (now.equals(shown)) return;
        shown = now;
        if ("login".equals(stage) || "ready".equals(stage)) {
            attempt++;
            web.loadUrl(url);
        } else start("error".equals(stage) ? "error" : "starting", why);
    }

    private void askToNotify() {
        if (Build.VERSION.SDK_INT < 33 || kept.getBoolean("asked", false) || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        kept.edit().putBoolean("asked", true).apply();
        requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTIFY);
    }

    /** Xiaomi's own sign-in page, in the phone's browser: the password stays there. */
    private void signIn(Uri page) {
        Bundle tab = new Bundle();
        tab.putBinder("android.support.customtabs.extra.SESSION", null);  // a browser tab that belongs to this app
        try {
            startActivity(new Intent(Intent.ACTION_VIEW, page).putExtras(tab));
            signingIn = true;
        } catch (ActivityNotFoundException e) { /* no browser: the code on the page is left */ }
    }

    /** Stops the program, forgets the login, and asks again how to connect. */
    private void forgetLogin() {
        leave();
        endProgram();
        RoverService.alarm(this, 0);
        handler.post(new Runnable() {
            @Override
            public void run() {
                if (running()) {
                    handler.postDelayed(this, 300);
                    return;
                }
                login().delete();
                start("new");
            }
        });
    }

    /** The page between the bars of the phone: grey above it, white below. */
    private View frame() {
        LinearLayout all = new LinearLayout(this);
        all.setOrientation(LinearLayout.VERTICAL);
        View top = new View(this), bottom = new View(this);
        bottom.setBackgroundColor(getColor(R.color.paper));
        all.addView(top, ViewGroup.LayoutParams.MATCH_PARENT, 0);
        all.addView(web, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1));
        all.addView(bottom, ViewGroup.LayoutParams.MATCH_PARENT, 0);
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            all.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets in = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                top.getLayoutParams().height = in.top;
                bottom.getLayoutParams().height = in.bottom;
                view.setPadding(in.left, 0, in.right, 0);
                top.requestLayout();
                return WindowInsets.CONSUMED;
            });
        }
        return all;
    }

    /** The address in the code if it is one of the app at home, tidied; else null. */
    static String tidy(String text) {
        if (text == null) return null;
        String s = text.trim();
        Uri uri = Uri.parse(s.contains("://") ? s : "http://" + s);
        if (!"http".equals(uri.getScheme()) || uri.getHost() == null || !uri.isHierarchical() || !HOME.matcher(uri.getHost()).matches()) return null;
        String key = uri.getQueryParameter("key");
        if (key == null || key.isEmpty()) return null;
        return "http://" + uri.getHost() + ":" + (uri.getPort() > 0 ? uri.getPort() : 4120) + "/?key=" + Uri.encode(key);
    }

    /** The phone's own page: to choose, to read the code, or to say how it goes. */
    private void start(String why) { start(why, null); }

    private void start(String why, String text) {
        attempt++;
        web.loadUrl(START + "?why=" + why + "&lang=" + language() + (kept.contains("address") ? "&known=1" : "")
                + (login().isFile() ? "&signed=1" : "") + (text == null ? "" : "&text=" + Uri.encode(text)));
    }

    /** Opens the computer's page if it answers. Without asking first, it could take minutes to say that it does not. */
    private void open(String address) {
        start("wait");
        int mine = attempt;
        Uri uri = Uri.parse(address);
        new Thread(() -> {
            boolean there = false;
            for (int n = 0; n < 2 && !there; n++) {  // the Wi-Fi may only just be waking up
                try (Socket socket = new Socket()) {
                    socket.connect(new InetSocketAddress(uri.getHost(), uri.getPort()), 3000);
                    there = true;
                } catch (IOException e) {
                    try { Thread.sleep(700); } catch (InterruptedException stop) { return; }
                }
            }
            boolean found = there;
            runOnUiThread(() -> {
                if (mine != attempt || isDestroyed()) return;
                if (found) web.loadUrl(address); else start("lost");
            });
        }).start();
    }

    private class Client extends WebViewClient {
        /** Nothing but the app's own pages is opened here. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri to = request.getUrl();
            if (alone()) {
                if ("https".equals(to.getScheme()) && to.getHost() != null && to.getHost().endsWith(".xiaomi.com")) {
                    signIn(to);
                    return true;
                }
                return !"127.0.0.1".equals(to.getHost());
            }
            String address = kept.getString("address", null);
            return address == null || !address.startsWith("http://" + to.getEncodedAuthority() + "/");
        }

        private void failed(WebResourceRequest request) {
            if (!request.isForMainFrame()) return;
            if (following) handler.postDelayed(() -> shown = null, 2000);  // and it is loaded again
            else start("lost");
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) { failed(request); }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) { failed(request); }

        @Override
        public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
            recreate();
            return true;
        }
    }

    /** What the pages ask of the phone (window.RoverPhone). */
    private class Bridge {
        @JavascriptInterface
        public void scan(String prompt) {
            runOnUiThread(() -> new IntentIntegrator(MainActivity.this).setCaptureActivity(ScanActivity.class).setOrientationLocked(false)
                    .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setBeepEnabled(false).setPrompt(prompt)
                    .addExtra(Intents.Scan.SHOW_MISSING_CAMERA_PERMISSION_DIALOG, false).initiateScan());
        }

        /** "own", "pretend", "computer" or nothing yet. */
        @JavascriptInterface
        public String mode() { return MainActivity.this.mode(); }

        @JavascriptInterface
        public void own() { runOnUiThread(() -> useThisPhone("own")); }

        @JavascriptInterface
        public void pretend() { runOnUiThread(() -> useThisPhone("pretend")); }

        @JavascriptInterface
        public void computer() {
            runOnUiThread(() -> {
                leave();
                endProgram();
                RoverService.alarm(MainActivity.this, 0);
                kept.edit().putString("mode", "computer").apply();
                String address = kept.getString("address", null);
                if (address == null) start("computer"); else open(address);
            });
        }

        /** Back to the choice of how to connect. */
        @JavascriptInterface
        public void home() {
            runOnUiThread(() -> {
                leave();
                start("new");
            });
        }

        @JavascriptInterface
        public void signOut() { runOnUiThread(MainActivity.this::forgetLogin); }

        /** Also from the address typed in by hand. Says whether it is one. */
        @JavascriptInterface
        public boolean use(String text) {
            String address = tidy(text);
            if (address == null) return false;
            kept.edit().putString("address", address).putString("mode", "computer").apply();
            runOnUiThread(() -> open(address));
            return true;
        }

        /** The computer again, or the program of this phone after it stopped. */
        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> {
                String address = kept.getString("address", null);
                if (alone()) useThisPhone(mode());
                else if (address != null) open(address);
            });
        }

        /** From the app's page: to connect otherwise, or its key is not good any more. */
        @JavascriptInterface
        public void again(String why) {
            runOnUiThread(() -> {
                if (following && "old".equals(why)) {
                    shown = null;  // loaded again, with the key of now
                    return;
                }
                boolean own = alone();
                leave();
                start("old".equals(why) ? "old" : own ? "new" : "computer");
            });
        }

        /** The language chosen on this phone, or nothing. */
        @JavascriptInterface
        public String spoken() { return kept.getString("language", ""); }

        @JavascriptInterface
        public void language(String language) {
            kept.edit().putString("language", "en".equals(language) ? "en" : "tr").apply();
        }

        /** A page in a WebView cannot download what it made itself. */
        @JavascriptInterface
        public void save(String name, String text) {
            runOnUiThread(() -> {
                saving = text;
                startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, name), SAVE);
            });
        }
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == PICK) {
            if (picking != null) picking.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result, data));
            picking = null;
        } else if (request == SAVE) {
            if (result == RESULT_OK && data != null && data.getData() != null) {
                boolean good = saving != null;  // gone if Android closed the app behind the question
                if (good) try (OutputStream out = getContentResolver().openOutputStream(data.getData(), "wt")) {
                    out.write(saving.getBytes(StandardCharsets.UTF_8));
                } catch (IOException | RuntimeException e) {
                    good = false;
                }
                web.evaluateJavascript("window.fileSaved && fileSaved(" + good + ")", null);
            }
            saving = null;
        } else {
            IntentResult scanned = IntentIntegrator.parseActivityResult(request, result, data);
            if (scanned == null) return;
            if (scanned.getContents() == null) {
                if (data != null && data.getBooleanExtra(Intents.Scan.MISSING_CAMERA_PERMISSION, false)) start("camera");
            } else if (tidy(scanned.getContents()) == null) start("wrong");
            else new Bridge().use(scanned.getContents());
        }
    }

    /** Back closes what is open on the page first. */
    @Override
    @SuppressLint("GestureBackNavigation")
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("(() => { const s = document.getElementById('sheet'); if (!s || s.hidden) return false; s.click(); return true })()",
                closed -> { if (!"true".equals(closed)) moveTaskToBack(true); });
    }

    /** In sight, the program is needed; out of sight it may go when it has nothing to do. */
    @Override
    protected void onStart() {
        super.onStart();
        if (following) wake();
    }

    @Override
    protected void onStop() {
        unbind();
        // Unseen it asks nothing, or it would take the program going by itself for the
        // user closing the app. But it waits for the sign-in in the browser to end.
        if (!signingIn) handler.removeCallbacks(follow);
        super.onStop();
    }

    /** Out of sight, the page rests: it lets go of the stick and asks nothing. */
    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }
}
