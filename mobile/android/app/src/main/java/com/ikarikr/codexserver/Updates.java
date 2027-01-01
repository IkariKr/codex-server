package com.ikarikr.codexserver;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.net.ssl.HttpsURLConnection;

/** Only the upstream repository can advertise releases, never the connected chat server. */
public final class Updates {
    private static final String REPO = "IkariKr/codex-server";
    private static final String RELEASES = "https://api.github.com/repos/" + REPO + "/releases?per_page=20";
    private static final String PREFIX = "https://github.com/" + REPO + "/releases/download/";
    private static final Pattern APK = Pattern.compile("codex-server-android-([1-9][0-9]{0,9})\\.apk");
    private static final AtomicBoolean busy = new AtomicBoolean();
    private static final long INTERVAL = 12 * 60 * 60 * 1000L;
    private static final int SIZE_LIMIT = 64 * 1024 * 1024;

    private static java.lang.ref.WeakReference<AlertDialog> prompt = new java.lang.ref.WeakReference<>(null);

    private Updates() {}

    public static void check(Activity activity, boolean manual) {
        check(activity,manual,null);
    }

    static void review(Activity activity,String asset) {
        check(activity,true,asset);
    }

    private static void check(Activity activity, boolean manual, String savedAsset) {
        SharedPreferences prefs = activity.getSharedPreferences("android_updates", Context.MODE_PRIVATE);
        long elapsed = System.currentTimeMillis() - prefs.getLong("checked", 0);
        if (!manual && elapsed >= 0 && elapsed < INTERVAL) return;
        if (!busy.compareAndSet(false, true)) {
            if (manual) message(activity, "正在检查更新，请稍候");
            return;
        }
        if (manual) message(activity, savedAsset == null ? "正在检查 Android 客户端更新…" : "正在校验安装包…");
        new Thread(() -> {
            DownloadProgress progress = null;
            try {
                Context context = activity.getApplicationContext();
                PackageManager pm = context.getPackageManager();
                int flags = Build.VERSION.SDK_INT >= 28
                    ? PackageManager.GET_SIGNING_CERTIFICATES : PackageManager.GET_SIGNATURES;
                PackageInfo installed = pm.getPackageInfo(context.getPackageName(), flags);
                JSONObject asset;
                if (savedAsset == null) {
                    ByteArrayOutputStream data = new ByteArrayOutputStream();
                    fetch(RELEASES, data, 4 * 1024 * 1024,null);
                    asset = latest(new JSONArray(data.toString("UTF-8")));
                } else {
                    asset = new JSONObject(savedAsset);
                }
                if (asset == null || code(asset) <= PackageInfoCompat.getLongVersionCode(installed)) {
                    prefs.edit().putLong("checked", System.currentTimeMillis()).apply();
                    if (manual) message(activity, asset == null ? "暂无已发布的 Android 安装包" : "当前已是最新版本");
                    return;
                }
                File cached = new File(new File(context.getCacheDir(),"updates"),asset.getString("name"));
                if (!cached.isFile() || cached.length() != asset.getLong("size"))
                    progress = new DownloadProgress(activity,asset.getString("name"),true,asset,null);
                File apk = download(context, asset,progress);
                PackageInfo candidate = pm.getPackageArchiveInfo(apk.getPath(), flags);
                if (candidate == null || !installed.packageName.equals(candidate.packageName)
                        || PackageInfoCompat.getLongVersionCode(candidate) != code(asset)
                        || signers(installed).length == 0 || !Arrays.equals(signers(installed), signers(candidate))) {
                    apk.delete();
                    if (progress != null) progress.reason("安装包版本、包名或签名不匹配");
                    message(activity, "安装包版本、包名或签名不匹配，已拒绝更新");
                    return;
                }
                if (progress != null) {
                    progress.seal();
                    progress.finish(true);
                    progress = null;
                }
                activity.runOnUiThread(() -> {
                    if (!active(activity)) return;
                    prefs.edit().putLong("checked", System.currentTimeMillis()).apply();
                    AlertDialog previous = prompt.get();
                    if (previous != null && previous.isShowing()) previous.dismiss();
                    AlertDialog ready = new AlertDialog.Builder(activity)
                        .setTitle("客户端更新已就绪")
                        .setMessage("Codex Server " + candidate.versionName + "（" + code(asset) + "）已通过校验。安装会重启应用。")
                        .setNegativeButton("稍后", null)
                        .setPositiveButton("安装", (dialog, which) -> install(activity, apk))
                        .show();
                    prompt = new java.lang.ref.WeakReference<>(ready);
                });
            } catch (Exception e) {
                if (progress != null && progress.cancelled()) message(activity,"已取消下载");
                else if (manual || progress != null) message(activity, "无法检查或下载更新，请检查 GitHub 连接后重试");
            } finally {
                if (progress != null) progress.finish(false);
                busy.set(false);
            }
        }, "android-update").start();
    }

    private static boolean active(Activity activity) {
        return !activity.isFinishing() && !activity.isDestroyed();
    }

    private static void message(Activity activity, String text) {
        activity.runOnUiThread(() -> {
            if (active(activity)) Toast.makeText(activity, text, Toast.LENGTH_SHORT).show();
        });
    }

