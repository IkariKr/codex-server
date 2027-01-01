package com.ikarikr.codexserver;

import android.app.*;
import android.content.*;
import android.os.Build;
import android.webkit.CookieManager;
import androidx.core.app.NotificationCompat;
import androidx.work.*;
import org.json.*;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;

public class NativeAlerts extends Worker {
    private static final String CHANNEL = "codex-events";
    private static final String WORK = "codex-poll";
    static final String[] KEYS = {"done","failed","approval","dot"};
    static final String[] LABELS = {"任务完成","任务失败","等待审批或输入","EVA 新消息"};
    static SharedPreferences prefs(Context c) { return c.getSharedPreferences("native",Context.MODE_PRIVATE); }
    static String origin(Context c) { return prefs(c).getString("origin",""); }

    static void select(Context c,String url) {
        if (!url.equals(origin(c))) {
            enable(c,false);
            prefs(c).edit().putString("origin",url).remove("live").remove("cursor").apply();
        }
    }

    static void enable(Context c, boolean on) {
        SharedPreferences p = prefs(c);
        if (!on) {
            p.edit().putBoolean("notify",false).remove("cursor").apply();
            LiveNotifications.stop(c);
            p.edit().remove("lastSync").remove("result").apply();
            WorkManager.getInstance(c).cancelUniqueWork(WORK);
            NotificationManager manager = c.getSystemService(NotificationManager.class);
            for (android.service.notification.StatusBarNotification entry : manager.getActiveNotifications()) {
                if (entry.getTag() == null && (entry.getNotification().flags & Notification.FLAG_FOREGROUND_SERVICE) == 0)
                    manager.cancel(entry.getId());
            }
            return;
        }
        if (Build.VERSION.SDK_INT >= 26) c.getSystemService(NotificationManager.class)
            .createNotificationChannel(new NotificationChannel(CHANNEL,"Codex 消息",NotificationManager.IMPORTANCE_DEFAULT));
        SharedPreferences.Editor edit = p.edit().putBoolean("notify",true);
        if (!p.contains("cursor")) edit.putLong("cursor",-1);
        edit.apply();
        WorkManager.getInstance(c).enqueueUniquePeriodicWork(WORK,ExistingPeriodicWorkPolicy.KEEP,
            new PeriodicWorkRequest.Builder(NativeAlerts.class,15,TimeUnit.MINUTES)
                .setConstraints(new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()).build());
    }

    public NativeAlerts(Context c,WorkerParameters params) { super(c,params); }
    @Override public Result doWork() {
        poll(getApplicationContext());
        return Result.success();
    }

    // The worker and live session share a cursor. Never persist a second copy of login cookies.
    static void poll(Context c) {
        if (!LiveNotifications.running) fetch(c,null);
    }

