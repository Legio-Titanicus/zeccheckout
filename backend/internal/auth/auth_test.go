package auth

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"errors"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

type memStore struct {
	mu       sync.Mutex
	users    map[string]User
	byEmail  map[string]string
	sessions map[string]*Session
	hashes   map[string]string // token hash -> session id
	n        int
}

func newMem() *memStore {
	return &memStore{users: map[string]User{}, byEmail: map[string]string{}, sessions: map[string]*Session{}, hashes: map[string]string{}}
}

func (m *memStore) CreateAccount(_ context.Context, a NewAccount) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if _, ok := m.byEmail[a.Email]; ok {
		return User{}, ErrEmailTaken
	}
	m.n++
	u := User{ID: "u" + strconv.Itoa(m.n), Email: a.Email, Name: a.Name, PasswordHash: a.PasswordHash, IsActive: true}
	m.users[u.ID], m.byEmail[a.Email] = u, u.ID
	return u, nil
}
func (m *memStore) UserByEmail(_ context.Context, e string) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.byEmail[e]; ok {
		return m.users[id], nil
	}
	return User{}, errors.New("not found")
}
func (m *memStore) UserByID(_ context.Context, id string) (User, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if u, ok := m.users[id]; ok {
		return u, nil
	}
	return User{}, errors.New("not found")
}
func (m *memStore) add(userID, hash string, exp time.Time) Session {
	m.n++
	s := &Session{ID: "s" + strconv.Itoa(m.n), UserID: userID, ExpiresAt: exp}
	m.sessions[s.ID], m.hashes[hash] = s, s.ID
	return *s
}
func (m *memStore) CreateSession(_ context.Context, userID, hash string, exp time.Time, _, _ string) (Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.add(userID, hash, exp), nil
}
func (m *memStore) SessionByTokenHash(_ context.Context, hash string) (Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if id, ok := m.hashes[hash]; ok {
		return *m.sessions[id], nil
	}
	return Session{}, errors.New("not found")
}
func (m *memStore) RotateSession(_ context.Context, oldID, userID, newHash string, exp time.Time, _, _ string) (Session, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	o := m.sessions[oldID]
	if o == nil || o.RevokedAt != nil {
		return Session{}, ErrSessionRevoked
	}
	now := time.Now()
	o.RevokedAt = &now
	return m.add(userID, newHash, exp), nil
}
func (m *memStore) SessionActive(_ context.Context, id string) (bool, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	s := m.sessions[id]
	return s != nil && s.RevokedAt == nil && time.Now().Before(s.ExpiresAt), nil
}
func (m *memStore) RevokeSession(_ context.Context, id string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if s := m.sessions[id]; s != nil && s.RevokedAt == nil {
		now := time.Now()
		s.RevokedAt = &now
	}
	return nil
}
func (m *memStore) RevokeAllSessions(_ context.Context, userID string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	now := time.Now()
	for _, s := range m.sessions {
		if s.UserID == userID && s.RevokedAt == nil {
			s.RevokedAt = &now
		}
	}
	return nil
}

func newSvc(t *testing.T) (*Service, *Signer) {
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	sg := NewSigner(priv, "iss", "aud", 15*time.Minute)
	return NewService(newMem(), sg, 30*24*time.Hour), sg
}

func TestPasswordHashing(t *testing.T) {
	h, err := HashPassword("correct horse battery")
	if err != nil || !strings.HasPrefix(h, "$argon2id$") {
		t.Fatalf("hash %q %v", h, err)
	}
	if ok, _ := VerifyPassword("correct horse battery", h); !ok {
		t.Fatal("must verify")
	}
	if ok, _ := VerifyPassword("wrong password!!", h); ok {
		t.Fatal("wrong password must fail")
	}
	h2, _ := HashPassword("correct horse battery")
	if h == h2 {
		t.Fatal("salt must differ")
	}
	if _, err := VerifyPassword("x", "$argon2id$v=19$m=99999999,t=1,p=1$AAAA$AAAA"); err == nil {
		t.Fatal("absurd parameters must be refused")
	}
	if ValidatePassword("short") == nil || ValidatePassword(strings.Repeat("a", 129)) == nil || ValidatePassword("long enough password") != nil {
		t.Fatal("length policy")
	}
}

