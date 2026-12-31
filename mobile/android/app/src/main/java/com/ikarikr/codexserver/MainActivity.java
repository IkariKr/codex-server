package com.ikarikr.codexserver;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    boolean freshLaunch;

    @Override protected void onCreate(Bundle state) {
        freshLaunch = state == null;
        registerPlugin(ServerPlugin.class);
        super.onCreate(state);
    }
}