    // Return delay in seconds. A negative value suspends live sync until the next foreground visit.
    static synchronized int fetch(Context c, LiveNotifications live) {
        SharedPreferences p = prefs(c);
        String url = origin(c);
        if (!p.getBoolean("notify",false) || url.isEmpty() ||
            !c.getSystemService(NotificationManager.class).areNotificationsEnabled()) return -1;
        HttpURLConnection conn = null;
        try {
            String endpoint = url + "/api/native/events";
            long cursor = p.getLong("cursor",-1);
            conn = (HttpURLConnection)new URL(endpoint + "?preview=1" + (live == null ? "" : "&wait=1") + (cursor < 0 ? "" : "&after="+cursor)).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(6000);
            conn.setReadTimeout(live == null ? 8000 : 35000);
            if (live != null && !live.attach(conn)) return -1;
            conn.setUseCaches(false);
            conn.setRequestProperty("Origin",url);
            conn.setRequestProperty("User-Agent",p.getString("agent","Codex Server Android"));
            String cookie = CookieManager.getInstance().getCookie(endpoint);
            if (cookie != null) conn.setRequestProperty("Cookie",cookie);
            int status=conn.getResponseCode();
            if (!url.equals(origin(c)) || !p.getBoolean("notify",false) || (live != null && live.closed)) return -1;
            if (status!=200) {
                p.edit().putString("result",status==401 || status==403 ? "登录已失效，请重新登录" : "通知接口返回 HTTP "+status).apply();
                return status==401 || status==403 ? -1 : 0;
            }
            ByteArrayOutputStream data = new ByteArrayOutputStream();
            try (InputStream in = conn.getInputStream()) {
                byte[] buf = new byte[4096];
                for (int n; (n=in.read(buf))!=-1;) {
                    if (data.size()+n>262144) return -1;
                    data.write(buf,0,n);
                }
            }
            JSONObject response = new JSONObject(data.toString("UTF-8"));
            JSONArray events = response.getJSONArray("events");
            if (!url.equals(origin(c)) || !p.getBoolean("notify",false) || (live != null && live.closed)) return -1;
            for (int i=0;i<events.length();i++) {
                JSONObject item = events.getJSONObject(i);
                for (int k=0;k<KEYS.length;k++) {
                    if (KEYS[k].equals(item.optString("kind")) && p.getBoolean(KEYS[k],true))
                        post(c,url,item,k);
                }
            }
            p.edit().putLong("cursor",response.getLong("cursor")).putString("result","通知接口已连接")
                .putLong("lastSync",System.currentTimeMillis()).apply();
            return response.optBoolean("longPoll") ? 1 : 8;
        } catch (IOException | JSONException | SecurityException ignored) {
            if (!url.equals(origin(c)) || (live != null && live.closed)) return -1;
            p.edit().putString("result","无法读取通知，请检查网络和服务端版本").apply();
            return 0;
        } finally {
            if (live != null) live.attach(null);
            if (conn!=null) conn.disconnect();
        }
    }

    static String test(Context c) {
        NotificationManager manager=c.getSystemService(NotificationManager.class);
        if (!prefs(c).getBoolean("notify",false) || !manager.areNotificationsEnabled()) return "请先允许系统通知";
        if (Build.VERSION.SDK_INT>=26 && (manager.getNotificationChannel(CHANNEL)==null ||
            manager.getNotificationChannel(CHANNEL).getImportance()==NotificationManager.IMPORTANCE_NONE))
            return "请在系统设置中开启 Codex 消息通知类别";
        poll(c);
        String result=prefs(c).getString("result","尚未连接");
        manager.notify(1,new NotificationCompat.Builder(c,CHANNEL).setSmallIcon(R.drawable.notify)
            .setContentTitle("Codex 测试通知").setContentText(result).setAutoCancel(true).build());
        return result;
    }

    private static void post(Context c,String url,JSONObject item,int k) {
        String target = k==3 ? "dot" : item.optString("thread","");
        if (!target.matches("[a-zA-Z0-9_-]{1,128}")) target="";
        int id = (int)item.optLong("id");
        Intent open = new Intent(c,SessionActivity.class).putExtra("origin",url).putExtra("target",target);
        PendingIntent tap = PendingIntent.getActivity(c,id,open,PendingIntent.FLAG_UPDATE_CURRENT|PendingIntent.FLAG_IMMUTABLE);
        String preview = k == 3 ? item.optString("preview", "").trim() : "";
        String body = preview.isEmpty() ? LABELS[k] : preview;
        Notification notification = new NotificationCompat.Builder(c,CHANNEL)
            .setSmallIcon(R.drawable.notify).setContentTitle(preview.isEmpty() ? "Codex Server" : "EVA").setContentText(body)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
            .setVisibility(preview.isEmpty() || prefs(c).getBoolean("lock",false) ? NotificationCompat.VISIBILITY_PRIVATE : NotificationCompat.VISIBILITY_PUBLIC).setAutoCancel(true).setContentIntent(tap).build();
        c.getSystemService(NotificationManager.class).notify(id,notification);
    }
}
