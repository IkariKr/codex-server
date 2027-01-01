package com.ikarikr.codexserver;

import java.net.ServerSocket;
import java.nio.charset.StandardCharsets;
import org.junit.Test;
import static org.junit.Assert.*;

public class ConnectionCheckTest {
    private String check(String response) throws Exception {
        try (ServerSocket server = new ServerSocket(0, 1, java.net.InetAddress.getByName("127.0.0.1"))) {
            Thread responder = new Thread(() -> {
                try (var client = server.accept()) {
                    if (response == null) client.setSoLinger(true, 0);
                    else {
                        var reader = new java.io.BufferedReader(new java.io.InputStreamReader(client.getInputStream()));
                        while (!reader.readLine().isEmpty()) {}
                        client.getOutputStream().write(response.getBytes(StandardCharsets.UTF_8));
                    }
                    server.close();
                } catch (java.io.IOException e) { throw new AssertionError(e); }
            });
            String origin = "http://127.0.0.1:" + server.getLocalPort();
            responder.start();
            String result = ConnectionCheck.check(origin, null);
            responder.join();
            return result;
        }
    }

    @Test public void acceptsLoginPage() throws Exception {
        assertNull(check("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<html>Login</html>"));
    }

    @Test public void rejectsFailures() throws Exception {
        assertNotNull(check(null));
        assertNotNull(check("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 100\r\n\r\n<html>"));
        assertNotNull(check("HTTP/1.1 503 Unavailable\r\n\r\n"));
        assertNotNull(check("HTTP/1.1 302 Found\r\nLocation: /redirect\r\n\r\n"));
        assertNotNull(check("HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\r\n"));
    }
}
