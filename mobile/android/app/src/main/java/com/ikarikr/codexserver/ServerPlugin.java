package com.ikarikr.codexserver;

import android.content.Intent;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "Server")
public class ServerPlugin extends Plugin {
    @PluginMethod public void shouldResume(PluginCall call) {
        MainActivity activity = (MainActivity) getActivity();
        JSObject result = new JSObject();
        result.put("resume", activity.freshLaunch);
        activity.freshLaunch = false;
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
        getActivity().runOnUiThread(() -> {
            NativeAlerts.select(getActivity(), origin);
            getActivity().startActivity(new Intent(getActivity(), SessionActivity.class).putExtra("origin", origin).putExtra("settings", call.getBoolean("settings", false)));
            JSObject result = new JSObject();
            result.put("origin", origin);
            call.resolve(result);
        });
    }
}
