// Package zcash wraps the private gRPC client of the Rust wallet scanner and ZIP-321 payment URIs.
package zcash

import (
	"context"
	"fmt"
	"time"

	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"

	pb "github.com/zecpay/zecpay/backend/internal/zcash/scannerpb"
)

// Event types, mirroring the proto enum.
const (
	PaymentDetected   = pb.EventType_PAYMENT_DETECTED
	PaymentUpdated    = pb.EventType_PAYMENT_UPDATED
	PaymentConfirmed  = pb.EventType_PAYMENT_CONFIRMED
	PaymentRemoved    = pb.EventType_PAYMENT_REMOVED
	WalletSyncUpdated = pb.EventType_WALLET_SYNC_UPDATED
)

type (
	Payment      = pb.Payment
	PaymentEvent = pb.PaymentEvent
	WalletStatus = pb.WalletStatus
	SyncStatus   = pb.SyncStatus
)

// Scanner is the subset of the scanner API the application depends on, so tests can fake it.
type Scanner interface {
	Health(ctx context.Context) error
	RegisterWallet(ctx context.Context, accountRef, ufvk string, birthday uint32) (*WalletStatus, error)
	WalletStatus(ctx context.Context, accountRef string) (*WalletStatus, error)
	ReceivingAddress(ctx context.Context, accountRef, reference string) (address, derivation string, err error)
	Payments(ctx context.Context, accountRef string, limit uint32) ([]*Payment, error)
	// Stream delivers events with seq > after until ctx ends; it returns the terminating error.
	Stream(ctx context.Context, after uint64, fn func(*PaymentEvent) error) error
	SyncStatus(ctx context.Context) (*SyncStatus, error)
}

// Client is the gRPC implementation of Scanner.
type Client struct {
	conn *grpc.ClientConn
	rpc  pb.WalletScannerClient
}

// Dial connects lazily to the scanner. The channel is private (Docker network) so it uses plaintext.
func Dial(addr string) (*Client, error) {
	conn, err := grpc.NewClient(addr, grpc.WithTransportCredentials(insecure.NewCredentials()))
	if err != nil {
		return nil, err
	}
	return &Client{conn: conn, rpc: pb.NewWalletScannerClient(conn)}, nil
}

func (c *Client) Close() error { return c.conn.Close() }

func call(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, 60*time.Second)
}

func (c *Client) Health(ctx context.Context) error {
	ctx, cancel := call(ctx)
	defer cancel()
	r, err := c.rpc.HealthCheck(ctx, &pb.HealthCheckRequest{})
	if err != nil {
		return err
	}
	if !r.Ok {
		return fmt.Errorf("scanner unhealthy")
	}
	return nil
}

func (c *Client) RegisterWallet(ctx context.Context, accountRef, ufvk string, birthday uint32) (*WalletStatus, error) {
	ctx, cancel := call(ctx)
	defer cancel()
	return c.rpc.RegisterWallet(ctx, &pb.RegisterWalletRequest{AccountRef: accountRef, Ufvk: ufvk, BirthdayHeight: birthday})
}

func (c *Client) WalletStatus(ctx context.Context, accountRef string) (*WalletStatus, error) {
	ctx, cancel := call(ctx)
	defer cancel()
	return c.rpc.GetWalletStatus(ctx, &pb.WalletRef{AccountRef: accountRef})
}

func (c *Client) ReceivingAddress(ctx context.Context, accountRef, reference string) (string, string, error) {
	ctx, cancel := call(ctx)
	defer cancel()
	r, err := c.rpc.CreateReceivingAddress(ctx, &pb.CreateReceivingAddressRequest{AccountRef: accountRef, Reference: reference})
	if err != nil {
		return "", "", err
	}
	return r.Address, r.DerivationReference, nil
}

func (c *Client) Payments(ctx context.Context, accountRef string, limit uint32) ([]*Payment, error) {
	ctx, cancel := call(ctx)
	defer cancel()
	r, err := c.rpc.ListDetectedPayments(ctx, &pb.ListDetectedPaymentsRequest{AccountRef: accountRef, Limit: limit})
	if err != nil {
		return nil, err
	}
	return r.Payments, nil
}

func (c *Client) Stream(ctx context.Context, after uint64, fn func(*PaymentEvent) error) error {
	s, err := c.rpc.StreamDetectedPayments(ctx, &pb.StreamRequest{AfterSeq: after})
	if err != nil {
		return err
	}
	for {
		ev, err := s.Recv()
		if err != nil {
			return err
		}
		if err := fn(ev); err != nil {
			return err
		}
	}
}

func (c *Client) SyncStatus(ctx context.Context) (*SyncStatus, error) {
	ctx, cancel := call(ctx)
	defer cancel()
	return c.rpc.GetSyncStatus(ctx, &pb.SyncStatusRequest{})
}
