package com.ikarikr.codexserver;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Process;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import org.json.JSONObject;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.concurrent.*;

final class Sharing {
    private static final int MAX_FILES = 16;
    private static final int MAX_BYTES = 64 << 20;
    private static final String PORT = "CodexFiles";
    private final AppCompatActivity activity;
    private final WebView web;
    private final String origin;
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final ActivityResultLauncher<Intent> save;
    private final Semaphore ack = new Semaphore(0);
    private JavaScriptReplyProxy page;
    private ClipData pending;
    private String caption;
    private boolean receiving;
    private Uri pendingSave;
    private JSONObject exporting;
    private boolean closed;

    static void forward(Activity activity, Intent intent, String origin) {
        try {
            boolean multiple = Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction());
            if (!multiple && !Intent.ACTION_SEND.equals(intent.getAction())) return;
            // Build a new intent. Never pass through arbitrary extras, components or URI grants.
            ArrayList<Uri> items = multiple ? intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM) : new ArrayList<>();
            if (items == null) items = new ArrayList<>();
            if (!multiple && intent.hasExtra(Intent.EXTRA_STREAM)) items.add(intent.getParcelableExtra(Intent.EXTRA_STREAM));
            if (items.isEmpty() && intent.getClipData() != null) {
                ClipData clip = intent.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri uri = clip.getItemAt(i).getUri();
                    if (uri != null) items.add(uri);
                }
            }
            CharSequence extra = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
            String text = extra == null ? "" : extra.toString();
            if (items.size() > MAX_FILES || text.length() > 65536 || (items.isEmpty() && text.isEmpty()))
                throw new IllegalArgumentException();
            Intent target = new Intent(activity, SessionActivity.class)
                .putExtra("origin", ServerOrigin.parse(origin)).putExtra("sharedText", text);
            ClipData files = null;
            for (Uri uri : items) {
                if (uri == null || !"content".equals(uri.getScheme()) ||
                    (activity.getPackageName() + ".fileprovider").equals(uri.getAuthority()) ||
                    activity.checkUriPermission(uri, Process.myPid(), Process.myUid(),
                        Intent.FLAG_GRANT_READ_URI_PERMISSION) != PackageManager.PERMISSION_GRANTED)
                    throw new SecurityException();
                if (files == null) files = ClipData.newRawUri("files", uri);
                else files.addItem(new ClipData.Item(uri));
            }
            if (files != null) {
                target.setClipData(files);
                target.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            }
            activity.startActivity(target);
        } catch (RuntimeException e) {
            Toast.makeText(activity, "无法读取分享内容，请检查文件授权，最多选择 16 个文件", Toast.LENGTH_LONG).show();
        }
    }

    Sharing(AppCompatActivity activity, WebView web, String origin) {
        this.activity = activity;
        this.web = web;
        this.origin = origin;
        ActivityResultLauncher<String> permission = activity.registerForActivityResult(
            new ActivityResultContracts.RequestPermission(), granted -> {
                if (pendingSave != null && exporting != null && !closed) export(pendingSave);
                pendingSave = null;
            });
        save = activity.registerForActivityResult(new ActivityResultContracts.StartActivityForResult(), result -> {
            Uri uri = result.getData() == null ? null : result.getData().getData();
            if (result.getResultCode() == Activity.RESULT_OK && uri != null && "content".equals(uri.getScheme())
                    && !(activity.getPackageName() + ".fileprovider").equals(uri.getAuthority()) && exporting != null) {
                android.content.SharedPreferences prefs = NativeAlerts.prefs(activity);
                if (android.os.Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("downloadAsked",false)
                        && activity.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    prefs.edit().putBoolean("downloadAsked",true).apply();
                    pendingSave = uri;
                    permission.launch(android.Manifest.permission.POST_NOTIFICATIONS);
                } else export(uri);
            } else exporting = null;
        });
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return;
        WebViewCompat.addWebMessageListener(web, PORT, Collections.singleton(origin),
            (view, message, source, main, reply) -> {
                if (!main || closed || !ServerOrigin.matches(origin, source.toString())) return;
                try {
                    String data = message.getData();
                    if (data == null || data.length() > 65536) return;
                    JSONObject request = new JSONObject(data);
                    switch (request.getString("action")) {
                        case "ready":
                            page = reply;
                            confirmIncoming();
                            break;
                        case "ack":
                            if (receiving && ack.availablePermits() == 0) ack.release();
                            break;
                        case "save":
                        case "share":
                            if (activity.hasWindowFocus() && exporting == null) requestExport(request);
                            break;
                    }
                } catch (Exception ignored) {
                    toast("无法处理文件请求");
                }
            });
    }

    void receive(Intent intent) {
        if (intent == null || !intent.hasExtra("sharedText")) return;
        if (!origin.equals(intent.getStringExtra("origin")) || receiving || caption != null) {
            toast("服务器已切换或正在接收文件，请重新分享");
            return;
        }
        caption = intent.getStringExtra("sharedText");
        pending = intent.getClipData();
        intent.removeExtra("sharedText");
        intent.setClipData(null);
        confirmIncoming();
    }

    private void confirmIncoming() {
        if (caption == null || page == null || closed) return;
        String text = caption;
        ClipData files = pending;
        JavaScriptReplyProxy destination = page;
        caption = null;
        pending = null;
        receiving = true;
        new AlertDialog.Builder(activity).setTitle("添加到当前会话草稿？")
            .setMessage(origin + "\n\n" + (files == null ? "" : files.getItemCount() + " 个文件将上传到此服务器。")
                + (text.isEmpty() ? "" : "文字将追加到草稿。") + "不会自动发送消息。")
            .setPositiveButton("添加", (d,w) -> worker.execute(() -> transfer(destination, text, files)))
            .setNegativeButton("取消", (d,w) -> receiving = false)
            .setOnCancelListener(d -> receiving = false).show();
    }

    // Backpressure keeps even a large share from queuing dozens of megabytes in WebView IPC.
    private void send(JavaScriptReplyProxy destination, JSONObject data) throws Exception {
        ack.drainPermits();
        activity.runOnUiThread(() -> { if (!closed) destination.postMessage(data.toString()); });
        if (!ack.tryAcquire(15, TimeUnit.SECONDS)) throw new IOException();
    }

    private void transfer(JavaScriptReplyProxy destination, String text, ClipData files) {
        try {
            send(destination, new JSONObject().put("type", "start"));
            int total = 0;
            byte[] bytes = new byte[96 * 1024];
            for (int i = 0; files != null && i < files.getItemCount(); i++) {
                Uri uri = files.getItemAt(i).getUri();
                String name = "attachment-" + (i + 1);
                try (Cursor cursor = activity.getContentResolver().query(uri,
                    new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
                    if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0)) name = safeName(cursor.getString(0));
                }
                try (InputStream input = activity.getContentResolver().openInputStream(uri)) {
                    if (input == null) throw new IOException();
                    int n;
                    while ((n = input.read(bytes)) != -1) {
                        total += n;
                        if (total > MAX_BYTES) throw new IOException();
                        send(destination, new JSONObject().put("type","chunk")
                            .put("data", Base64.encodeToString(bytes, 0, n, Base64.NO_WRAP)));
                    }
                }
                send(destination, new JSONObject().put("type","file").put("name",name)
                    .put("mime",activity.getContentResolver().getType(uri)));
            }
            send(destination, new JSONObject().put("type","end").put("text",text));
        } catch (Exception e) {
            activity.runOnUiThread(() -> {
                if (!closed) {
                    destination.postMessage("{\"type\":\"cancel\"}");
                    toast("分享失败，请检查文件权限和网络，文件合计不能超过 64 MiB");
                }
            });
        } finally {
            activity.runOnUiThread(() -> receiving = false);
        }
    }

    private static String safeName(String input) {
        String name = input.replace('/', '_').replace((char)92,'_').replaceAll("[\\p{Cc}\\p{Cf}]", "_").trim();
        if (name.isEmpty() || name.equals(".") || name.equals("..")) return "attachment";
        return name.length() > 100 ? name.substring(name.length()-100) : name;
    }

    static String mime(String name) {
        if (name.toLowerCase(Locale.ROOT).endsWith(".apk")) return "application/vnd.android.package-archive";
        String ext = name.substring(name.lastIndexOf('.') + 1).toLowerCase(Locale.ROOT);
        String type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return type == null ? "application/octet-stream" : type;
    }

    void retry(Intent intent) {
        if (closed || exporting != null) { toast("请等待当前下载结束"); return; }
        try {
            requestExport(new JSONObject().put("action","save").put("name",intent.getStringExtra("name"))
                .put("threadId",intent.getStringExtra("threadId")).put("path",intent.getStringExtra("path")));
        } catch (Exception e) { toast("无法重试，请重新选择文件"); }
    }

    private void requestExport(JSONObject request) throws Exception {
        String name = safeName(request.getString("name"));
        if (request.getString("threadId").isEmpty() || request.getString("path").isEmpty()) return;
        exporting = request;
        if ("save".equals(request.getString("action"))) {
            try {
                save.launch(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(mime(name)).putExtra(Intent.EXTRA_TITLE, name));
            } catch (RuntimeException e) {
                exporting = null;
                throw e;
            }
        } else {
            new AlertDialog.Builder(activity).setTitle("分享文件")
                .setMessage("从 " + origin + " 获取并分享 " + name + "？")
                .setPositiveButton("继续", (d,w) -> export(null))
                .setNegativeButton("取消", (d,w) -> exporting = null)
                .setOnCancelListener(d -> exporting = null).show();
        }
    }

    private void export(Uri output) {
        JSONObject request = exporting;
        String name = safeName(request.optString("name"));
        String endpoint = origin + "/api/files/download";
        String cookie = CookieManager.getInstance().getCookie(endpoint);
        String agent = web.getSettings().getUserAgentString();
        worker.execute(() -> {
            HttpURLConnection http = null;
            File temporary = null;
            DownloadProgress progress = output == null ? null : new DownloadProgress(activity,name,false,request,output);
            try {
                http = (HttpURLConnection) new URL(endpoint).openConnection();
                if (progress != null) progress.track(http);
                http.setInstanceFollowRedirects(false);
                http.setRequestMethod("POST");
                http.setConnectTimeout(15000);
                http.setReadTimeout(30000);
                http.setRequestProperty("User-Agent", agent);
                http.setRequestProperty("Origin", origin);
                http.setRequestProperty("Content-Type", "application/json");
                if (cookie != null) http.setRequestProperty("Cookie", cookie);
                http.setDoOutput(true);
                try (OutputStream body = http.getOutputStream()) {
                    body.write(new JSONObject().put("threadId", request.getString("threadId"))
                        .put("path", request.getString("path")).toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = http.getResponseCode();
                if (status != 200 && progress != null) progress.reason(status == 401 || status == 403
                    ? "请检查登录状态和访问权限。" : "服务器返回 HTTP "+status);
                if (status != 200 ||
                    !"attachment".equalsIgnoreCase(http.getHeaderField("Content-Disposition").split(";")[0]))
                    throw new IOException();
                if (output == null) {
                    File dir = new File(activity.getCacheDir(), "shares");
                    dir.mkdirs();
                    File[] old = dir.listFiles();
                    if (old != null) for (File file : old)
                        if (file.isFile() && file.lastModified() < System.currentTimeMillis() - 86400000L) file.delete();
                    temporary = File.createTempFile("out-", ".tmp", dir);
                }
                if (progress != null) progress.checkCancelled();
                long totalBytes = http.getContentLengthLong();
                long size = 0;
                try (InputStream input = http.getInputStream();
                     OutputStream dest = output == null ? new FileOutputStream(temporary)
                         : activity.getContentResolver().openOutputStream(output, "wt")) {
                    if (dest == null) throw new IOException();
                    byte[] bytes = new byte[65536];
                    int n;
                    while ((n = input.read(bytes)) != -1) {
                        if (Thread.interrupted()) throw new InterruptedIOException();
                        if (progress != null) progress.checkCancelled();
                        dest.write(bytes,0,n);
                        size += n;
                        if (progress != null) progress.progress(size,totalBytes);
                    }
                }
                if (totalBytes >= 0 && size != totalBytes) throw new IOException();
                if (temporary != null) {
                    Uri uri = FileProvider.getUriForFile(activity, activity.getPackageName()+".fileprovider", temporary, name);
                    activity.runOnUiThread(() -> {
                        if (closed) return;
                        Intent share = new Intent(Intent.ACTION_SEND).setType(mime(name))
                            .putExtra(Intent.EXTRA_STREAM,uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        share.setClipData(ClipData.newRawUri(name, uri));
                        activity.startActivity(Intent.createChooser(share, "分享文件"));
                    });
                } else {
                    progress.seal();
                    progress.finish(true);
                    activity.runOnUiThread(() -> toast("已保存 " + name));
                }
            } catch (Exception e) {
                if (progress != null) progress.finish(false);
                if (temporary != null) temporary.delete();
                activity.runOnUiThread(() -> toast(progress != null && progress.cancelled()
                    ? "已取消下载" : "文件获取失败，请检查登录状态和保存位置"));
            } finally {
                if (http != null) http.disconnect();
                activity.runOnUiThread(() -> exporting = null);
            }
        });
    }

    private void toast(String text) {
        if (!closed) Toast.makeText(activity, text, Toast.LENGTH_LONG).show();
    }

    void close() {
        closed = true;
        worker.shutdownNow();
    }
}
