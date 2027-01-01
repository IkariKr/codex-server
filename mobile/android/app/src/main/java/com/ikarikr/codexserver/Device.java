package com.ikarikr.codexserver;

import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.Toast;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.util.Collections;
import java.util.concurrent.*;

final class Device {
    private final SessionActivity activity;
    private final SharedPreferences prefs;
    private final WebView web;
    private final Sharing sharing;
    private final String origin;
    private final ActivityResultLauncher<String> permission;
    private final ScheduledExecutorService polling = Executors.newSingleThreadScheduledExecutor();
    private final BiometricPrompt biometric;
    private boolean locked, prompting, enabling, started;
    private volatile boolean resumed;
    private AlertDialog settings;
    private DeviceSheet devices;
    private Boolean socketOpen;
    private int[] sheetColors;
    private String target;
    private JavaScriptReplyProxy page;

    Device(SessionActivity host, WebView browser, String server) {
        activity=host;
        web=browser;
        origin=server;
        prefs=NativeAlerts.prefs(host);
        prefs.edit().putString("agent",web.getSettings().getUserAgentString()).apply();
        sharing=new Sharing(host,web,origin);
        permission=host.registerForActivityResult(new ActivityResultContracts.RequestPermission(), granted -> {
            if (!origin.equals(NativeAlerts.origin(host))) return;
            NativeAlerts.enable(host,granted);
            if (!granted) toast("请在系统设置中允许通知");
            else refresh();
        });
        biometric=new BiometricPrompt(host,ContextCompat.getMainExecutor(host),new BiometricPrompt.AuthenticationCallback(){
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result) {
                prompting=false;
                if (enabling) {
                    enabling=false;
                    prefs.edit().putBoolean("lock",true).apply();
                    secure(true);
                    toast("应用锁已开启");
                }
                if (resumed) { locked=false; open(); }
            }
            @Override public void onAuthenticationError(int code,CharSequence message) {
                prompting=false;
                enabling=false;
                if (locked) activity.finish();
                else toast(message.toString());
            }
        });
        if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Keep the saved address book in native UI, outside the remote page.
            WebViewCompat.addWebMessageListener(web,"CodexHosts",Collections.singleton(origin),
                (view,message,source,main,reply)->{
                    if (!main || locked || !origin.equals(NativeAlerts.origin(activity))) return;
                    String data = message.getData();
                    if (data != null && data.startsWith("name:") && data.length() <= 260) {
                        prefs.edit().putString(DeviceSheet.PREFIX + origin, data.substring(5)).apply();
                    } else if ("socket:open".equals(data) || "socket:closed".equals(data)) {
                        socketOpen = "socket:open".equals(data);
                        if (devices != null && devices.isShowing()) devices.setConnected(socketOpen);
                    } else if (data != null && data.startsWith("colors:")) {
                        sheetColors = DeviceSheet.parseColors(data.substring(7));
                    } else if ("open".equals(data)) showDevices();
                });
            WebViewCompat.addWebMessageListener(web,"CodexDevice",Collections.singleton(origin),
                (view,message,source,main,reply)->{
                    if (!main) return;
                    if ("ready".equals(message.getData())) {
                        page=reply;
                        if (!prefs.contains(DeviceSheet.PREFIX+origin)) prefs.edit().putString(DeviceSheet.PREFIX+origin,"").apply();
                    }
                    if (locked || !resumed) return;
                    if ("settings".equals(message.getData())) settings();
                    if ("ready".equals(message.getData())) { deliver(); offerNotifications(); refresh(); }
                });
        }
        locked=prefs.getBoolean("lock",false);
        secure(locked);
        web.setVisibility(WebView.INVISIBLE);
    }

    private void toast(String text) { Toast.makeText(activity,text,Toast.LENGTH_SHORT).show(); }

    private void secure(boolean on) {
        if (on) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
    }

    private void authenticate(boolean enable) {
        if (prompting) return;
        int mode=BiometricManager.Authenticators.BIOMETRIC_STRONG;
        if (Build.VERSION.SDK_INT>=30) mode |= BiometricManager.Authenticators.DEVICE_CREDENTIAL;
        if (BiometricManager.from(activity).canAuthenticate(mode)!=BiometricManager.BIOMETRIC_SUCCESS) {
            toast("请先在系统设置中配置可用的生物识别或锁屏凭据");
            if (locked) activity.finish();
            return;
        }
        enabling=enable;
        prompting=true;
        BiometricPrompt.PromptInfo.Builder prompt=new BiometricPrompt.PromptInfo.Builder()
            .setTitle(enable ? "开启 Codex 应用锁" : "解锁 Codex Server").setAllowedAuthenticators(mode);
        if (Build.VERSION.SDK_INT<30) prompt.setNegativeButtonText("取消");
        biometric.authenticate(prompt.build());
    }

    private void refresh() {
        if (resumed && page != null) LiveNotifications.start(activity);
        if (!prefs.getBoolean("live",false) && !polling.isShutdown())
            polling.execute(()->NativeAlerts.poll(activity.getApplicationContext()));
    }

    private void offerNotifications() {
        if (page==null || prefs.contains("notifyAsked") || prefs.getBoolean("notify",false)
            || (settings!=null && settings.isShowing())) return;
        prefs.edit().putBoolean("notifyAsked",true).apply();
        new AlertDialog.Builder(activity).setTitle("开启消息通知？")
            .setMessage("任务完成、失败、待审批和 EVA 消息都会提醒。实时模式会显示常驻通知并增加耗电，普通模式在后台可能延迟。")
            .setNegativeButton("暂不开启",null)
            .setNeutralButton("普通通知",(d,i)->setLive(false))
            .setPositiveButton("实时通知",(d,i)->setLive(true)).show();
    }

    private void setLive(boolean on) {
        prefs.edit().putBoolean("live",on).putBoolean("notifyAsked",true).apply();
        if (!on) LiveNotifications.stop(activity);
        if (on || !prefs.getBoolean("notify",false)) enableNotifications();
    }

    private void enableNotifications() {
        if (Build.VERSION.SDK_INT>=33 && !activity.getSystemService(NotificationManager.class).areNotificationsEnabled())
            permission.launch(android.Manifest.permission.POST_NOTIFICATIONS);
        else {
            NativeAlerts.enable(activity,true);
            refresh();
        }
    }

    void showDevices() {
        if (locked || !resumed || (devices != null && devices.isShowing())) return;
        devices = new DeviceSheet(activity, origin, sheetColors, socketOpen);
        devices.show();
    }

    void settings() {
        if (settings!=null && settings.isShowing()) return;
        String[] items={"系统通知","任务完成","任务失败","等待审批或输入","EVA 新消息","切到后台后锁定","自动检查更新"};
        boolean[] values=new boolean[items.length];
        values[0]=prefs.getBoolean("notify",false) && activity.getSystemService(NotificationManager.class).areNotificationsEnabled();
        for(int i=0;i<4;i++) values[i+1]=prefs.getBoolean(NativeAlerts.KEYS[i],true);
        values[5]=prefs.getBoolean("lock",false);
        values[6]=prefs.getBoolean("updates",true);
        android.widget.Button background = new android.widget.Button(activity);
        background.setText("后台运行   ›");
        background.setOnClickListener(v -> {
            settings.dismiss();
            settings = BackgroundPanel.show(activity, this::setLive);
        });
        settings=new AlertDialog.Builder(activity).setTitle("Android 设置").setView(background)
            .setMultiChoiceItems(items,values,(dialog,index,on)->{
                if (index==0) {
                    prefs.edit().putBoolean("notifyAsked",true).apply();
                    if (on) {
                        dialog.dismiss();
                        enableNotifications();
                    } else NativeAlerts.enable(activity,false);
                } else if (index<=4) {
                    prefs.edit().putBoolean(NativeAlerts.KEYS[index-1],on).apply();
                } else if (index==5) {
                    dialog.dismiss();
                    if (on) authenticate(true);
                    else { prefs.edit().putBoolean("lock",false).apply(); secure(false); }
                } else prefs.edit().putBoolean("updates",on).apply();
            }).setNeutralButton("检查更新",(d,i)->Updates.check(activity,true))
            .setNegativeButton("测试通知",(d,i)->polling.execute(()->{
                String result=NativeAlerts.test(activity.getApplicationContext());
                activity.runOnUiThread(()->toast(result));
            })).setPositiveButton("服务器地址",(d,i)->activity.startActivity(new Intent(activity,MainActivity.class))).show();
    }

    void resume() {
        resumed=true;
        if (!origin.equals(NativeAlerts.origin(activity))) { activity.finish(); return; }
        if (locked) authenticate(false);
        else open();
    }

    private void open() {
        if (locked || !resumed) return;
        web.setVisibility(WebView.VISIBLE);
        if (!started) {
            started=true;
            web.loadUrl(origin+"/");
            polling.scheduleWithFixedDelay(()->{ if (resumed) NativeAlerts.poll(activity.getApplicationContext()); },8,8,TimeUnit.SECONDS);
            if (!activity.getIntent().hasExtra("download") && prefs.getBoolean("updates",true)) Updates.check(activity,false);
        }
        if (page != null) refresh();
        Intent intent=activity.getIntent();
        DownloadProgress.handle(activity,intent,sharing);
        if (intent.hasExtra("target")) {
            target=intent.getStringExtra("target");
            intent.removeExtra("target");
            deliver();
        }
        deliver();
        offerNotifications();
        sharing.receive(intent);
    }

    private void deliver() {
        if (page!=null && target!=null && !locked && resumed) {
            page.postMessage(target);
            target=null;
        }
    }
    void pause() { resumed=false; }
    void stop() {
        if (prefs.getBoolean("lock",false)) {
            locked=true;
            web.setVisibility(WebView.INVISIBLE);
            if (settings!=null) settings.dismiss();
            if (devices!=null) devices.dismiss();
        }
    }
    void close() {
        if (devices!=null) devices.dismiss();
        polling.shutdownNow();
        sharing.close();
    }
}
