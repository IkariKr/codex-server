package auth

import (
	"net"
	"net/http"
	"strings"
)

// ParseTrustedProxies parses CIDR or single IP strings into net.IPNet entries.
func ParseTrustedProxies(raw []string) ([]*net.IPNet, error) {
	nets := make([]*net.IPNet, 0, len(raw))
	for _, item := range raw {
		trimmed := strings.TrimSpace(item)
		if trimmed == "" {
			continue
		}
		if !strings.Contains(trimmed, "/") {
			ip := net.ParseIP(trimmed)
			if ip == nil {
				return nil, &net.ParseError{Type: "IP address", Text: trimmed}
			}
			mask := net.CIDRMask(32, 32)
			if ip.To4() == nil {
				mask = net.CIDRMask(128, 128)
			}
			nets = append(nets, &net.IPNet{IP: ip, Mask: mask})
			continue
		}
		_, ipNet, err := net.ParseCIDR(trimmed)
		if err != nil {
			return nil, err
		}
		nets = append(nets, ipNet)
	}
	return nets, nil
}

// ClientIP extracts the client IP, honoring X-Real-IP / X-Forwarded-For only from trusted proxies.
func ClientIP(r *http.Request, trusted []*net.IPNet) string {
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	peerIP := net.ParseIP(host)
	if peerIP != nil && isTrusted(peerIP, trusted) {
		if xReal := strings.TrimSpace(r.Header.Get("X-Real-IP")); xReal != "" {
			if ip := net.ParseIP(xReal); ip != nil {
				return ip.String()
			}
		}
		if xff := strings.TrimSpace(r.Header.Get("X-Forwarded-For")); xff != "" {
			parts := strings.Split(xff, ",")
			for i := len(parts) - 1; i >= 0; i-- {
				candidate := strings.TrimSpace(parts[i])
				if ip := net.ParseIP(candidate); ip != nil && !isTrusted(ip, trusted) {
					return ip.String()
				}
			}
			if first := strings.TrimSpace(parts[0]); first != "" {
				if ip := net.ParseIP(first); ip != nil {
					return ip.String()
				}
			}
		}
	}
	if peerIP != nil {
		return peerIP.String()
	}
	return host
}

// IsHTTPS checks whether the request arrived over TLS directly or via a trusted HTTPS proxy.
func IsHTTPS(r *http.Request, trusted []*net.IPNet) bool {
	if r.TLS != nil {
		return true
	}
	host, _, err := net.SplitHostPort(strings.TrimSpace(r.RemoteAddr))
	if err != nil {
		host = strings.TrimSpace(r.RemoteAddr)
	}
	peerIP := net.ParseIP(host)
	if peerIP != nil && isTrusted(peerIP, trusted) {
		proto := strings.ToLower(strings.TrimSpace(strings.Split(r.Header.Get("X-Forwarded-Proto"), ",")[0]))
		return proto == "https"
	}
	return false
}

// IsLoopbackAddr reports whether a host or host:port listen address refers strictly to loopback.
func IsLoopbackAddr(addr string) bool {
	host := strings.TrimSpace(addr)
	if h, _, err := net.SplitHostPort(host); err == nil {
		host = h
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(host)
	return ip != nil && ip.IsLoopback()
}

// IsTrustedPeer reports whether remoteAddr belongs to one of the configured trusted proxy networks.
func IsTrustedPeer(remoteAddr string, trusted []*net.IPNet) bool {
	host, _, err := net.SplitHostPort(strings.TrimSpace(remoteAddr))
	if err != nil {
		host = strings.TrimSpace(remoteAddr)
	}
	peerIP := net.ParseIP(host)
	return peerIP != nil && isTrusted(peerIP, trusted)
}

func isTrusted(ip net.IP, trusted []*net.IPNet) bool {
	for _, n := range trusted {
		if n.Contains(ip) {
			return true
		}
	}
	return false
}
