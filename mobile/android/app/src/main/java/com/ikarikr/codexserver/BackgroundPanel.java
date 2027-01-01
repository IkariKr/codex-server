package com.ikarikr.codexserver;

import android.app.NotificationManager;
import android.content.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.View;
import android.widget.*;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.widget.SwitchCompat;
import java.util.Locale;
import java.util.function.Consumer;

final class BackgroundPanel {
    private static final String[][] GUIDES = {
        {"vivo / iQOO","vivo|iqoo","电池 → 后台耗电管理 → 允许后台高耗电。可在 i 管家 → 权限管理中允许自启动。"},
        {"小米 / Redmi / POCO","xiaomi|redmi|poco","应用管理 → Codex Server → 省电策略 → 无限制，并允许后台自启动。"},
        {"华为 / 荣耀","huawei|honor","电池 → 应用启动管理 → 手动管理，允许自启动和后台活动。"},
        {"OPPO / 一加 / realme","oppo|oneplus|realme","电池 → 应用耗电管理 → 允许后台活动。在应用管理中检查自启动。"},
        {"三星","samsung","电池 → 后台使用限制 → 从不自动休眠的应用，添加 Codex Server。"}
    };

    private static void open(Context c,Intent intent) {
        try { c.startActivity(intent); }
        catch (ActivityNotFoundException | SecurityException e) {
            Toast.makeText(c,"请在系统设置中搜索 Codex Server",Toast.LENGTH_LONG).show();
        }
    }

    private static TextView text(LinearLayout list,String value,int size) {
        TextView v = new TextView(list.getContext());
        v.setText(value);
        v.setTextSize(size);
        v.setPadding(0,16,0,16);
        list.addView(v);
        return v;
    }

    static AlertDialog show(SessionActivity c,Consumer<Boolean> toggle) {
        SharedPreferences p = NativeAlerts.prefs(c);
        ScrollView scroll = new ScrollView(c);
        LinearLayout list = new LinearLayout(c);
        list.setOrientation(LinearLayout.VERTICAL);
        int pad = (int)(24*c.getResources().getDisplayMetrics().density);
        list.setPadding(pad,0,pad,pad);
        scroll.addView(list);
        AlertDialog dialog = new AlertDialog.Builder(c).setTitle("后台运行").setView(scroll)
            .setPositiveButton("完成",null).create();
        SwitchCompat live = new SwitchCompat(c);
        live.setText("实时通知");
        live.setChecked(p.getBoolean("live",false) && p.getBoolean("notify",false));
        list.addView(live);
        live.setOnCheckedChangeListener((v,on)->{
            toggle.accept(on);
            if (on && !c.getSystemService(NotificationManager.class).areNotificationsEnabled()) dialog.dismiss();
        });
        text(list,"开启后显示常驻通知，可能增加耗电。系统限制运行时改为定期检查。关闭不影响电脑上的任务。",14);
        TextView state = text(list,"",14);
        TextView notification = text(list,"",16);
        notification.setOnClickListener(v->open(c,Build.VERSION.SDK_INT>=26 ?
            new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE,c.getPackageName()) :
            details(c)));
        TextView battery = text(list,"",16);
        battery.setOnClickListener(v->open(c,new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        TextView app = text(list,"后台耗电与自启动设置   ›",16);
        app.setOnClickListener(v->{
            // Manufacturer settings activities vary across ROM versions.
            String[][] targets = {
                {"com.vivo.abe","com.vivo.applicationbehaviorengine.ui.ExcessivePowerManagerActivity"},
                {"com.miui.securitycenter","com.miui.permcenter.autostart.AutoStartManagementActivity"},
                {"com.huawei.systemmanager","com.huawei.systemmanager.startupmgr.ui.StartupNormalAppListActivity"},
                {"com.coloros.safecenter","com.coloros.safecenter.permission.startup.StartupAppListActivity"}
            };
            for (String[] target:targets) {
                try {
                    c.startActivity(new Intent().setClassName(target[0],target[1]));
                    return;
                } catch (ActivityNotFoundException | SecurityException ignored) {}
            }
            open(c,details(c));
        });
        text(list,"若提醒经常延迟，可允许后台运行，并在最近任务中打开应用菜单锁定 Codex Server。不同系统版本的入口可能不同。",14);
        String brand = (Build.BRAND+" "+Build.MANUFACTURER).toLowerCase(Locale.ROOT);
        for (int pass=0;pass<2;pass++) {
            for (String[] guide:GUIDES) {
                boolean match = brand.matches(".*("+guide[1]+").*");
                if (match != (pass==0)) continue;
                TextView title = text(list,guide[0]+"   ⌄",16);
                TextView body = text(list,guide[2],14);
                body.setVisibility(match ? View.VISIBLE : View.GONE);
                title.setOnClickListener(v->body.setVisibility(body.isShown()?View.GONE:View.VISIBLE));
            }
        }
        Runnable update = new Runnable() {
            @Override public void run() {
                boolean allowed = c.getSystemService(NotificationManager.class).areNotificationsEnabled();
                boolean exempt = c.getSystemService(PowerManager.class).isIgnoringBatteryOptimizations(c.getPackageName());
                long last = p.getLong("lastSync",0);
                String mode = !allowed || !p.getBoolean("notify",false) ? "通知未开启" :
                    LiveNotifications.running ? "实时服务运行中" : "定期检查";
                state.setText(mode+"\n"+p.getString("result","尚未同步")+"\n最后同步  "+
                    (last==0?"—":java.text.DateFormat.getDateTimeInstance().format(new java.util.Date(last))));
                notification.setText("系统通知  ·  "+(allowed?"已允许":"未允许")+"   ›");
                battery.setText("系统电池优化  ·  "+(exempt?"已豁免":"未豁免")+"   ›");
                state.postDelayed(this,2000);
            }
        };
        dialog.setOnDismissListener(d->state.removeCallbacks(update));
        dialog.show();
        update.run();
        return dialog;
    }

    private static Intent details(Context c) {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+c.getPackageName()));
    }
}
