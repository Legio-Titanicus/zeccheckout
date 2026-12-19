package auth

import (
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/pem"
	"errors"
	"fmt"
	"os"
	"time"

	"github.com/golang-jwt/jwt/v5"
)

// Claims are the access-token claims: the required registered claims plus the session id.
// Tokens never carry passwords, viewing keys or any wallet data.
type Claims struct {
	SessionID string `json:"sid"`
	jwt.RegisteredClaims
}

// Signer issues and validates EdDSA (Ed25519) access tokens.
type Signer struct {
	priv     ed25519.PrivateKey
	issuer   string
	audience string
	ttl      time.Duration
	now      func() time.Time
}

func NewSigner(priv ed25519.PrivateKey, issuer, audience string, ttl time.Duration) *Signer {
	return &Signer{priv: priv, issuer: issuer, audience: audience, ttl: ttl, now: time.Now}
}

// LoadKey reads a PKCS#8 PEM Ed25519 private key.
func LoadKey(path string) (ed25519.PrivateKey, error) {
	b, err := os.ReadFile(path)
	if err != nil {
		return nil, err
	}
	blk, _ := pem.Decode(b)
	if blk == nil {
		return nil, errors.New("jwt key: no PEM block")
	}
	k, err := x509.ParsePKCS8PrivateKey(blk.Bytes)
	if err != nil {
		return nil, err
	}
	pk, ok := k.(ed25519.PrivateKey)
	if !ok {
		return nil, errors.New("jwt key is not Ed25519")
	}
	return pk, nil
}

// GenerateKeyFile writes a new Ed25519 key (mode 0600) unless the file already exists.
func GenerateKeyFile(path string) (created bool, err error) {
	if _, err := os.Stat(path); err == nil {
		return false, nil
	}
	_, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		return false, err
	}
	der, err := x509.MarshalPKCS8PrivateKey(priv)
	if err != nil {
		return false, err
	}
	return true, os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: der}), 0o600)
}

// Issue creates a signed access token for the user and session.
func (s *Signer) Issue(userID, sessionID string) (token string, expires time.Time, err error) {
	now := s.now()
	expires = now.Add(s.ttl)
	jti := make([]byte, 16)
	if _, err = rand.Read(jti); err != nil {
		return "", time.Time{}, err
	}
	c := Claims{SessionID: sessionID, RegisteredClaims: jwt.RegisteredClaims{
		Issuer:    s.issuer,
		Subject:   userID,
		Audience:  jwt.ClaimStrings{s.audience},
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(expires),
		ID:        hex.EncodeToString(jti),
	}}
	token, err = jwt.NewWithClaims(jwt.SigningMethodEdDSA, c).SignedString(s.priv)
	return token, expires, err
}

var ErrInvalidToken = errors.New("invalid or expired token")

// Parse validates signature, algorithm, issuer, audience, expiry and the presence of all required claims.
func (s *Signer) Parse(token string) (*Claims, error) {
	var c Claims
	pub := s.priv.Public().(ed25519.PublicKey)
	_, err := jwt.ParseWithClaims(token, &c, func(*jwt.Token) (any, error) { return pub, nil },
		jwt.WithValidMethods([]string{"EdDSA"}),
		jwt.WithIssuer(s.issuer),
		jwt.WithAudience(s.audience),
		jwt.WithExpirationRequired(),
		jwt.WithIssuedAt(),
		jwt.WithTimeFunc(s.now),
	)
	if err != nil {
		return nil, ErrInvalidToken
	}
	if c.Subject == "" || c.ID == "" || c.SessionID == "" || c.IssuedAt == nil {
		return nil, ErrInvalidToken
	}
	return &c, nil
}

// NewOpaqueToken returns a random URL-safe token and its SHA-256 hash (the only form stored).
func NewOpaqueToken() (token, hash string, err error) {
	b := make([]byte, 32)
	if _, err = rand.Read(b); err != nil {
		return "", "", err
	}
	token = base64.RawURLEncoding.EncodeToString(b)
	return token, HashToken(token), nil
}

func HashToken(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

var _ = fmt.Sprintf
