package com.daymark.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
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
        if (preferences != null && preferences.getBoolean("locked", false)) {
            try { startLockTask(); } catch (IllegalStateException ignored) { }
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        webView.saveState(outState);
        super.onSaveInstanceState(outState);
    }

    @Override
    public void onBackPressed() {
        if (preferences != null && preferences.getBoolean("locked", false)) return;
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
        } else {
            super.onBackPressed();
        }
    }

    private final class KioskBridge {
        @JavascriptInterface
        public boolean isLocked() { return preferences.getBoolean("locked", false); }

        @JavascriptInterface
        public void lock() {
            runOnUiThread(() -> {
                preferences.edit().putBoolean("locked", true).apply();
                try { startLockTask(); } catch (IllegalStateException ignored) { }
            });
        }

        @JavascriptInterface
        public void unlock() {
            runOnUiThread(() -> {
                preferences.edit().putBoolean("locked", false).apply();
                try { stopLockTask(); } catch (IllegalStateException ignored) { }
            });
        }
    }
}
