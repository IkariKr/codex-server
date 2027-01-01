package com.ikarikr.codexserver;

import android.app.Dialog;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.Window;
import android.view.WindowManager;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import java.util.ArrayList;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import static android.view.ViewGroup.LayoutParams.*;

final class DeviceSheet extends Dialog {
    static final String PREFIX = "server.name.";
    private final SessionActivity host;
    private final String current;
    private final SharedPreferences prefs;
    private final LinearLayout rows;
    private AlertDialog confirmation;
    private boolean switching;
    private final int foreground, muted;
    private final boolean dark;
    private TextView currentStatus;
    private Boolean connected;

    static int[] parseColors(String message) {
        if (message.length() > 26) return null;
        String[] parts = message.split(",",-1);
        if (parts.length != 3) return null;
        int[] colors = new int[3];
        for (int i=0;i<3;i++) {
            if (!parts[i].matches("[0-9]{1,8}")) return null;
            int value = Integer.parseInt(parts[i]);
            if (value > 0xffffff) return null;
            colors[i] = 0xff000000 | value;
        }
        return colors;
    }

    void setConnected(boolean online) {
        connected = online;
        if (currentStatus != null) status(currentStatus,online ? "在线" : "未连接");
    }

    private void status(TextView view, String state) {
        view.setText(state);
        view.setTextColor("在线".equals(state) ? (dark ? 0xff34d399 : 0xff047857) : muted);
    }

    private final ScheduledExecutorService probes = Executors.newScheduledThreadPool(4);

