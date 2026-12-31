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
            String previous = NativeAlerts.origin(getActivity());
            Intent session = new Intent(getActivity(), SessionActivity.class).putExtra("origin", origin);
            if (!previous.isEmpty() && !previous.equals(origin)) {
                // A different server needs a new WebView and origin-scoped bridge.
                session.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            }
            NativeAlerts.select(getActivity(), origin);
            getActivity().startActivity(session);
            getActivity().finish();
            JSObject result = new JSObject();
            result.put("origin", origin);
            call.resolve(result);
        });
    }
}
