package auth

import (
	"sync"
	"time"
)

type failRecord struct {
	failures    int
	windowStart time.Time
	lockedUntil time.Time
}

// RateLimiter tracks failed login attempts per IP using a fixed 15-minute window
// and temporarily locks repeated failures.
type RateLimiter struct {
	mu          sync.Mutex
	maxAttempts int
	window      time.Duration
	lockout     time.Duration
	maxEntries  int
	records     map[string]*failRecord
	nowFn       func() time.Time
}

// NewRateLimiter constructs a per-IP login failure limiter.
func NewRateLimiter(maxAttempts int, window, lockout time.Duration) *RateLimiter {
	if maxAttempts <= 0 {
		maxAttempts = 5
	}
	if window <= 0 {
		window = 15 * time.Minute
	}
	if lockout <= 0 {
		lockout = 15 * time.Minute
	}
	return &RateLimiter{
		maxAttempts: maxAttempts,
		window:      window,
		lockout:     lockout,
		maxEntries:  10000,
		records:     make(map[string]*failRecord),
		nowFn:       time.Now,
	}
}

// Check returns remaining lockout duration if the IP is currently blocked.
func (rl *RateLimiter) Check(ip string) time.Duration {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := rl.nowFn()
	rec, ok := rl.records[ip]
	if !ok {
		return 0
	}
	if !rec.lockedUntil.IsZero() && rec.lockedUntil.After(now) {
		return rec.lockedUntil.Sub(now)
	}
	if rl.isExpiredLocked(rec, now) {
		delete(rl.records, ip)
	}
	return 0
}

// RecordFailure increments failure count for an IP and applies lockout when threshold is reached.
func (rl *RateLimiter) RecordFailure(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	now := rl.nowFn()
	if len(rl.records) >= rl.maxEntries {
		rl.pruneExpiredLocked(now)
	}
	rec, ok := rl.records[ip]
	if !ok || now.Sub(rec.windowStart) > rl.window {
		if !ok && len(rl.records) >= rl.maxEntries {
			// Evict oldest arbitrary entry to keep memory bounded.
			for k := range rl.records {
				delete(rl.records, k)
				break
			}
		}
		rec = &failRecord{windowStart: now}
		rl.records[ip] = rec
	}
	rec.failures++
	if rec.failures >= rl.maxAttempts {
		rec.lockedUntil = now.Add(rl.lockout)
	}
}

// Clear resets failure state for an IP after a successful login.
func (rl *RateLimiter) Clear(ip string) {
	rl.mu.Lock()
	defer rl.mu.Unlock()
	delete(rl.records, ip)
}

func (rl *RateLimiter) isExpiredLocked(rec *failRecord, now time.Time) bool {
	if !rec.lockedUntil.IsZero() {
		return !rec.lockedUntil.After(now)
	}
	return now.Sub(rec.windowStart) > rl.window
}

func (rl *RateLimiter) pruneExpiredLocked(now time.Time) {
	for k, rec := range rl.records {
		if rl.isExpiredLocked(rec, now) {
			delete(rl.records, k)
		}
	}
}
