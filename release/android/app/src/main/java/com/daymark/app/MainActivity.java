package com.daymark.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.JavascriptInterface;
import android.content.SharedPreferences;

public class MainActivity extends Activity {
    private static final String APP_URL = "https://wickeddaymark.onrender.com/";
    private static final String APP_HOST = "wickeddaymark.onrender.com";
    private WebView webView;
    private SharedPreferences preferences;
    private final Handler lockHandler = new Handler(Looper.getMainLooper());
    private final Runnable timerUnlock = () -> clearLock();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        preferences = getSharedPreferences("daymark_kiosk", MODE_PRIVATE);
        getWindow().setStatusBarColor(Color.rgb(16, 21, 17));
        getWindow().setNavigationBarColor(Color.rgb(16, 21, 17));

        webView = new WebView(this);
        webView.setLayoutParams(new ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT));
        webView.setBackgroundColor(Color.rgb(16, 21, 17));

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setLoadsImagesAutomatically(true);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);

        webView.addJavascriptInterface(new KioskBridge(), "DaymarkAndroid");

        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(webView, false);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if ("https".equalsIgnoreCase(uri.getScheme()) && APP_HOST.equalsIgnoreCase(uri.getHost())) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                    // Keep the web view in place if the device has no app for the external link.
                }
                return true;
            }
        });

        setContentView(webView);
        if (savedInstanceState == null) {
            webView.loadUrl(APP_URL);
        } else {
            webView.restoreState(savedInstanceState);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onResume() {
        super.onResume();
        restoreLockState();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (isLockActive()) return;
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private boolean isLockActive() {
        if (preferences == null || !preferences.getBoolean("locked", false)) return false;
        long unlockAt = preferences.getLong("unlock_at_ms", 0L);
        if ("timer".equals(preferences.getString("lock_mode", "free")) && unlockAt > 0L && System.currentTimeMillis() >= unlockAt) {
            runOnUiThread(() -> clearLock());
            return false;
        }
        return true;
    }

    private void restoreLockState() {
        if (!isLockActive()) return;
        long unlockAt = preferences.getLong("unlock_at_ms", 0L);
        if ("timer".equals(preferences.getString("lock_mode", "free")) && unlockAt > 0L) {
            lockHandler.removeCallbacks(timerUnlock);
            lockHandler.postDelayed(timerUnlock, Math.max(0L, unlockAt - System.currentTimeMillis()));
        }
        try { startLockTask(); } catch (IllegalStateException ignored) { }
    }

    private void clearLock() {
        lockHandler.removeCallbacks(timerUnlock);
        if (preferences != null) preferences.edit().putBoolean("locked", false).putString("lock_mode", "free").remove("unlock_at_ms").apply();
        try { stopLockTask(); } catch (IllegalStateException ignored) { }
        if (webView != null) webView.evaluateJavascript("window.dispatchEvent(new Event('daymark-lock-state-changed'))", null);
    }

    private final class KioskBridge {
        @JavascriptInterface
        public boolean isLocked() { return isLockActive(); }

        @JavascriptInterface
        public String getLockMode() { return preferences.getString("lock_mode", "free"); }

        @JavascriptInterface
        public long getUnlockAt() { return preferences.getLong("unlock_at_ms", 0L); }

        @JavascriptInterface
        public void lock(String mode, long durationSeconds) {
            runOnUiThread(() -> {
                if (!("free".equals(mode) || "timer".equals(mode) || "otp".equals(mode))) return;
                long unlockAt = "timer".equals(mode) ? System.currentTimeMillis() + Math.max(60L, Math.min(durationSeconds, 604800L)) * 1000L : 0L;
                preferences.edit().putBoolean("locked", true).putString("lock_mode", mode).putLong("unlock_at_ms", unlockAt).apply();
                lockHandler.removeCallbacks(timerUnlock);
                if (unlockAt > 0L) lockHandler.postDelayed(timerUnlock, unlockAt - System.currentTimeMillis());
                try { startLockTask(); } catch (IllegalStateException ignored) { }
                if (webView != null) webView.evaluateJavascript("window.dispatchEvent(new Event('daymark-lock-state-changed'))", null);
            });
        }

        @JavascriptInterface
        public void unlock() {
            runOnUiThread(() -> clearLock());
        }
    }
}
