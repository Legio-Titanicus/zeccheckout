// Package repository implements every store interface on PostgreSQL (pgx). Queries are parameterised;
// every merchant-scoped query filters by merchant_id taken from the authenticated context, never from input.
package repository

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/shopspring/decimal"

	"github.com/zecpay/zecpay/backend/internal/apperr"
)

type Postgres struct{ Pool *pgxpool.Pool }

func New(p *pgxpool.Pool) *Postgres { return &Postgres{Pool: p} }

// q is the common surface of a pool and a transaction.
type q interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

func (p *Postgres) tx(ctx context.Context, fn func(tx pgx.Tx) error) error {
	tx, err := p.Pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx) //nolint:errcheck
	if err := fn(tx); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func isUnique(err error) bool {
	var pe *pgconn.PgError
	return errors.As(err, &pe) && pe.Code == "23505"
}

func notFound(err error, what string) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return apperr.NotFoundErr(what + " not found")
	}
	return err
}

func dec(s string) decimal.Decimal {
	d, _ := decimal.NewFromString(s)
	return d
}

// ctxKey-free helper: null-if-empty for optional text parameters.
func nullStr(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}
