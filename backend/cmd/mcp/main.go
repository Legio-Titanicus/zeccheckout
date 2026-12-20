// Command mcp is the ZecCheckout MCP server (stdio). Run it on the machine that holds the agent's
// testnet wallet; it talks to the gateway over HTTPS and to the local zecd wallet over JSON-RPC.
package main

import (
	"context"
	"fmt"
	"log/slog"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"strings"

	"github.com/zecpay/zecpay/backend/internal/mcpserver"
	"github.com/zecpay/zecpay/demopay"
	"github.com/zecpay/zecpay/zip321"
)

func env(k, d string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return d
}

func zec(k, d string) uint64 {
	z, err := zip321.ParseAmount(env(k, d))
	if err != nil {
		fmt.Fprintf(os.Stderr, "%s: %v\n", k, err)
		os.Exit(2)
	}
	return z
}

func main() {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil)) // stdout belongs to the protocol
	base := strings.TrimRight(env("ZECCHECKOUT_URL", "https://89-169-152-151.sslip.io"), "/")
	u, err := url.Parse(base)
	if err != nil || u.Host == "" {
		fmt.Fprintln(os.Stderr, "ZECCHECKOUT_URL is not a valid URL")
		os.Exit(2)
	}
	hosts := []string{u.Host}
	if extra := env("MCP_ALLOWED_HOSTS", ""); extra != "" {
		hosts = strings.Split(extra, ",")
		for i := range hosts {
			hosts[i] = strings.TrimSpace(hosts[i])
		}
	}
	home, _ := os.UserHomeDir()
	cfg := mcpserver.Config{
		Gateway:      &mcpserver.Gateway{Base: base, APIKey: env("ZECCHECKOUT_API_KEY", "")},
		AllowedHosts: hosts,
		Policy: &mcpserver.Policy{
			MaxPerPayment: zec("MCP_MAX_PER_PAYMENT_ZEC", "0.05"),
			MaxPerDay:     zec("MCP_MAX_PER_DAY_ZEC", "0.2"),
			StatePath:     env("MCP_STATE_FILE", filepath.Join(home, ".zeccheckout-mcp", "state.json")),
		},
	}
	if rpc := env("ZECD_RPC_URL", ""); rpc != "" {
		cfg.Wallet = &demopay.Client{URL: rpc, User: env("ZECD_RPC_USER", "zecpay"), Pass: os.Getenv("ZECD_RPC_PASSWORD")}
	}
	srv := &mcpserver.Server{Name: "zeccheckout", Version: "1.0.0", Tools: mcpserver.Tools(cfg), Log: log}
	log.Info("zeccheckout MCP server ready", "gateway", base, "tools", len(srv.Tools), "wallet", cfg.Wallet != nil, "merchant_key", cfg.Gateway.APIKey != "")
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()
	if err := srv.Serve(ctx, os.Stdin, os.Stdout); err != nil {
		log.Error("serve", "err", err)
		os.Exit(1)
	}
}
