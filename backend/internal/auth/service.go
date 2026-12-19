package auth

import (
	"context"
	"errors"
	"net/mail"
	"strings"
	"time"
)

var (
	ErrInvalidCredentials = errors.New("invalid email or password")
	ErrEmailTaken         = errors.New("email is already registered")
	ErrInvalidEmail       = errors.New("invalid email address")
	ErrSessionRevoked     = errors.New("session is no longer valid")
)

type User struct {
	ID           string
	Email        string
	Name         string
	PasswordHash string
	IsActive     bool
}

type Session struct {
	ID        string
	UserID    string
	ExpiresAt time.Time
	RevokedAt *time.Time
}

type NewAccount struct {
	Email, PasswordHash, Name, BusinessName string
}

// Store is the persistence the auth service needs; implemented by repository (Postgres).
type Store interface {
	// CreateAccount creates the user, a merchant workspace and an owner membership atomically.
	CreateAccount(ctx context.Context, a NewAccount) (User, error)
	UserByEmail(ctx context.Context, email string) (User, error)
	UserByID(ctx context.Context, id string) (User, error)
	CreateSession(ctx context.Context, userID, tokenHash string, expires time.Time, userAgent, ip string) (Session, error)
	SessionByTokenHash(ctx context.Context, hash string) (Session, error)
	// RotateSession revokes oldID (only if it is still active) and creates the replacement atomically.
	// It returns ErrSessionRevoked if oldID was already revoked, which signals a race or token reuse.
	RotateSession(ctx context.Context, oldID, userID, newHash string, expires time.Time, userAgent, ip string) (Session, error)
	SessionActive(ctx context.Context, id string) (bool, error)
	RevokeSession(ctx context.Context, id string) error
	RevokeAllSessions(ctx context.Context, userID string) error
}

type Service struct {
	Store      Store
	Signer     *Signer
	RefreshTTL time.Duration
	// dummyHash is verified when the email is unknown so that timing does not reveal registered emails.
	dummyHash string
}

func NewService(st Store, sg *Signer, refreshTTL time.Duration) *Service {
	h, _ := HashPassword("dummy-password-for-timing")
	return &Service{Store: st, Signer: sg, RefreshTTL: refreshTTL, dummyHash: h}
}

// Tokens is what a successful login/refresh yields.
type Tokens struct {
	Access        string
	AccessExpires time.Time
	Refresh       string
	RefreshExpire time.Time
	User          User
}

func normalizeEmail(e string) (string, error) {
	e = strings.ToLower(strings.TrimSpace(e))
	a, err := mail.ParseAddress(e)
	if err != nil || a.Address != e || len(e) > 255 {
		return "", ErrInvalidEmail
	}
	return e, nil
}

func (s *Service) issue(ctx context.Context, u User, sess Session, refresh string, refreshExp time.Time) (*Tokens, error) {
	access, exp, err := s.Signer.Issue(u.ID, sess.ID)
	if err != nil {
		return nil, err
	}
	return &Tokens{Access: access, AccessExpires: exp, Refresh: refresh, RefreshExpire: refreshExp, User: u}, nil
}

func (s *Service) Register(ctx context.Context, email, password, name, business, ua, ip string) (*Tokens, error) {
	email, err := normalizeEmail(email)
	if err != nil {
		return nil, err
	}
	if err := ValidatePassword(password); err != nil {
		return nil, err
	}
	name, business = strings.TrimSpace(name), strings.TrimSpace(business)
	if name == "" || business == "" || len(name) > 255 || len(business) > 255 {
		return nil, errors.New("owner name and business name are required")
	}
	hash, err := HashPassword(password)
	if err != nil {
		return nil, err
	}
	u, err := s.Store.CreateAccount(ctx, NewAccount{Email: email, PasswordHash: hash, Name: name, BusinessName: business})
	if err != nil {
		return nil, err
	}
	return s.startSession(ctx, u, ua, ip)
}

func (s *Service) startSession(ctx context.Context, u User, ua, ip string) (*Tokens, error) {
	refresh, hash, err := NewOpaqueToken()
	if err != nil {
		return nil, err
	}
	exp := time.Now().Add(s.RefreshTTL)
	sess, err := s.Store.CreateSession(ctx, u.ID, hash, exp, ua, ip)
	if err != nil {
		return nil, err
	}
	return s.issue(ctx, u, sess, refresh, exp)
}

func (s *Service) Login(ctx context.Context, email, password, ua, ip string) (*Tokens, error) {
	email = strings.ToLower(strings.TrimSpace(email))
	u, err := s.Store.UserByEmail(ctx, email)
	if err != nil {
		_, _ = VerifyPassword(password, s.dummyHash)
		return nil, ErrInvalidCredentials
	}
	ok, err := VerifyPassword(password, u.PasswordHash)
	if err != nil || !ok || !u.IsActive {
		return nil, ErrInvalidCredentials
	}
	return s.startSession(ctx, u, ua, ip)
}

// Refresh rotates the refresh token. Presenting an already used (revoked) token is treated as theft:
// every session of that user is revoked.
func (s *Service) Refresh(ctx context.Context, refresh, ua, ip string) (*Tokens, error) {
	if refresh == "" {
		return nil, ErrInvalidToken
	}
	sess, err := s.Store.SessionByTokenHash(ctx, HashToken(refresh))
	if err != nil {
		return nil, ErrInvalidToken
	}
	if sess.RevokedAt != nil {
		_ = s.Store.RevokeAllSessions(ctx, sess.UserID)
		return nil, ErrInvalidToken
	}
	if time.Now().After(sess.ExpiresAt) {
		return nil, ErrInvalidToken
	}
	u, err := s.Store.UserByID(ctx, sess.UserID)
	if err != nil || !u.IsActive {
		return nil, ErrInvalidToken
	}
	newRefresh, hash, err := NewOpaqueToken()
	if err != nil {
		return nil, err
	}
	exp := time.Now().Add(s.RefreshTTL)
	next, err := s.Store.RotateSession(ctx, sess.ID, u.ID, hash, exp, ua, ip)
	if err != nil {
		if errors.Is(err, ErrSessionRevoked) {
			_ = s.Store.RevokeAllSessions(ctx, u.ID)
		}
		return nil, ErrInvalidToken
	}
	return s.issue(ctx, u, next, newRefresh, exp)
}

// Logout revokes the session behind the refresh token (idempotent).
func (s *Service) Logout(ctx context.Context, refresh string) error {
	if refresh == "" {
		return nil
	}
	sess, err := s.Store.SessionByTokenHash(ctx, HashToken(refresh))
	if err != nil {
		return nil
	}
	return s.Store.RevokeSession(ctx, sess.ID)
}

func (s *Service) LogoutAll(ctx context.Context, userID string) error {
	return s.Store.RevokeAllSessions(ctx, userID)
}

// Principal is the authenticated caller.
type Principal struct{ UserID, SessionID string }

// Authenticate validates an access token and checks that its session is still active (revocation).
func (s *Service) Authenticate(ctx context.Context, access string) (*Principal, error) {
	c, err := s.Signer.Parse(access)
	if err != nil {
		return nil, err
	}
	ok, err := s.Store.SessionActive(ctx, c.SessionID)
	if err != nil || !ok {
		return nil, ErrInvalidToken
	}
	return &Principal{UserID: c.Subject, SessionID: c.SessionID}, nil
}

func (s *Service) User(ctx context.Context, id string) (User, error) {
	return s.Store.UserByID(ctx, id)
}
