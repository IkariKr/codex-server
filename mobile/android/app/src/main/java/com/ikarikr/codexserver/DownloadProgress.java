package com.ikarikr.codexserver;

import android.app.*;
import android.content.Intent;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.SystemClock;
import android.text.TextUtils;
import android.text.format.Formatter;
import android.view.*;
import android.widget.*;
import androidx.core.app.NotificationCompat;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.net.HttpURLConnection;
import android.net.Uri;
import org.json.JSONObject;

/** One transfer per instance. The file and update workers can run concurrently. */
final class DownloadProgress {
    private static final String CHANNEL = "downloads";
    private final String tag = UUID.randomUUID().toString();
    private final Activity activity;
    private final NotificationManager manager;
    private final boolean update;
    private final String name;
    private static final ConcurrentHashMap<String,DownloadProgress> active = new ConcurrentHashMap<>();
    private final Intent action;
    private volatile HttpURLConnection connection;
    private volatile boolean cancelled;
    private volatile boolean cancellable = true;
    private volatile String failure = "请检查网络、登录状态和保存位置。";
    private AlertDialog dialog;
    private ProgressBar detailBar;
    private int currentPercent = -1;
    private String status = "准备下载";
    private long nextRefresh;
    private LinearLayout panel;
    private ProgressBar bar;
    private TextView label;

