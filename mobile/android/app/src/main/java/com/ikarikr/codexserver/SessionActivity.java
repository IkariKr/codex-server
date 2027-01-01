package com.ikarikr.codexserver;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.*;
import android.widget.FrameLayout;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;

// Remote UI runs without Capacitor's JavaScript bridge, on its own server origin.
public class SessionActivity extends AppCompatActivity {
    private Device device;
    private WebView web;
    private String origin;
    private boolean failed;
    private ValueCallback<Uri[]> pending;
    private final ActivityResultLauncher<Intent> chooser =
        registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            if (pending == null) return;
            Intent data = result.getData();
            java.util.List<Uri> files = new java.util.ArrayList<>();
            if (result.getResultCode() == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                        addFile(files, data.getClipData().getItemAt(i).getUri());
                    }
                } else addFile(files, data.getData());
            }
            pending.onReceiveValue(files.isEmpty() ? null : files.toArray(new Uri[0]));
            pending = null;
        });

    private void addFile(java.util.List<Uri> files, Uri uri) {
        if (uri != null && "content".equals(uri.getScheme()) &&
            !(getPackageName() + ".fileprovider").equals(uri.getAuthority())) files.add(uri);
    }

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        origin = ServerOrigin.parse(getIntent().getStringExtra("origin"));
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0xff0b0f17);
        ViewCompat.setOnApplyWindowInsetsListener(frame, (view, insets) -> {
            androidx.core.graphics.Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() |
                WindowInsetsCompat.Type.ime() | WindowInsetsCompat.Type.displayCutout());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        web = new WebView(this);
        web.setBackgroundColor(0xff0b0f17);
        frame.addView(web);
        setContentView(frame);
        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (pending != null || !ServerOrigin.matches(origin, view.getUrl())) return false;
                pending = callback;
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                try { chooser.launch(pick); }
                catch (ActivityNotFoundException e) { pending = null; callback.onReceiveValue(null); }
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri url = request.getUrl();
                if (ServerOrigin.matches(origin, url.toString())) return false;
                if (request.hasGesture() && ("https".equals(url.getScheme()) || "http".equals(url.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE)); }
                    catch (ActivityNotFoundException e) { Toast.makeText(SessionActivity.this, "未找到浏览器", Toast.LENGTH_SHORT).show(); }
                } else showError("连接被重定向，请填写最终的服务器地址。");
                return true;
            }
            @Override public void onPageCommitVisible(WebView view, String url) {
                if (!failed && ServerOrigin.matches(origin, url)) view.setVisibility(android.view.View.VISIBLE);
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) showError("请检查网络、服务器地址及证书。");
            }
            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                if (request.isForMainFrame() && response.getStatusCode() >= 500)
                    showError("服务器暂时不可用（HTTP " + response.getStatusCode() + "）");
            }
        });
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                if (web.canGoBack()) web.goBack();
                else moveTaskToBack(true);
            }
        });
        device = new Device(this,web,origin);
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (origin.equals(intent.getStringExtra("origin"))) setIntent(intent);
    }

    @Override protected void onStop() {
        device.stop();
        super.onStop();
    }

    private void showError(String text) {
        if (failed || isFinishing() || isDestroyed()) return;
        failed = true;
        web.setVisibility(android.view.View.INVISIBLE);
        AlertDialog error = new AlertDialog.Builder(this).setTitle("连接失败").setMessage(origin + "\n" + text)
            .setPositiveButton("重试", (dialog, id) -> { failed = false; web.loadUrl(origin + "/"); })
            .setNegativeButton("设置", null)
            .setNeutralButton("切换设备", null)
            .setCancelable(false).show();
        error.getButton(AlertDialog.BUTTON_NEGATIVE).setOnClickListener(v -> device.settings());
        error.getButton(AlertDialog.BUTTON_NEUTRAL).setOnClickListener(v -> device.showDevices());
    }

    @Override protected void onPause() {
        web.onPause();
        device.pause();
        CookieManager.getInstance().flush();
        super.onPause();
    }

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        device.resume();
    }

    @Override protected void onDestroy() {
        if (pending != null) pending.onReceiveValue(null);
        pending = null;
        ((FrameLayout) web.getParent()).removeView(web);
        web.destroy();
        super.onDestroy();
        device.close();
    }
}
