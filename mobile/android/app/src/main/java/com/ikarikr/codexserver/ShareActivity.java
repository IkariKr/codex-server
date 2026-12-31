package com.ikarikr.codexserver;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.widget.Toast;

public class ShareActivity extends Activity {
    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        String origin = NativeAlerts.origin(this);
        Intent intent = getIntent();
        try {
            if (origin.isEmpty()) {
                Toast.makeText(this,"请先连接 Codex Server，然后重新分享",Toast.LENGTH_LONG).show();
                startActivity(new Intent(this,MainActivity.class));
            } else if (Intent.ACTION_SEND.equals(intent.getAction()) || Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                Sharing.forward(this, intent, origin);
            }
        } catch (RuntimeException e) {
            Toast.makeText(this,"无法读取分享内容",Toast.LENGTH_SHORT).show();
        } finally {
            finish();
        }
    }
}