func TestJWTValidation(t *testing.T) {
	_, sg := newSvc(t)
	tok, _, err := sg.Issue("user-1", "sess-1")
	if err != nil {
		t.Fatal(err)
	}
	c, err := sg.Parse(tok)
	if err != nil || c.Subject != "user-1" || c.SessionID != "sess-1" || c.ID == "" || c.Issuer != "iss" {
		t.Fatalf("claims %+v %v", c, err)
	}
	// Expired.
	old := *sg
	old.now = func() time.Time { return time.Now().Add(-time.Hour) }
	expired, _, _ := old.Issue("u", "s")
	if _, err := sg.Parse(expired); err == nil {
		t.Fatal("expired token accepted")
	}
	// Wrong audience / issuer.
	other := NewSigner(sg.priv, "iss", "other", time.Minute)
	if tk, _, _ := other.Issue("u", "s"); func() error { _, e := sg.Parse(tk); return e }() == nil {
		t.Fatal("wrong audience accepted")
	}
	// Another key.
	_, p2, _ := ed25519.GenerateKey(rand.Reader)
	if tk, _, _ := NewSigner(p2, "iss", "aud", time.Minute).Issue("u", "s"); func() error { _, e := sg.Parse(tk); return e }() == nil {
		t.Fatal("foreign signature accepted")
	}
	// alg=none and HS256 downgrade attempts.
	none, _ := jwt.NewWithClaims(jwt.SigningMethodNone, Claims{SessionID: "s", RegisteredClaims: jwt.RegisteredClaims{Subject: "u", Issuer: "iss", Audience: jwt.ClaimStrings{"aud"}, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), IssuedAt: jwt.NewNumericDate(time.Now()), ID: "j"}}).SignedString(jwt.UnsafeAllowNoneSignatureType)
	if _, err := sg.Parse(none); err == nil {
		t.Fatal("alg none accepted")
	}
	hs, _ := jwt.NewWithClaims(jwt.SigningMethodHS256, Claims{SessionID: "s", RegisteredClaims: jwt.RegisteredClaims{Subject: "u", Issuer: "iss", Audience: jwt.ClaimStrings{"aud"}, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), IssuedAt: jwt.NewNumericDate(time.Now()), ID: "j"}}).SignedString([]byte(sg.priv.Public().(ed25519.PublicKey)))
	if _, err := sg.Parse(hs); err == nil {
		t.Fatal("HS256 downgrade accepted")
	}
	// Missing jti.
	nojti, _ := jwt.NewWithClaims(jwt.SigningMethodEdDSA, Claims{SessionID: "s", RegisteredClaims: jwt.RegisteredClaims{Subject: "u", Issuer: "iss", Audience: jwt.ClaimStrings{"aud"}, ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)), IssuedAt: jwt.NewNumericDate(time.Now())}}).SignedString(sg.priv)
	if _, err := sg.Parse(nojti); err == nil {
		t.Fatal("token without jti accepted")
	}
	if _, err := sg.Parse(tok[:len(tok)-3] + "AAA"); err == nil {
		t.Fatal("tampered token accepted")
	}
}

func TestRegisterLoginAndGenericErrors(t *testing.T) {
	s, _ := newSvc(t)
	ctx := context.Background()
	if _, err := s.Register(ctx, "bad-email", "long enough password", "A", "B", "", ""); !errors.Is(err, ErrInvalidEmail) {
		t.Fatalf("email validation: %v", err)
	}
	if _, err := s.Register(ctx, "a@b.kz", "short", "A", "B", "", ""); !errors.Is(err, ErrWeakPassword) {
		t.Fatalf("password policy: %v", err)
	}
	tk, err := s.Register(ctx, "Owner@Shop.KZ ", "long enough password", "Owner", "Shop", "", "")
	if err != nil || tk.User.Email != "owner@shop.kz" {
		t.Fatalf("register: %+v %v", tk, err)
	}
	if _, err := s.Register(ctx, "owner@shop.kz", "long enough password", "Owner", "Shop", "", ""); !errors.Is(err, ErrEmailTaken) {
		t.Fatalf("duplicate: %v", err)
	}
	if _, err := s.Login(ctx, "owner@shop.kz", "long enough password", "", ""); err != nil {
		t.Fatalf("login: %v", err)
	}
	e1 := func() error { _, e := s.Login(ctx, "owner@shop.kz", "wrong wrong wrong", "", ""); return e }()
	e2 := func() error { _, e := s.Login(ctx, "nobody@shop.kz", "wrong wrong wrong", "", ""); return e }()
	if !errors.Is(e1, ErrInvalidCredentials) || e1.Error() != e2.Error() {
		t.Fatalf("errors must be identical to avoid account enumeration: %v / %v", e1, e2)
	}
}

func TestRefreshRotationReuseAndRevocation(t *testing.T) {
	s, _ := newSvc(t)
	ctx := context.Background()
	t1, _ := s.Register(ctx, "o@shop.kz", "long enough password", "O", "S", "", "")
	p, err := s.Authenticate(ctx, t1.Access)
	if err != nil || p.UserID != t1.User.ID {
		t.Fatalf("authenticate: %v", err)
	}

	t2, err := s.Refresh(ctx, t1.Refresh, "", "")
	if err != nil || t2.Refresh == t1.Refresh {
		t.Fatalf("rotation must hand out a new refresh token: %v", err)
	}
	// The old token was rotated away; using it again is reuse => everything is revoked.
	if _, err := s.Refresh(ctx, t1.Refresh, "", ""); err == nil {
		t.Fatal("rotated refresh token accepted again")
	}
	if _, err := s.Authenticate(ctx, t2.Access); err == nil {
		t.Fatal("reuse must revoke the whole family, including the newest session")
	}
	if _, err := s.Refresh(ctx, t2.Refresh, "", ""); err == nil {
		t.Fatal("newest refresh token must be revoked after reuse detection")
	}
}

func TestLogoutAndLogoutAll(t *testing.T) {
	s, _ := newSvc(t)
	ctx := context.Background()
	a, _ := s.Register(ctx, "o@shop.kz", "long enough password", "O", "S", "", "")
	b, _ := s.Login(ctx, "o@shop.kz", "long enough password", "", "")

	if err := s.Logout(ctx, a.Refresh); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Authenticate(ctx, a.Access); err == nil {
		t.Fatal("access token of a logged-out session must stop working")
	}
	if _, err := s.Authenticate(ctx, b.Access); err != nil {
		t.Fatalf("other session must survive logout: %v", err)
	}
	if err := s.LogoutAll(ctx, b.User.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Authenticate(ctx, b.Access); err == nil {
		t.Fatal("logout-all must revoke every session")
	}
	if err := s.Logout(ctx, "unknown"); err != nil {
		t.Fatal("logout must be idempotent")
	}
}
