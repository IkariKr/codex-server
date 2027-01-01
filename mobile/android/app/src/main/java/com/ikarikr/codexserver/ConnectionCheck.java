package com.ikarikr.codexserver;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.util.Locale;
import javax.net.ssl.SSLException;

final class ConnectionCheck {
    // Check the page WebView will actually open. API endpoints may require login.
    static String check(String origin, String cookie) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(origin + "/").openConnection();
            connection.setConnectTimeout(4000);
            connection.setReadTimeout(4000);
            connection.setUseCaches(false);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "text/html");
            if (cookie != null) connection.setRequestProperty("Cookie", cookie);
            int code = connection.getResponseCode();
            if (code >= 300 && code < 400) return "地址发生跳转，请填写最终地址。";
            if (code == 401 || code == 403) return "服务器拒绝访问，请检查登录权限。";
            if (code != 200) return "服务器响应异常（HTTP " + code + "）。";
            String type = connection.getContentType();
            if (type == null || !type.toLowerCase(Locale.ROOT).startsWith("text/html"))
                return "该地址没有返回登录页或会话页面。";
            try (InputStream body = connection.getInputStream()) {
                byte[] buffer = new byte[4096];
                int total = 0;
                long deadline = System.nanoTime() + 4_000_000_000L;
                for (int n; (n = body.read(buffer)) != -1;) {
                    total += n;
                    if (total > 1024 * 1024) return "入口页面过大，请检查服务器地址。";
                    if (System.nanoTime() > deadline) throw new SocketTimeoutException();
                }
                int expected = connection.getContentLength();
                if (expected >= 0 && total != expected) return "连接中断，请重试。";
                return total == 0 ? "服务器返回了空页面。" : null;
            }
        } catch (SocketTimeoutException e) {
            return "连接超时，请稍后重试。";
        } catch (SSLException e) {
            return "安全连接失败，请检查服务器证书。";
        } catch (IOException | IllegalArgumentException e) {
            return "无法连接，请检查网络和服务器地址后重试。";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
