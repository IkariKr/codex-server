package com.ikarikr.codexserver;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

public class LauncherActivity extends Activity {
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        String origin = NativeAlerts.origin(this);
        startActivity(origin.isEmpty()
            ? new Intent(this, MainActivity.class)
            : new Intent(this, SessionActivity.class).putExtra("origin", origin));
        finish();
    }
}
