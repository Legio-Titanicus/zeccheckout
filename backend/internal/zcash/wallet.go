package zcash

import (
	"context"
	"strings"
	"time"

	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/ids"
)

// Wallet is the metadata of a merchant's wallet connection. The viewing key itself is never stored here.
type Wallet struct {
	ID               string     `json:"id"`
	MerchantID       string     `json:"merchant_id"`
	Provider         string     `json:"provider"`
	Network          string     `json:"network"`
	ScannerAccountID string     `json:"-"`
	Status           string     `json:"status"` // syncing | synced | error | disconnected
	LastSyncHeight   *int64     `json:"last_sync_height"`
	LastSyncAt       *time.Time `json:"last_sync_at"`
	ChainTip         int64      `json:"chain_tip,omitempty"`
	CreatedAt        time.Time  `json:"created_at"`
}

type WalletStore interface {
	// ActiveWallet returns the merchant's connection that is not disconnected (apperr.NotFound if none).
	ActiveWallet(ctx context.Context, merchantID string) (Wallet, error)
	// DisconnectedWallet returns the most recently disconnected connection, if any.
	DisconnectedWallet(ctx context.Context, merchantID string) (Wallet, bool, error)
	CreateWallet(ctx context.Context, w Wallet) (Wallet, error)
	SetWalletStatus(ctx context.Context, id, status string, height *int64, at *time.Time) error
}

type WalletService struct {
	Store   WalletStore
	Scanner Scanner
	Network string // testnet | mainnet
}

func (s *WalletService) prefix() string {
	if s.Network == "mainnet" {
		return "uview1"
	}
	return "uviewtest1"
}

// ValidateUFVK accepts only a Unified Full Viewing Key of the configured network. Seed phrases and
// spending keys are refused with an explicit message and are never forwarded anywhere.
func (s *WalletService) ValidateUFVK(k string) error {
	k = strings.TrimSpace(k)
	low := strings.ToLower(k)
	switch {
	case k == "":
		return apperr.InvalidInput("a viewing key is required")
	case strings.ContainsAny(k, " \t\r\n"):
		return apperr.InvalidInput("this looks like a seed phrase. Never share it: provide a Unified Full Viewing Key (UFVK) instead")
	case strings.HasPrefix(low, "secret-") || strings.HasPrefix(low, "zxs"):
		return apperr.InvalidInput("this looks like a spending key. Never share it: provide a Unified Full Viewing Key (UFVK) instead")
	case !strings.HasPrefix(k, s.prefix()):
		return apperr.InvalidInput("expected a " + s.Network + " Unified Full Viewing Key starting with " + s.prefix())
	case len(k) > 4096:
		return apperr.InvalidInput("viewing key is too long")
	}
	return nil
}

func dbStatus(st *WalletStatus) string {
	switch st.State.String() {
	case "WALLET_STATE_SYNCED":
		return "synced"
	case "WALLET_STATE_ERROR":
		return "error"
	default:
		return "syncing"
	}
}

// Connect registers the merchant's UFVK with the scanner. The consent flag must be explicitly true.
func (s *WalletService) Connect(ctx context.Context, merchantID, ufvk string, consent bool, birthday uint32) (Wallet, error) {
	if !consent {
		return Wallet{}, apperr.InvalidInput("you must confirm that you understand a viewing key reveals this wallet's incoming activity")
	}
	ufvk = strings.TrimSpace(ufvk)
	if err := s.ValidateUFVK(ufvk); err != nil {
		return Wallet{}, err
	}
	if _, err := s.Store.ActiveWallet(ctx, merchantID); err == nil {
		return Wallet{}, apperr.ConflictErr("a wallet is already connected; disconnect it first")
	}
	// Reconnecting the same key reuses the scanner account of the earlier connection.
	if old, ok, err := s.Store.DisconnectedWallet(ctx, merchantID); err == nil && ok {
		if st, err := s.Scanner.RegisterWallet(ctx, old.ScannerAccountID, ufvk, birthday); err == nil {
			h, at := int64(st.SyncedHeight), time.Now()
			if err := s.Store.SetWalletStatus(ctx, old.ID, dbStatus(st), &h, &at); err != nil {
				return Wallet{}, err
			}
			return s.Store.ActiveWallet(ctx, merchantID)
		}
	}
	w := Wallet{ID: ids.UUID(), MerchantID: merchantID, Provider: "zcash-ufvk", Network: s.Network}
	w.ScannerAccountID = w.ID
	st, err := s.Scanner.RegisterWallet(ctx, w.ScannerAccountID, ufvk, birthday)
	if err != nil {
		switch status.Code(err) {
		case codes.InvalidArgument:
			return Wallet{}, apperr.InvalidInput(status.Convert(err).Message())
		case codes.FailedPrecondition:
			return Wallet{}, apperr.ConflictErr("this viewing key is already connected to another workspace")
		}
		return Wallet{}, apperr.UnavailableErr("the wallet scanner is unavailable, try again shortly")
	}
	w.Status = dbStatus(st)
	h := int64(st.SyncedHeight)
	w.LastSyncHeight = &h
	return s.Store.CreateWallet(ctx, w)
}

// Status returns the connection with live synchronisation data from the scanner (best effort).
func (s *WalletService) Status(ctx context.Context, merchantID string) (Wallet, error) {
	w, err := s.Store.ActiveWallet(ctx, merchantID)
	if err != nil {
		return Wallet{}, err
	}
	if st, err := s.Scanner.WalletStatus(ctx, w.ScannerAccountID); err == nil {
		h, at := int64(st.SyncedHeight), time.Now()
		if st.LastSyncUnix > 0 {
			at = time.Unix(st.LastSyncUnix, 0)
		}
		w.Status, w.LastSyncHeight, w.LastSyncAt, w.ChainTip = dbStatus(st), &h, &at, int64(st.ChainTip)
		_ = s.Store.SetWalletStatus(ctx, w.ID, w.Status, &h, &at)
	}
	return w, nil
}

func (s *WalletService) Disconnect(ctx context.Context, merchantID string) error {
	w, err := s.Store.ActiveWallet(ctx, merchantID)
	if err != nil {
		return err
	}
	return s.Store.SetWalletStatus(ctx, w.ID, "disconnected", nil, nil)
}