    DownloadProgress(Activity activity, String name, boolean update, JSONObject request, Uri output) {
        this.activity = activity;
        this.name = name;
        this.update = update;
        action = new Intent(activity,SessionActivity.class)
            .putExtra("origin",NativeAlerts.origin(activity)).putExtra("download",tag)
            .putExtra("name",name).putExtra("update",update);
        if (update) {
            action.putExtra("asset",request.toString());
            failure = "请检查网络或重新获取更新包。";
        } else {
            action.putExtra("file",output).putExtra("path",request.optString("path"))
                .putExtra("threadId",request.optString("threadId"));
        }
        manager = activity.getSystemService(NotificationManager.class);
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(new NotificationChannel(CHANNEL,"下载结果",NotificationManager.IMPORTANCE_DEFAULT));
            manager.createNotificationChannel(new NotificationChannel("transfers","下载进度",NotificationManager.IMPORTANCE_LOW));
        }
        active.put(tag,this);
        progress(0,-1);
    }

    static int percent(long bytes,long total) {
        if (total <= 0) return -1;
        // Reserve completion for successful close and validation.
        return (int)Math.min(99,100.0 * bytes / total);
    }

    void progress(long bytes,long total) {
        long now = SystemClock.elapsedRealtime();
        if (now < nextRefresh) return;
        if (bytes > 0) nextRefresh = now + 350;
        int value = percent(bytes,total);
        String amount = Formatter.formatShortFileSize(activity,bytes);
        if (value >= 0) amount = value+"%  ·  "+amount+" / "+Formatter.formatShortFileSize(activity,total);
        show(update ? "正在下载更新" : "正在下载",amount,value);
    }

    void track(HttpURLConnection http) throws java.io.InterruptedIOException {
        connection = http;
        checkCancelled();
    }

    void checkCancelled() throws java.io.InterruptedIOException {
        if (cancelled) throw new java.io.InterruptedIOException();
    }

    synchronized void seal() throws java.io.InterruptedIOException {
        checkCancelled();
        cancellable = false;
    }

    void reason(String text) { failure = text; }
    boolean cancelled() { return cancelled; }

    static void cancel(String id) {
        DownloadProgress task = active.get(id);
        if (task != null) task.cancel();
    }

    private synchronized void cancel() {
        if (!cancellable || cancelled) return;
        cancelled = true;
        manager.cancel(tag,1);
        activity.runOnUiThread(()->{
            if (dialog != null && dialog.isShowing()) dialog.dismiss();
            if (label != null) label.setText("正在取消…");
        });
        HttpURLConnection http = connection;
        if (http != null) new Thread(http::disconnect,"download-cancel").start();
    }

    private void details(Activity host) {
        if (dialog != null && dialog.isShowing()) return;
        detailBar = new ProgressBar(host,null,android.R.attr.progressBarStyleHorizontal);
        int pad = Math.round(24 * host.getResources().getDisplayMetrics().density);
        detailBar.setPadding(pad,0,pad,0);
        detailBar.setIndeterminate(currentPercent < 0);
        detailBar.setProgress(Math.max(0,currentPercent));
        AlertDialog.Builder builder = new AlertDialog.Builder(host).setTitle(name).setMessage(status).setView(detailBar)
            .setPositiveButton("收起",null);
        if (cancellable) builder.setNegativeButton("取消下载",(d,i)->cancel());
        dialog = builder.show();
        dialog.setOnDismissListener(d -> {
            if (dialog == d) { dialog = null; detailBar = null; }
        });
    }

    static void handle(Activity host,Intent intent,Sharing sharing) {
        String id = intent.getStringExtra("download");
        if (id == null) return;
        intent.removeExtra("download");
        String name = intent.getStringExtra("name");
        boolean update = intent.getBooleanExtra("update",false);
        if (!intent.getBooleanExtra("done",false)) {
            DownloadProgress task = active.get(id);
            if (task != null) task.details(host);
            else Toast.makeText(host,"下载已结束或中断",Toast.LENGTH_SHORT).show();
        } else if (intent.hasExtra("failure")) {
            new AlertDialog.Builder(host).setTitle("下载失败").setMessage(name+"\n"+intent.getStringExtra("failure"))
                .setNegativeButton("关闭",null).setPositiveButton("重试",(d,i)->{
                    if (update) Updates.check(host,true);
                    else sharing.retry(intent);
                }).show();
        } else if (update) {
            Updates.review(host,intent.getStringExtra("asset"));
        } else {
            Uri file = intent.getParcelableExtra("file");
            if (file == null || !"content".equals(file.getScheme())) return;
            Updates.openFile(host,file,Sharing.mime(name));
        }
    }

    void verifying() { show("正在校验更新包","",-1); }

    private void show(String title,String amount,int value) {
        if (cancelled) return;
        publish(title,amount,false,value);
        activity.runOnUiThread(() -> {
            if (activity.isDestroyed() || activity.isFinishing()) return;
            if (cancelled) return;
            currentPercent = value;
            if (detailBar != null) {
                detailBar.setIndeterminate(value < 0);
                detailBar.setProgress(Math.max(0,value));
            }
            status = title+"  "+amount;
            if (dialog != null && dialog.isShowing()) dialog.setMessage(status);
            if (panel == null) {
                int dp = Math.round(16 * activity.getResources().getDisplayMetrics().density);
                panel = new LinearLayout(activity);
                panel.setOnClickListener(v->details(activity));
                panel.setOrientation(LinearLayout.VERTICAL);
                panel.setPadding(dp,dp,dp,dp);
                GradientDrawable bg = new GradientDrawable();
                bg.setColor(0xf21c1c21);
                bg.setCornerRadius(dp);
                panel.setBackground(bg);
                panel.setElevation(dp);
                label = new TextView(activity);
                label.setTextColor(0xffffffff);
                label.setSingleLine();
                label.setEllipsize(TextUtils.TruncateAt.END);
                panel.addView(label);
                bar = new ProgressBar(activity,null,android.R.attr.progressBarStyleHorizontal);
                bar.setMax(100);
                panel.addView(bar);
                FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM);
                params.setMargins(dp,0,dp,dp * (update ? 13 : 7));
                activity.addContentView(panel,params);
            }
            label.setText(title+"  "+amount+"  "+name);
            bar.setIndeterminate(value < 0);
            if (value >= 0) bar.setProgress(value);
        });
    }

    synchronized void finish(boolean success) {
        cancellable = false;
        active.remove(tag);
        activity.runOnUiThread(() -> {
            if (dialog != null && dialog.isShowing()) dialog.dismiss();
            if (panel != null && panel.getParent() instanceof ViewGroup parent) parent.removeView(panel);
        });
        manager.cancel(tag,1);
        if (cancelled) return;
        if (!success) action.putExtra("failure",failure);
        String title = update ? (success ? "更新已下载并通过校验" : "更新下载或校验失败")
                              : (success ? "下载完成" : "下载失败");
        publish(title,"",true,0);
    }

    private synchronized void publish(String title,String amount,boolean done,int value) {
        if (cancelled || !manager.areNotificationsEnabled()) return;
        NotificationCompat.Builder b = new NotificationCompat.Builder(activity,done ? CHANNEL : "transfers")
            .setSmallIcon(R.drawable.notify).setContentTitle(title)
            .setContentText(amount.isEmpty() ? name : amount+"  "+name)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setOngoing(!done).setAutoCancel(done);
        if (!done) b.setSilent(true).setOnlyAlertOnce(true).setProgress(100,Math.max(0,value),value < 0)
            .setTimeoutAfter(90000);
        Intent open = new Intent(action).setAction(tag+(done ? ".result" : ".progress")).putExtra("done",done);
        b.setContentIntent(PendingIntent.getActivity(activity,0,open,PendingIntent.FLAG_IMMUTABLE));
        if (!done && cancellable) {
            Intent cancel = new Intent(activity,CancelDownload.class).setAction(tag);
            b.addAction(android.R.drawable.ic_menu_close_clear_cancel,"取消下载",
                PendingIntent.getBroadcast(activity,0,cancel,PendingIntent.FLAG_IMMUTABLE));
        }
        try { manager.notify(tag,done ? 2 : 1,b.build()); }
        catch (SecurityException ignored) { /* Permission can change mid-transfer. */ }
    }
}
