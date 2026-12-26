package auth

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const (
	SessionCookieName = "__codex_srv_sid"
	pbkdf2Iterations  = 150000
	defaultSessionTTL = 30 * 24 * time.Hour
)

type storedCredentials struct {
	SaltHex    string `json:"saltHex"`
	HashHex    string `json:"hashHex"`
	Iterations int    `json:"iterations"`
	SecretHex  string `json:"secretHex"`
}

type sessionEntry struct {
	TokenHash string    `json:"tokenHash"`
	ExpiresAt time.Time `json:"expiresAt"`
	CreatedAt time.Time `json:"createdAt"`
}

type persistedSessions struct {
	Sessions []sessionEntry `json:"sessions"`
}

type revokedState struct {
	RevokedBeforeUnixNano int64 `json:"revokedBeforeUnixNano"`
}

// Manager provides password authentication, cookie sessions, and rate limiting.
type Manager struct {
	mu             sync.RWMutex
	noAuth         bool
	dataDir        string
	trustedProxies []*net.IPNet
	creds          *storedCredentials
	sessions       map[string]sessionEntry
	revokedBefore  int64
	lastDiskCheck  time.Time
	lastAuthMod    time.Time
	lastSessMod    time.Time
	lastRevokedMod time.Time
	limiter        *RateLimiter
	verifySem      chan struct{}
	sessionTTL     time.Duration
	nowFn          func() time.Time
	onRevokeToken  func(tokenHash string)
	onRevokeAll    func()
}

// Options configures an auth Manager.
type Options struct {
	DataDir        string
	NoAuth         bool
	TrustedProxies []string
	SessionTTL     time.Duration
	OnRevokeToken  func(tokenHash string)
	OnRevokeAll    func()
}

// NewManager initializes the authentication manager from dataDir.
func NewManager(opts Options) (*Manager, error) {
	trusted, err := ParseTrustedProxies(opts.TrustedProxies)
	if err != nil {
		return nil, fmt.Errorf("invalid trusted proxy: %w", err)
	}
	ttl := opts.SessionTTL
	if ttl <= 0 {
		ttl = defaultSessionTTL
	}
	m := &Manager{
		noAuth:         opts.NoAuth,
		dataDir:        opts.DataDir,
		trustedProxies: trusted,
		sessions:       make(map[string]sessionEntry),
		limiter:        NewRateLimiter(5, 15*time.Minute, 15*time.Minute),
		verifySem:      make(chan struct{}, 8),
		sessionTTL:     ttl,
		nowFn:          time.Now,
		onRevokeToken:  opts.OnRevokeToken,
		onRevokeAll:    opts.OnRevokeAll,
	}
	if !opts.NoAuth {
		if err := m.loadCredentials(); err != nil {
			return nil, err
		}
		if err := m.loadSessions(); err != nil {
			return nil, err
		}
	}
	return m, nil
}

// AuthEnabled reports whether login authentication is enforced.
func (m *Manager) AuthEnabled() bool {
	return !m.noAuth
}

// TrustedProxies returns the configured trusted proxy networks.
func (m *Manager) TrustedProxies() []*net.IPNet {
	return m.trustedProxies
}

// HasPassword reports whether a password has been configured in dataDir.
func (m *Manager) HasPassword() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.creds != nil
}

// SetPassword stores a new PBKDF2-HMAC-SHA256 password hash in dataDir/auth.json (mode 0600)
// and revokes any existing sessions because the session HMAC secret is rotated.
func SetPassword(dataDir, password string) error {
	if len(strings.TrimSpace(password)) < 8 {
		return errors.New("password must be at least 8 characters")
	}
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	salt := make([]byte, 16)
	if _, err := rand.Read(salt); err != nil {
		return err
	}
	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return err
	}
	derived := pbkdf2SHA256([]byte(password), salt, pbkdf2Iterations, 32)
	creds := storedCredentials{
		SaltHex:    hex.EncodeToString(salt),
		HashHex:    hex.EncodeToString(derived),
		Iterations: pbkdf2Iterations,
		SecretHex:  hex.EncodeToString(secret),
	}
	raw, err := json.MarshalIndent(creds, "", "  ")
	if err != nil {
		return err
	}
	authPath := filepath.Join(dataDir, "auth.json")
	if err := writeFileAtomic(authPath, append(raw, '\n'), 0o600); err != nil {
		return err
	}
	return RevokeAllSessions(dataDir)
}

func writeFileAtomic(path string, data []byte, perm os.FileMode) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".tmp-*")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return err
	}
	if err := tmp.Chmod(perm); err != nil && !errors.Is(err, os.ErrPermission) {
		// On Windows chmod 0600 on temp is best-effort; ignore unsupported errors.
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	if err := os.Rename(tmpName, path); err != nil {
		_ = os.Remove(tmpName)
		return err
	}
	return nil
}

