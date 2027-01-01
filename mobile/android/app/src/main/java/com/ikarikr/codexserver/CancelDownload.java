package com.ikarikr.codexserver;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class CancelDownload extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        if (intent.getAction() != null) DownloadProgress.cancel(intent.getAction());
    }
}
