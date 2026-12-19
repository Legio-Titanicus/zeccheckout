// Package config loads the process configuration from environment variables.
// Any variable X may also be given as X_FILE pointing to a file (Docker secrets).
package config

import (
	"fmt"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Env       string // development | production
	LogLevel  string
	HTTPAddr  string
	PublicURL string
	Origins   []string

	DatabaseURL string

	JWTIssuer     string
	JWTAudience   string
	JWTKeyFile    string
	AccessTTL     time.Duration
	RefreshTTL    time.Duration
	CookieSecure  bool
	LoginPerMin   int
	ScannerAddr   string
	Network       string // testnet | mainnet
	Confirmations int

	InvoiceTTL   time.Duration
	QuoteTTL     time.Duration
	LateGrace    time.Duration
	RateProvider string // coingecko | fixed
	FixedRate    string // KZT per 1 ZEC for the fixed provider
	RateRefresh  time.Duration
	CoinGeckoURL string

	DemoPay           bool
	ZecdURL           string
	ZecdUser          string
	ZecdPass          string
	TelegramTok       string
	WebhookAllowLocal bool // development only: allow webhook targets on private networks
}

func get(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	if f := os.Getenv(key + "_FILE"); f != "" {
		if b, err := os.ReadFile(f); err == nil {
			return strings.TrimSpace(string(b))
		}
	}
	return def
}

func dur(key, def string) (time.Duration, error) {
	d, err := time.ParseDuration(get(key, def))
	if err != nil {
		return 0, fmt.Errorf("%s: %w", key, err)
	}
	return d, nil
}

// Load reads and validates the configuration.
func Load() (*Config, error) {
	c := &Config{
		Env:               get("APP_ENV", "development"),
		LogLevel:          get("LOG_LEVEL", "info"),
		HTTPAddr:          get("HTTP_ADDR", ":8080"),
		PublicURL:         strings.TrimRight(get("PUBLIC_URL", "http://localhost"), "/"),
		JWTIssuer:         get("JWT_ISSUER", "zeccheckout"),
		JWTAudience:       get("JWT_AUDIENCE", "zeccheckout-api"),
		JWTKeyFile:        get("JWT_PRIVATE_KEY_FILE", ""),
		ScannerAddr:       get("SCANNER_ADDR", "wallet-scanner:50051"),
		Network:           get("ZCASH_NETWORK", "testnet"),
		RateProvider:      get("RATE_PROVIDER", "coingecko"),
		FixedRate:         get("FIXED_RATE_KZT_PER_ZEC", "0"),
		CoinGeckoURL:      get("COINGECKO_URL", "https://api.coingecko.com/api/v3"),
		DemoPay:           get("DEMO_PAY", "") == "1",
		ZecdURL:           get("ZECD_RPC_URL", "http://zecd:18232"),
		ZecdUser:          get("ZECD_RPC_USER", "zecpay"),
		ZecdPass:          get("ZECD_RPC_PASSWORD", "change-me"),
		TelegramTok:       get("TELEGRAM_BOT_TOKEN", ""),
		WebhookAllowLocal: get("WEBHOOK_ALLOW_PRIVATE", "") == "1",
	}
	c.CookieSecure = c.Env == "production" || strings.HasPrefix(c.PublicURL, "https://")
	c.Origins = []string{c.PublicURL}
	for _, o := range strings.Split(get("ALLOWED_ORIGINS", ""), ",") {
		if o = strings.TrimRight(strings.TrimSpace(o), "/"); o != "" {
			c.Origins = append(c.Origins, o)
		}
	}
	var err error
	if c.AccessTTL, err = dur("ACCESS_TTL", "15m"); err != nil {
		return nil, err
	}
	if c.RefreshTTL, err = dur("REFRESH_TTL", "720h"); err != nil {
		return nil, err
	}
	if c.InvoiceTTL, err = dur("INVOICE_TTL", "15m"); err != nil {
		return nil, err
	}
	if c.QuoteTTL, err = dur("QUOTE_TTL", "15m"); err != nil {
		return nil, err
	}
	if c.LateGrace, err = dur("LATE_PAYMENT_GRACE", "2m"); err != nil {
		return nil, err
	}
	if c.RateRefresh, err = dur("RATE_REFRESH", "5m"); err != nil {
		return nil, err
	}
	c.LoginPerMin, _ = strconv.Atoi(get("LOGIN_RATE_PER_MIN", "10"))
	def := "1"
	if c.Network == "mainnet" {
		def = "10"
	}
	if c.Confirmations, err = strconv.Atoi(get("CONFIRMATIONS", def)); err != nil || c.Confirmations < 1 {
		return nil, fmt.Errorf("CONFIRMATIONS must be a positive integer")
	}
	if c.Network != "testnet" && c.Network != "mainnet" {
		return nil, fmt.Errorf("ZCASH_NETWORK must be testnet or mainnet")
	}
	c.DatabaseURL = databaseURL()
	if c.DatabaseURL == "" {
		return nil, fmt.Errorf("database is not configured (DATABASE_URL or POSTGRES_*)")
	}
	return c, nil
}

func databaseURL() string {
	if u := get("DATABASE_URL", ""); u != "" {
		return u
	}
	host := get("POSTGRES_HOST", "")
	if host == "" {
		return ""
	}
	u := url.URL{
		Scheme:   "postgres",
		User:     url.UserPassword(get("POSTGRES_USER", "zeccheckout"), get("POSTGRES_PASSWORD", "")),
		Host:     host + ":" + get("POSTGRES_PORT", "5432"),
		Path:     get("POSTGRES_DB", "zeccheckout"),
		RawQuery: "sslmode=" + get("POSTGRES_SSLMODE", "disable"),
	}
	return u.String()
}