func readRevokedBarrier(dataDir string) int64 {
	var maxRevoked int64
	if raw, err := os.ReadFile(filepath.Join(dataDir, "revoked.json")); err == nil {
		var rs revokedState
		if json.Unmarshal(raw, &rs) == nil && rs.RevokedBeforeUnixNano > maxRevoked {
			maxRevoked = rs.RevokedBeforeUnixNano
		}
	}
	return maxRevoked
}

// RevokeAllSessions atomically advances a monotonic revocation barrier in revoked.json
// and clears sessions.json so running server instances cannot overwrite the revocation mark.
func RevokeAllSessions(dataDir string) error {
	if err := os.MkdirAll(dataDir, 0o700); err != nil {
		return err
	}
	prev := readRevokedBarrier(dataDir)
	next := time.Now().UnixNano()
	if next <= prev {
		next = prev + 1
	}
	revRaw, err := json.Marshal(revokedState{RevokedBeforeUnixNano: next})
	if err != nil {
		return err
	}
	if err := writeFileAtomic(filepath.Join(dataDir, "revoked.json"), revRaw, 0o600); err != nil {
		return err
	}
	sessRaw, err := json.Marshal(persistedSessions{Sessions: []sessionEntry{}})
	if err != nil {
		return err
	}
	return writeFileAtomic(filepath.Join(dataDir, "sessions.json"), sessRaw, 0o600)
}

