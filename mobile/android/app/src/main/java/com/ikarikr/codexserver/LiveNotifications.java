package com.ikarikr.codexserver;

import android.app.*;
import android.content.*;
import android.net.*;
import android.os.*;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import java.net.HttpURLConnection;
import java.util.concurrent.*;

public final class LiveNotifications extends Service {
    static volatile boolean running;
    volatile boolean closed;
    private volatile HttpURLConnection current;
    private final ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor();
    private ScheduledFuture<?> next;
    private int failures;
    private Network network;
    private final ConnectivityManager.NetworkCallback callback = new ConnectivityManager.NetworkCallback() {
        @Override public void onAvailable(Network n) {
            if (network != null && !network.equals(n)) reconnect();
            network = n;
        }
        @Override public void onLost(Network n) {
            if (n.equals(network)) reconnect();
        }
    };

    private static boolean enabled(Context c) {
        SharedPreferences p = NativeAlerts.prefs(c);
        return p.getBoolean("live",false) && p.getBoolean("notify",false)
            && !NativeAlerts.origin(c).isEmpty() && c.getSystemService(NotificationManager.class).areNotificationsEnabled();
    }

    static void start(Context c) {
        if (!running && enabled(c)) {
            try {
                ContextCompat.startForegroundService(c,new Intent(c,LiveNotifications.class));
            } catch (IllegalStateException | SecurityException e) {
                NativeAlerts.prefs(c).edit().putString("result","系统限制后台运行，已转为定期检查").apply();
            }
        }
    }

    static void stop(Context c) { c.stopService(new Intent(c,LiveNotifications.class)); }

    @Override public int onStartCommand(Intent intent,int flags,int id) {
        if (running) return START_NOT_STICKY;
        String channel = "codex-sync";
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager.class).createNotificationChannel(
            new NotificationChannel(channel,"后台运行",NotificationManager.IMPORTANCE_LOW));
        PendingIntent tap = PendingIntent.getActivity(this,0,new Intent(this,LauncherActivity.class),PendingIntent.FLAG_IMMUTABLE);
        Notification notice = new NotificationCompat.Builder(this,channel).setSmallIcon(R.drawable.notify)
            .setContentTitle("Codex Server · 后台运行").setContentText("正在同步任务和 EVA 消息")
            .setOngoing(true).setSilent(true).setContentIntent(tap).build();
        try {
            startForeground(987654,notice);
            if (!enabled(this)) { stopSelf(); return START_NOT_STICKY; }
            getSystemService(ConnectivityManager.class).registerDefaultNetworkCallback(callback);
        } catch (RuntimeException e) {
            NativeAlerts.prefs(this).edit().putString("result","实时服务受限，已转为定期检查").apply();
            stopSelf();
            return START_NOT_STICKY;
        }
        running = true;
        schedule(0);
        return START_NOT_STICKY;
    }

    boolean attach(HttpURLConnection conn) {
        current = conn;
        return !closed;
    }

    private synchronized void schedule(int seconds) {
        if (closed || (next != null && !next.isDone())) return;
        next = executor.schedule(this::sync,seconds,TimeUnit.SECONDS);
    }

    private void sync() {
        synchronized (this) { next = null; }
        if (closed) return;
        int delay = NativeAlerts.fetch(this,this);
        if (delay < 0) { stopSelf(); return; }
        if (delay == 0) delay = retrySeconds(++failures);
        else failures = 0;
        schedule(delay);
    }

    static int retrySeconds(int failureCount) {
        return 1 << Math.min(failureCount,6);
    }

    private synchronized void reconnect() {
        if (closed) return;
        HttpURLConnection conn = current;
        if (conn != null) conn.disconnect();
        if (next != null) next.cancel(false);
        schedule(0);
    }

    @Override public void onTimeout(int startId,int type) {
        NativeAlerts.prefs(this).edit().putString("result","已达到系统后台时限，转为定期检查").apply();
        stopSelf();
    }

    @Override public synchronized void onDestroy() {
        closed = true;
        if (running) getSystemService(ConnectivityManager.class).unregisterNetworkCallback(callback);
        running = false;
        executor.shutdownNow();
        HttpURLConnection conn = current;
        if (conn != null) new Thread(conn::disconnect,"sync-close").start();
        super.onDestroy();
    }

    @Override public IBinder onBind(Intent intent) { return null; }
}
