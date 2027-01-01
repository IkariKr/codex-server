package com.ikarikr.codexserver;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class DownloadProgressTest {
    @Test public void apkDownloadsUseSystemInstallerEvenWithUppercaseExtension() {
        assertEquals("application/vnd.android.package-archive",Sharing.mime("Codex Server.APK"));
    }

    @Test public void handlesUnknownSizeAndReservesCompletionForValidation() {
        assertEquals(-1,DownloadProgress.percent(0,0));
        assertEquals(-1,DownloadProgress.percent(400,-1));
        assertEquals(50,DownloadProgress.percent(1L<<33,1L<<34));
        assertEquals(99,DownloadProgress.percent(1024,1024));
    }
}