// SyncFromDisk checks auth.json and sessions.json for external password rotations or session revocations.
func (m *Manager) SyncFromDisk() {
	if m.noAuth || m.dataDir == "" {
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncFromDiskLocked(true)
}

func (m *Manager) syncFromDiskLocked(force bool) {
	if m.dataDir == "" {
		return
	}
	now := m.nowFn()
	if !force && now.Sub(m.lastDiskCheck) < time.Second {
		return
	}
	m.lastDiskCheck = now

	if st, err := os.Stat(filepath.Join(m.dataDir, "auth.json")); err == nil && (force || !st.ModTime().Equal(m.lastAuthMod)) {
		prevSecret := ""
		if m.creds != nil {
			prevSecret = m.creds.SecretHex
		}
		if err := m.loadCredentialsLocked(); err == nil && prevSecret != "" && m.creds != nil && m.creds.SecretHex != prevSecret {
			m.sessions = make(map[string]sessionEntry)
			if m.onRevokeAll != nil {
				go m.onRevokeAll()
			}
		}
	}

	m.syncRevokedLocked(force)
}

func (m *Manager) syncRevokedLocked(force bool) {
	if m.dataDir == "" {
		return
	}
	revPath := filepath.Join(m.dataDir, "revoked.json")
	if st, err := os.Stat(revPath); err == nil && (force || !st.ModTime().Equal(m.lastRevokedMod)) {
		m.lastRevokedMod = st.ModTime()
		if barrier := readRevokedBarrier(m.dataDir); barrier > m.revokedBefore {
			m.revokedBefore = barrier
			dropped := false
			for k, s := range m.sessions {
				if s.CreatedAt.UnixNano() <= m.revokedBefore {
					delete(m.sessions, k)
					dropped = true
				}
			}
			if dropped && m.onRevokeAll != nil {
				go m.onRevokeAll()
			}
		}
	}
}

// SessionTokenHash computes the internal session key for a request, if authenticated.
func (m *Manager) SessionTokenHash(r *http.Request) (string, bool) {
	if m.noAuth {
		return "no-auth", true
	}
	cookie, err := r.Cookie(SessionCookieName)
	if err != nil || strings.TrimSpace(cookie.Value) == "" {
		return "", false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncFromDiskLocked(false)
	if m.creds == nil {
		return "", false
	}
	key := hashSessionToken(m.creds.SecretHex, cookie.Value)
	entry, ok := m.sessions[key]
	if !ok {
		return "", false
	}
	if !entry.ExpiresAt.After(m.nowFn()) || (m.revokedBefore > 0 && entry.CreatedAt.UnixNano() <= m.revokedBefore) {
		delete(m.sessions, key)
		_ = m.saveSessionsLocked()
		return "", false
	}
	return key, true
}

// IsSessionActive reports whether a previously issued session token hash is still valid.
func (m *Manager) IsSessionActive(tokenHash string) bool {
	if m.noAuth {
		return true
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncFromDiskLocked(false)
	entry, ok := m.sessions[tokenHash]
	if !ok {
		return false
	}
	if !entry.ExpiresAt.After(m.nowFn()) || (m.revokedBefore > 0 && entry.CreatedAt.UnixNano() <= m.revokedBefore) {
		delete(m.sessions, tokenHash)
		_ = m.saveSessionsLocked()
		return false
	}
	return true
}

// CheckRequest returns true if the request is authorized.
func (m *Manager) CheckRequest(r *http.Request) bool {
	_, ok := m.SessionTokenHash(r)
	return ok
}

// Login validates the password with per-IP rate limiting (and PBKDF2 computed outside the global lock)
// and issues an HttpOnly cookie on success.
func (m *Manager) Login(w http.ResponseWriter, r *http.Request, password string) (int, error) {
	if m.noAuth {
		return http.StatusOK, nil
	}
	ip := ClientIP(r, m.trustedProxies)
	if retry := m.limiter.Check(ip); retry > 0 {
		w.Header().Set("Retry-After", fmt.Sprintf("%d", int(retry.Seconds())+1))
		return http.StatusTooManyRequests, fmt.Errorf("too many failed attempts; retry in %d seconds", int(retry.Seconds())+1)
	}

	// Snapshot credentials by value without holding the lock during PBKDF2 derivation.
	m.mu.Lock()
	m.syncFromDiskLocked(true)
	var credsSnapshot storedCredentials
	hasCreds := m.creds != nil
	if hasCreds {
		credsSnapshot = *m.creds
	}
	m.mu.Unlock()
	if !hasCreds {
		return http.StatusServiceUnavailable, errors.New("no password configured; run 'codex-server passwd'")
	}

	select {
	case m.verifySem <- struct{}{}:
		defer func() { <-m.verifySem }()
	case <-r.Context().Done():
		return http.StatusRequestTimeout, r.Context().Err()
	}

	// Re-check IP rate limiter after waiting on verifySem to prevent concurrent burst bypass.
	if retry := m.limiter.Check(ip); retry > 0 {
		w.Header().Set("Retry-After", fmt.Sprintf("%d", int(retry.Seconds())+1))
		return http.StatusTooManyRequests, fmt.Errorf("too many failed attempts; retry in %d seconds", int(retry.Seconds())+1)
	}

	if !verifyPasswordSnapshot(&credsSnapshot, password) {
		m.limiter.RecordFailure(ip)
		return http.StatusUnauthorized, errors.New("invalid password")
	}
	m.limiter.Clear(ip)

	rawBytes := make([]byte, 32)
	if _, err := rand.Read(rawBytes); err != nil {
		return http.StatusInternalServerError, err
	}
	rawToken := base64.RawURLEncoding.EncodeToString(rawBytes)
	now := m.nowFn()

	m.mu.Lock()
	m.syncFromDiskLocked(true)
	if m.creds == nil ||
		m.creds.SecretHex != credsSnapshot.SecretHex ||
		m.creds.HashHex != credsSnapshot.HashHex ||
		m.creds.SaltHex != credsSnapshot.SaltHex {
		m.mu.Unlock()
		return http.StatusUnauthorized, errors.New("credentials updated; please log in again")
	}
	if m.revokedBefore > 0 && now.UnixNano() <= m.revokedBefore {
		now = time.Unix(0, m.revokedBefore+1)
	}
	tokenHash := hashSessionToken(m.creds.SecretHex, rawToken)
	entry := sessionEntry{
		TokenHash: tokenHash,
		CreatedAt: now,
		ExpiresAt: now.Add(m.sessionTTL),
	}
	m.sessions[tokenHash] = entry
	err := m.saveSessionsLocked()
	m.mu.Unlock()
	if err != nil {
		return http.StatusInternalServerError, err
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    rawToken,
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   IsHTTPS(r, m.trustedProxies),
		MaxAge:   int(m.sessionTTL.Seconds()),
	})
	return http.StatusOK, nil
}

// Logout invalidates the current session cookie and disconnects matching WebSockets.
func (m *Manager) Logout(w http.ResponseWriter, r *http.Request) {
	if !m.noAuth {
		if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
			var tokenHash string
			m.mu.Lock()
			if m.creds != nil {
				tokenHash = hashSessionToken(m.creds.SecretHex, cookie.Value)
				delete(m.sessions, tokenHash)
				_ = m.saveSessionsLocked()
			}
			m.mu.Unlock()
			if tokenHash != "" && m.onRevokeToken != nil {
				m.onRevokeToken(tokenHash)
			}
		}
	}
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Secure:   IsHTTPS(r, m.trustedProxies),
		MaxAge:   -1,
	})
}

