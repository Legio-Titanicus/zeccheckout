// Command worker processes scanner events, expires invoices and refreshes exchange rates (ТЗ §2.2).
package main

import (
	"context"
	"fmt"
	"log/slog"
	nethttp "net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/zecpay/zecpay/backend/internal/app"
	"github.com/zecpay/zecpay/backend/internal/config"
	"github.com/zecpay/zecpay/backend/internal/database"
	"github.com/zecpay/zecpay/backend/internal/payment"
	"github.com/zecpay/zecpay/backend/internal/worker"
)

func main() {
	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		c := nethttp.Client{Timeout: 3 * time.Second}
		r, err := c.Get("http://127.0.0.1:8081/healthz")
		if err != nil || r.StatusCode != 200 {
			os.Exit(1)
		}
		return
	}
	if err := run(); err != nil {
		slog.Error("worker stopped", "err", err)
		os.Exit(1)
	}
}

func run() error {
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
	a, err := app.Build(cfg, pool, false)
	if err != nil {
		return err
	}
	defer a.Close(ctx)

	proc := &payment.Processor{Store: a.Repo, Required: cfg.Confirmations, Grace: cfg.LateGrace, Cursor: "scanner"}
	extra := setupExtras(ctx, a, proc)
	w := &worker.Worker{Scanner: a.Scanner, Processor: proc, Wallets: a.Repo, Pricing: a.Pricing, Cursor: "scanner", Hooks: extra}

	// Liveness endpoint for the container health check.
	go func() {
		mux := nethttp.NewServeMux()
		mux.HandleFunc("/healthz", func(rw nethttp.ResponseWriter, r *nethttp.Request) { rw.WriteHeader(200) })
		_ = (&nethttp.Server{Addr: ":8081", Handler: mux, ReadHeaderTimeout: 5 * time.Second}).ListenAndServe()
	}()
	slog.Info("worker started", "network", cfg.Network, "confirmations", cfg.Confirmations)
	w.Run(ctx)
	slog.Info("worker stopped")
	return nil
}
