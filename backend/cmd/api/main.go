// Command api is the REST API server (ТЗ §2.1).
package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log/slog"
	nethttp "net/http"
	"os"
	"os/signal"
	"path/filepath"
	"syscall"
	"time"

	"github.com/zecpay/zecpay/backend/internal/app"
	"github.com/zecpay/zecpay/backend/internal/auth"
	"github.com/zecpay/zecpay/backend/internal/config"
	"github.com/zecpay/zecpay/backend/internal/database"
	transport "github.com/zecpay/zecpay/backend/internal/transport/http"
	"github.com/zecpay/zecpay/demopay"
)

func main() {
	cmd := "serve"
	if len(os.Args) > 1 {
		cmd = os.Args[1]
	}
	switch cmd {
	case "serve":
		if err := serve(); err != nil {
			slog.Error("api stopped", "err", err)
			os.Exit(1)
		}
	case "gen-secrets":
		if err := genSecrets(os.Args[2:]); err != nil {
			fmt.Fprintln(os.Stderr, "gen-secrets:", err)
			os.Exit(1)
		}
	case "healthcheck":
		c := nethttp.Client{Timeout: 3 * time.Second}
		r, err := c.Get("http://127.0.0.1:8080/healthz")
		if err != nil || r.StatusCode != 200 {
			os.Exit(1)
		}
	default:
		fmt.Fprintln(os.Stderr, "usage: api [serve|gen-secrets DIR|healthcheck]")
		os.Exit(2)
	}
}

// genSecrets creates missing secret files (never overwrites): the JWT signing key and the database password.
func genSecrets(args []string) error {
	if len(args) != 1 {
		return errors.New("usage: gen-secrets DIR")
	}
	dir := args[0]
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	if _, err := auth.GenerateKeyFile(filepath.Join(dir, "jwt_ed25519.pem")); err != nil {
		return err
	}
	pw := filepath.Join(dir, "postgres_password")
	if _, err := os.Stat(pw); err != nil {
		b := make([]byte, 24)
		if _, err := rand.Read(b); err != nil {
			return err
		}
		if err := os.WriteFile(pw, []byte(hex.EncodeToString(b)), 0o644); err != nil {
			return err
		}
	}
	// The key must be readable by the unprivileged service user of the containers that mount this volume.
	_ = os.Chmod(filepath.Join(dir, "jwt_ed25519.pem"), 0o644)
	fmt.Println("secrets ready in", dir)
	return nil
}

func serve() error {
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	app.SetupLogger(cfg.LogLevel)
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := database.Open(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	if err := database.Migrate(ctx, pool); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}
	a, err := app.Build(cfg, pool, true)
	if err != nil {
		return err
	}
	defer a.Close(ctx)

	srv := &transport.Server{Cfg: cfg, Auth: a.Auth, Merchants: a.Merchant, Products: a.Products, Wallets: a.Wallets,
		Invoices: a.Invoices, Dashboard: a.Repo, DB: pool, Scanner: a.Scanner}
	isvc := a.Integrations()
	integ := &transport.Integrations{Svc: isvc, Chats: a.Repo}
	if bot := a.TelegramBot(); bot != nil {
		integ.BotUsername = bot.Username
	}
	srv.Extra = integ
	srv.Keys = isvc
	if cfg.DemoPay && cfg.Network == "testnet" {
		srv.DemoPayer = &demopay.Client{URL: cfg.ZecdURL, User: cfg.ZecdUser, Pass: cfg.ZecdPass}
		slog.Warn("DEMO_PAY enabled: checkout pages can pay from the zecd demo wallet (testnet only)")
	}
	hs := &nethttp.Server{Addr: cfg.HTTPAddr, Handler: srv.Handler(), ReadHeaderTimeout: 10 * time.Second, ReadTimeout: 30 * time.Second,
		WriteTimeout: 180 * time.Second, IdleTimeout: 90 * time.Second, MaxHeaderBytes: 16 << 10}
	errc := make(chan error, 1)
	go func() {
		slog.Info("api listening", "addr", cfg.HTTPAddr, "network", cfg.Network)
		errc <- hs.ListenAndServe()
	}()
	select {
	case err := <-errc:
		return err
	case <-ctx.Done():
	}
	slog.Info("shutting down")
	sctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	return hs.Shutdown(sctx)
}