    private static Signature[] signers(PackageInfo info) {
        return Build.VERSION.SDK_INT >= 28 ? info.signingInfo.getApkContentsSigners() : info.signatures;
    }

    private static long code(JSONObject asset) {
        Matcher matcher = APK.matcher(asset.optString("name"));
        return matcher.matches() ? Long.parseLong(matcher.group(1)) : 0;
    }

    private static JSONObject latest(JSONArray releases) throws Exception {
        JSONObject best = null;
        for (int i = 0; i < releases.length(); i++) {
            JSONObject release = releases.getJSONObject(i);
            if (release.optBoolean("draft") || release.optBoolean("prerelease")) continue;
            JSONArray assets = release.getJSONArray("assets");
            for (int j = 0; j < assets.length(); j++) {
                JSONObject asset = assets.getJSONObject(j);
                if (!"uploaded".equals(asset.optString("state")) || code(asset) == 0) continue;
                if (best == null || code(asset) > code(best)) best = asset;
            }
        }
        return best;
    }

    private static File download(Context context, JSONObject asset, DownloadProgress progress) throws Exception {
        String url = asset.getString("browser_download_url");
        long size = asset.getLong("size");
        if (!url.startsWith(PREFIX) || size <= 0 || size > SIZE_LIMIT) throw new IOException();
        File folder = new File(context.getCacheDir(), "updates");
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException();
        File target = new File(folder, asset.getString("name"));
        if (!target.isFile() || target.length() != size) {
            File tmp = File.createTempFile("update", ".part", folder);
            try {
                try (FileOutputStream out = new FileOutputStream(tmp)) {
                    fetch(url, out, size,progress);
                }
                if (progress != null) progress.checkCancelled();
                if (tmp.length() != size || !tmp.renameTo(target)) throw new IOException();
            } finally {
                tmp.delete();
            }
        }
        if (progress != null) progress.verifying();
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (InputStream file = new java.io.FileInputStream(target)) {
            byte[] buffer = new byte[32768];
            for (int n; (n = file.read(buffer)) != -1;) sha.update(buffer, 0, n);
        }
        StringBuilder digest = new StringBuilder("sha256:");
        for (byte b : sha.digest()) digest.append(String.format("%02x", b & 255));
        if (!digest.toString().equals(asset.optString("digest"))) {
            target.delete();
            if (progress != null) progress.reason("安装包完整性校验失败");
            throw new IOException("Invalid digest");
        }
        return target;
    }

    private static void fetch(String address, OutputStream out, long limit, DownloadProgress progress) throws IOException {
        long total = limit;
        URL url = new URL(address);
        for (int i = 0; i < 4; i++) {
            String host = url.getHost();
            if (!"https".equals(url.getProtocol()) || !("api.github.com".equals(host)
                    || "github.com".equals(host) || "release-assets.githubusercontent.com".equals(host)
                    || "objects.githubusercontent.com".equals(host))) throw new IOException();
            HttpsURLConnection conn = (HttpsURLConnection) url.openConnection();
            try {
                conn.setConnectTimeout(12000);
                conn.setReadTimeout(30000);
                conn.setInstanceFollowRedirects(false);
                conn.setRequestProperty("User-Agent", "Codex-Server-Android");
                if (progress != null) progress.track(conn);
                int status = conn.getResponseCode();
                if (status >= 300 && status < 400) {
                    url = new URL(url, conn.getHeaderField("Location"));
                    continue;
                }
                if (status != 200) throw new IOException("HTTP " + status);
                try (InputStream input = conn.getInputStream()) {
                    byte[] buffer = new byte[32768];
                    for (int n; (n = input.read(buffer)) != -1;) {
                        if (progress != null) progress.checkCancelled();
                        limit -= n;
                        if (limit < 0) throw new IOException("Response too large");
                        out.write(buffer, 0, n);
                        if (progress != null) progress.progress(total-limit,total);
                    }
                }
                return;
            } finally {
                conn.disconnect();
            }
        }
        throw new IOException("Too many redirects");
    }

    private static void install(Activity activity, File apk) {
        openFile(activity,FileProvider.getUriForFile(activity, activity.getPackageName() + ".fileprovider", apk),
            "application/vnd.android.package-archive");
    }

    static void openFile(Activity activity, Uri uri, String mime) {
        boolean apk = "application/vnd.android.package-archive".equals(mime);
        try {
            if (apk && Build.VERSION.SDK_INT >= 26 && !activity.getPackageManager().canRequestPackageInstalls()) {
                new AlertDialog.Builder(activity)
                    .setMessage("请在系统设置中允许此应用安装更新，然后返回并点击继续安装。")
                    .setNegativeButton("取消", null)
                    .setPositiveButton("继续安装", (d, which) -> openFile(activity,uri,mime))
                    .show();
                activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + activity.getPackageName())));
                return;
            }
            activity.startActivity(new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri,mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        } catch (RuntimeException e) {
            message(activity, apk ? "无法打开系统安装界面，请检查安装权限" : "文件已移动或没有可用的打开方式");
        }
    }
}
