package com.ikarikr.codexserver;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override protected void onCreate(Bundle state) {
        registerPlugin(ServerPlugin.class);
        super.onCreate(state);
    }
}
