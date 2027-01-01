package com.ikarikr.codexserver;

import org.junit.Test;
import static org.junit.Assert.assertEquals;

public class LiveNotificationsTest {
    @Test public void retryBackoffIsBounded() {
        assertEquals(2, LiveNotifications.retrySeconds(1));
        assertEquals(8, LiveNotifications.retrySeconds(3));
        assertEquals(64, LiveNotifications.retrySeconds(100));
    }
}
