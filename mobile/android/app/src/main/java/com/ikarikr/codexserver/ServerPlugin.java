package com.ikarikr.codexserver;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Server")
public class ServerPlugin extends Plugin {
    @PluginMethod public void current(PluginCall call) {
        JSObject result = new JSObject();
        result.put("origin", NativeAlerts.origin(getActivity()));
        result.put("adding", getActivity().getIntent().getBooleanExtra("adding", false));
        call.resolve(result);
    }

    @PluginMethod public void open(PluginCall call) {
        final String origin;
        try {
            origin = ServerOrigin.parse(call.getString("address", ""));
        } catch (IllegalArgumentException e) {
            call.reject("请输入完整的 HTTPS 地址或局域网 HTTP 地址，不含路径、账号或参数。");
            return;
        }
        var host = getActivity();
        new Thread(() -> {
            String error = ConnectionCheck.check(origin, android.webkit.CookieManager.getInstance().getCookie(origin + "/"));
            host.runOnUiThread(() -> {
                if (host.isDestroyed() || host.isFinishing()) return;
                if (error != null || !host.hasWindowFocus()) {
                    call.reject(error != null ? error : "连接已中断，请重试。");
                    return;
                }
                connect(host, origin);
                host.finish();
                JSObject result = new JSObject();
                result.put("origin", origin);
                call.resolve(result);
            });
        }, "server-connect").start();
    }

    static void connect(android.app.Activity host, String origin) {
        String previous = NativeAlerts.origin(host);
        Intent session = new Intent(host, SessionActivity.class).putExtra("origin", origin);
        if (!previous.isEmpty() && !previous.equals(origin)) {
            // A different server needs a new WebView and origin-scoped bridge.
            session.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        }
        NativeAlerts.select(host, origin);
        host.startActivity(session);
    }
}
