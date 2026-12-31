package com.ikarikr.codexserver;

import org.junit.Test;
import static org.junit.Assert.*;

public class ServerOriginTest {
    @Test public void acceptsServerRoots() {
        assertEquals("https://example.com", ServerOrigin.parse("HTTPS://Example.com:443/"));
        for (String ip : new String[]{"192.168.0.1","10.0.2.2","172.31.1.10","100.64.0.10"}) {
            String base = "http://" + ip + ":8790";
            assertEquals(base, ServerOrigin.parse(base + "/"));
        }
    }

    @Test public void rejectsUnsafeOrNonRootAddresses() {
        for (String url : new String[]{"http://example.com", "http://192.168.1.1.example.com",
            "http://172.32.0.1", "http://010.0.0.1", "http://10.0.0.256", "https://example.com:99999",
            "https://user:pw@example.com", "https://example.com/?key=x", "https://example.com/path",
            "https://example.com/#x", "file:///etc", "javascript:alert(1)", "https://launcher.invalid"}) {
            assertThrows(url, IllegalArgumentException.class, () -> ServerOrigin.parse(url));
        }
    }

    @Test public void navigationChecksFullOrigin() {
        String base = "https://example.com";
        assertTrue(ServerOrigin.matches(base, base + ":443/path?q=x"));
        assertFalse(ServerOrigin.matches(base, base + ".other.test"));
        assertFalse(ServerOrigin.matches(base, base + ":8443"));
        assertFalse(ServerOrigin.matches(base, "http://example.com"));
        assertFalse(ServerOrigin.matches(base, "intent://example.com"));
    }
}
