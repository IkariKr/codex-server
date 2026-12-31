package com.ikarikr.codexserver;

import java.net.URI;
import java.util.Locale;

final class ServerOrigin {
    static String parse(String address) {
        URI uri = URI.create(address);
        String host = uri.getHost();
        if (host == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null ||
            uri.getRawFragment() != null || !uri.getRawPath().matches("/?") ||
            uri.getPort() == 0 || uri.getPort() > 65535) throw new IllegalArgumentException();
        host = host.toLowerCase(Locale.ROOT);
        String scheme = uri.getScheme();
        boolean secure = "https".equalsIgnoreCase(scheme);
        if (!secure && !("http".equalsIgnoreCase(scheme) && privateAddress(host))) {
            throw new IllegalArgumentException();
        }
        if (host.equals("launcher.invalid") || host.equals("localhost") || host.startsWith("127.") ||
            host.equals("[::1]") || host.contains("%")) throw new IllegalArgumentException();
        int port = uri.getPort();
        return (secure ? "https://" : "http://") + host +
            (port == -1 || port == (secure ? 443 : 80) ? "" : ":" + port);
    }

    private static boolean privateAddress(String host) {
        String[] parts = host.split("[.]", -1);
        if (parts.length != 4) return false;
        for (String part : parts) {
            if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255) return false;
        }
        int a = Integer.parseInt(parts[0]), b = Integer.parseInt(parts[1]);
        return a == 10 || a == 192 && b == 168 || a == 172 && b >= 16 && b <= 31 ||
            a == 100 && b >= 64 && b <= 127;
    }

    static boolean matches(String origin, String url) {
        try {
            URI uri = URI.create(url);
            return origin.equals(parse(uri.getScheme() + "://" + uri.getRawAuthority()));
        } catch (IllegalArgumentException e) {
            return false;
        }
    }
}