func verifyPasswordSnapshot(creds *storedCredentials, password string) bool {
	salt, err1 := hex.DecodeString(creds.SaltHex)
	expected, err2 := hex.DecodeString(creds.HashHex)
	if err1 != nil || err2 != nil || creds.Iterations <= 0 {
		return false
	}
	actual := pbkdf2SHA256([]byte(password), salt, creds.Iterations, len(expected))
	return subtle.ConstantTimeCompare(actual, expected) == 1
}

func hashSessionToken(secretHex, rawToken string) string {
	mac := hmac.New(sha256.New, []byte(secretHex))
	mac.Write([]byte(rawToken))
	return hex.EncodeToString(mac.Sum(nil))
}

func (m *Manager) loadCredentials() error {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.loadCredentialsLocked()
}

func (m *Manager) loadCredentialsLocked() error {
	authPath := filepath.Join(m.dataDir, "auth.json")
	st, err := os.Stat(authPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return fmt.Errorf("auth file %s not found; run 'codex-server passwd' or pass --no-auth on loopback", authPath)
		}
		return err
	}
	raw, err := os.ReadFile(authPath)
	if err != nil {
		return err
	}
	var creds storedCredentials
	if err := json.Unmarshal(raw, &creds); err != nil {
		return fmt.Errorf("invalid auth file %s: %w", authPath, err)
	}
	m.creds = &creds
	m.lastAuthMod = st.ModTime()
	return nil
}

func (m *Manager) loadSessions() error {
	if barrier := readRevokedBarrier(m.dataDir); barrier > m.revokedBefore {
		m.revokedBefore = barrier
	}
	sessPath := filepath.Join(m.dataDir, "sessions.json")
	st, err := os.Stat(sessPath)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		return err
	}
	raw, err := os.ReadFile(sessPath)
	if err != nil {
		return nil
	}
	var ps persistedSessions
	if err := json.Unmarshal(raw, &ps); err != nil {
		return nil
	}
	m.lastSessMod = st.ModTime()
	now := m.nowFn()
	for _, s := range ps.Sessions {
		if s.ExpiresAt.After(now) && s.TokenHash != "" && (m.revokedBefore == 0 || s.CreatedAt.UnixNano() > m.revokedBefore) {
			m.sessions[s.TokenHash] = s
		}
	}
	return nil
}

func (m *Manager) saveSessionsLocked() error {
	if m.dataDir == "" {
		return nil
	}
	if err := os.MkdirAll(m.dataDir, 0o700); err != nil {
		return err
	}
	m.syncRevokedLocked(true)
	now := m.nowFn()
	list := make([]sessionEntry, 0, len(m.sessions))
	for k, s := range m.sessions {
		if !s.ExpiresAt.After(now) || (m.revokedBefore > 0 && s.CreatedAt.UnixNano() <= m.revokedBefore) {
			delete(m.sessions, k)
			continue
		}
		list = append(list, s)
	}
	raw, err := json.Marshal(persistedSessions{
		Sessions: list,
	})
	if err != nil {
		return err
	}
	sessPath := filepath.Join(m.dataDir, "sessions.json")
	if err := writeFileAtomic(sessPath, raw, 0o600); err != nil {
		return err
	}
	if st, err := os.Stat(sessPath); err == nil {
		m.lastSessMod = st.ModTime()
	}
	return nil
}

func pbkdf2SHA256(password, salt []byte, iter, keyLen int) []byte {
	prf := func(key, data []byte) []byte {
		h := hmac.New(sha256.New, key)
		h.Write(data)
		return h.Sum(nil)
	}
	hashLen := 32
	numBlocks := (keyLen + hashLen - 1) / hashLen
	var dk []byte
	u := make([]byte, hashLen)
	for block := 1; block <= numBlocks; block++ {
		mac := hmac.New(sha256.New, password)
		mac.Write(salt)
		mac.Write([]byte{byte(block >> 24), byte(block >> 16), byte(block >> 8), byte(block)})
		t := mac.Sum(nil)
		copy(u, t)
		for i := 2; i <= iter; i++ {
			next := prf(password, u)
			copy(u, next)
			for j := range t {
				t[j] ^= u[j]
			}
		}
		dk = append(dk, t...)
	}
	return dk[:keyLen]
}

// RevokeSession invalidates a login without disclosing its token to the web client.
func (m *Manager) RevokeSession(hash string) bool {
	if m.noAuth {
		return false
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.syncFromDiskLocked(true)
	entry, ok := m.sessions[hash]
	if !ok {
		return false
	}
	delete(m.sessions, hash)
	if err := m.saveSessionsLocked(); err != nil {
		m.sessions[hash] = entry
		return false
	}
	return true
}