    DeviceSheet(SessionActivity activity, String origin, int[] colors, Boolean socket) {
        super(activity, androidx.appcompat.R.style.Theme_AppCompat_DayNight_Dialog);
        host = activity;
        current = origin;
        prefs = NativeAlerts.prefs(host);
        requestWindowFeature(Window.FEATURE_NO_TITLE);
        Window window = getWindow();
        window.setGravity(Gravity.BOTTOM);
        window.setBackgroundDrawableResource(android.R.color.transparent);
        window.setWindowAnimations(R.style.DeviceSheetMotion);
        window.addFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND);
        window.setDimAmount(.48f);
        if (prefs.getBoolean("lock", false)) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        setCanceledOnTouchOutside(true);
        LinearLayout panel = column();
        GradientDrawable surface = new GradientDrawable();
        connected = socket;
        int mode = host.getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK;
        dark = colors == null ? mode == android.content.res.Configuration.UI_MODE_NIGHT_YES
            : androidx.core.graphics.ColorUtils.calculateLuminance(colors[0]) < .4;
        surface.setColor(colors == null ? (dark ? 0xff17171c : 0xfff9fafb) : colors[0]);
        foreground = colors == null ? (dark ? Color.WHITE : 0xff18181b) : colors[1];
        muted = colors == null ? (dark ? 0xffaaa9ae : 0xff52525b) : colors[2];
        float r = dp(22);
        surface.setCornerRadii(new float[]{r,r,r,r,0,0,0,0});
        panel.setBackground(surface);
        panel.setPadding(dp(12),dp(8),dp(12),dp(12));
        LinearLayout header = new LinearLayout(getContext());
        header.addView(label("连接设备",18), new LinearLayout.LayoutParams(0,dp(52),1));
        TextView close = label("×",23);
        close.setContentDescription("关闭");
        close.setOnClickListener(v -> dismiss());
        header.addView(close,dp(48),dp(52));
        panel.addView(header);
        rows = column();
        ScrollView scroll = new ScrollView(getContext());
        scroll.addView(rows);
        panel.addView(scroll,new LinearLayout.LayoutParams(MATCH_PARENT,0,1));
        TextView add = label("＋  新增设备",16);
        add.setOnClickListener(v -> {
            dismiss();
            host.startActivity(new Intent(host,MainActivity.class).putExtra("adding",true));
        });
        panel.addView(add,MATCH_PARENT,dp(54));
        setContentView(panel);
        window.setLayout(Math.min(dp(500),host.getResources().getDisplayMetrics().widthPixels),
            Math.min(dp(520), Math.round(host.getResources().getDisplayMetrics().heightPixels * .60f)));
        render();
    }

    private int dp(int value) { return Math.round(value * host.getResources().getDisplayMetrics().density); }
    private LinearLayout column() {
        LinearLayout box = new LinearLayout(getContext());
        box.setOrientation(LinearLayout.VERTICAL);
        return box;
    }
    private TextView label(String text, int size) {
        TextView view = new TextView(getContext());
        view.setText(text);
        view.setTextColor(foreground);
        view.setTextSize(size);
        view.setSingleLine();
        view.setEllipsize(TextUtils.TruncateAt.END);
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setPadding(dp(10),0,dp(10),0);
        return view;
    }
    private static String probe(String url) {
        HttpURLConnection conn = null;
        try {
            String endpoint = ServerOrigin.parse(url)+"/api/health";
            conn = (HttpURLConnection)new URL(endpoint).openConnection();
            String cookie = android.webkit.CookieManager.getInstance().getCookie(endpoint);
            if (cookie != null) conn.setRequestProperty("Cookie",cookie);
            conn.setConnectTimeout(3000);
            conn.setReadTimeout(3500);
            conn.setUseCaches(false);
            conn.setInstanceFollowRedirects(false);
            int code = conn.getResponseCode();
            if (code == 401) return "需登录";
            if (code == 403) return "无权限";
            if (code != 200) return "HTTP "+code;
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(conn.getInputStream(), "UTF-8"))) {
                StringBuilder body = new StringBuilder();
                char[] buf = new char[512];
                int n;
                while ((n=reader.read(buf))!=-1) {
                    if (body.length()+n>8192) return "无法确认";
                    body.append(buf,0,n);
                }
                JSONObject data = new JSONObject(body.toString());
                return data.optBoolean("ok") && data.has("authEnabled") ? "在线" : "无法确认";
            }
        } catch (java.io.IOException e) {
            return "离线";
        } catch (IllegalArgumentException | org.json.JSONException e) {
            return "无法确认";
        } finally {
            if (conn!=null) conn.disconnect();
        }
    }

    private void render() {
        rows.removeAllViews();
        ArrayList<String> urls = new ArrayList<>();
        urls.add(current);
        for (String key : prefs.getAll().keySet()) {
            if (key.startsWith(PREFIX) && !key.equals(PREFIX+current)) urls.add(key.substring(PREFIX.length()));
        }
        for (String url : urls) {
            boolean active = current.equals(url);
            LinearLayout row = new LinearLayout(getContext());
            LinearLayout info = column();
            info.setGravity(Gravity.CENTER_VERTICAL);
            String name = prefs.getString(PREFIX+url,"");
            info.addView(label(name.isEmpty() ? android.net.Uri.parse(url).getHost() : name,16));
            TextView detail = label(url,13);
            detail.setTextColor(muted);
            info.addView(detail);
            info.setOnClickListener(v -> {
                if (switching) return;
                if (active) { dismiss(); return; }
                String origin = ServerOrigin.parse(url);
                switching = true;
                detail.setText("连接中…");
                probes.execute(() -> {
                    String error = ConnectionCheck.check(origin, android.webkit.CookieManager.getInstance().getCookie(origin + "/"));
                    host.runOnUiThread(() -> {
                        switching = false;
                        if (!isShowing() || host.isDestroyed() || host.isFinishing()) return;
                        if (error != null || !getWindow().getDecorView().hasWindowFocus()) {
                            detail.setText(error != null ? error : url);
                            return;
                        }
                        dismiss();
                        ServerPlugin.connect(host, origin);
                    });
                });
            });
            row.addView(info,new LinearLayout.LayoutParams(0,dp(68),1));
            TextView state = label("检测中",12);
            state.setPadding(0,0,0,0);
            row.addView(state,WRAP_CONTENT,dp(68));
            if (active) currentStatus = state;
            if (active && connected != null) setConnected(connected);
            java.util.concurrent.ScheduledFuture<?> task = active && connected != null ? null :
                probes.scheduleWithFixedDelay(()->{
                    String result = probe(url);
                    host.runOnUiThread(()->{
                        if (isShowing() && (!active || connected == null)) status(state,result);
                    });
                },0,15,TimeUnit.SECONDS);
            TextView action = label(active ? "✓ 当前" : "删除",14);
            if (!active) {
                action.setTextColor(dark ? 0xfffb7185 : 0xffbe123c);
                action.setOnClickListener(v -> {
                    if (switching) return;
                    confirmation = new AlertDialog.Builder(host, dark ? androidx.appcompat.R.style.Theme_AppCompat_Dialog_Alert : androidx.appcompat.R.style.Theme_AppCompat_Light_Dialog_Alert).setTitle("删除设备？")
                        .setMessage("仅从本机移除连接记录，不删除会话。\n"+url)
                        .setNegativeButton("取消",null).setPositiveButton("删除",(d,i)->{
                            prefs.edit().remove(PREFIX+url).apply();
                            if (task != null) task.cancel(true);
                            rows.removeView(row);
                        }).show();
                });
            }
            row.addView(action,WRAP_CONTENT,dp(68));
            rows.addView(row);
        }
    }

    @Override public void dismiss() {
        probes.shutdownNow();
        if (confirmation != null) confirmation.dismiss();
        super.dismiss();
    }
}
