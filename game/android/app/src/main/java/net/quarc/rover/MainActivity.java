package net.quarc.rover;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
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

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Shows the app that runs on the computer at home. The code on the computer's screen
 * says where that is; it is read once and kept. All else is the same page as in a browser.
 */
public class MainActivity extends Activity {
    private static final String START = "file:///android_asset/start.html";
    /** The home network, and nothing else. */
    private static final Pattern HOME = Pattern.compile("(10(\\.\\d{1,3}){3}|192\\.168(\\.\\d{1,3}){2}|172\\.(1[6-9]|2\\d|3[01])(\\.\\d{1,3}){2})");
    private static final int PICK = 1, SAVE = 2;

    private WebView web;
    private SharedPreferences kept;
    private ValueCallback<Uri[]> picking;
    private String saving;
    private int attempt;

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
        if (address == null) start("new"); else open(address);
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

    /** The phone's own page: to read the code, or to try again. */
    private void start(String why) {
        attempt++;
        web.loadUrl(START + "?why=" + why + "&lang=" + kept.getString("language", "tr") + (kept.contains("address") ? "&known=1" : ""));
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
        /** Nothing but the computer's own pages is opened here. */
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            String address = kept.getString("address", null);
            return address == null || !address.startsWith("http://" + request.getUrl().getEncodedAuthority() + "/");
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) start("lost");
        }

        @Override
        public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
            if (request.isForMainFrame()) start("lost");
        }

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

        /** Also from the address typed in by hand. Says whether it is one. */
        @JavascriptInterface
        public boolean use(String text) {
            String address = tidy(text);
            if (address == null) return false;
            kept.edit().putString("address", address).apply();
            runOnUiThread(() -> open(address));
            return true;
        }

        @JavascriptInterface
        public void retry() {
            String address = kept.getString("address", null);
            if (address != null) runOnUiThread(() -> open(address));
        }

        /** From the computer's page: to another computer, or its key is not good any more. */
        @JavascriptInterface
        public void again(String why) {
            runOnUiThread(() -> start("old".equals(why) ? "old" : "new"));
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

    /** Out of sight, the page rests: it lets go of the stick and asks nothing. */
    @Override
    protected void onPause() { super.onPause(); web.onPause(); }

    @Override
    protected void onResume() { super.onResume(); web.onResume(); }

    @Override
    protected void onDestroy() { web.destroy(); super.onDestroy(); }
}
