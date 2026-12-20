package mcpserver

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sync"
	"time"

	"github.com/zecpay/zecpay/zip321"
)

// Policy is the spending policy enforced in code, outside the model's reach.
type Policy struct {
	MaxPerPayment uint64 // zatoshi
	MaxPerDay     uint64 // zatoshi
	StatePath     string // JSON journal: daily total and invoices already paid
	Now           func() time.Time

	mu sync.Mutex
}

type payRecord struct {
	TxID      string `json:"txid,omitempty"`
	Zatoshi   uint64 `json:"zatoshi"`
	At        string `json:"at"`
	Uncertain bool   `json:"uncertain,omitempty"` // the wallet call failed after the request may have been sent
}

type state struct {
	Day   string               `json:"day"`
	Spent uint64               `json:"spent_today"`
	Paid  map[string]payRecord `json:"paid"` // checkout token -> record
}

func (p *Policy) now() time.Time {
	if p.Now != nil {
		return p.Now()
	}
	return time.Now()
}

func (p *Policy) load() state {
	st := state{Paid: map[string]payRecord{}}
	if p.StatePath != "" {
		if b, err := os.ReadFile(p.StatePath); err == nil {
			_ = json.Unmarshal(b, &st)
		}
	}
	if st.Paid == nil {
		st.Paid = map[string]payRecord{}
	}
	if today := p.now().UTC().Format("2006-01-02"); st.Day != today {
		st.Day, st.Spent = today, 0
	}
	return st
}

func (p *Policy) save(st state) error {
	if p.StatePath == "" {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(p.StatePath), 0o700); err != nil {
		return err
	}
	b, _ := json.MarshalIndent(st, "", "  ")
	tmp := p.StatePath + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, p.StatePath)
}

// Decision is the outcome of Check.
type Decision struct {
	Prior       *payRecord // set when this invoice was already paid (or attempted) by this agent
	RemainToday uint64
}

// Check decides whether paying zat for token is allowed. maxZat is the ceiling the caller (the
// model) declared; the invoice must not exceed it.
func (p *Policy) Check(token string, zat, maxZat uint64) (Decision, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	st := p.load()
	if r, ok := st.Paid[token]; ok {
		return Decision{Prior: &r}, nil
	}
	left := uint64(0)
	if p.MaxPerDay > st.Spent {
		left = p.MaxPerDay - st.Spent
	}
	switch {
	case zat == 0:
		return Decision{}, errors.New("invoice amount is zero")
	case zat > maxZat:
		return Decision{}, fmt.Errorf("invoice costs %s ZEC, above the max_amount_zec you set (%s)", zip321.FormatAmount(zat), zip321.FormatAmount(maxZat))
	case zat > p.MaxPerPayment:
		return Decision{}, fmt.Errorf("invoice costs %s ZEC, above the per-payment limit %s ZEC (MCP_MAX_PER_PAYMENT_ZEC)", zip321.FormatAmount(zat), zip321.FormatAmount(p.MaxPerPayment))
	case zat > left:
		return Decision{}, fmt.Errorf("invoice costs %s ZEC but only %s ZEC is left of today's limit (MCP_MAX_PER_DAY_ZEC)", zip321.FormatAmount(zat), zip321.FormatAmount(left))
	}
	return Decision{RemainToday: left}, nil
}

// Pay runs send under the policy lock (so two calls cannot pay the same invoice or overrun the
// daily limit) and records the result. A failed call whose outcome is unknown is journaled as
// uncertain and blocks a second attempt until the operator reviews the wallet.
func (p *Policy) Pay(token string, zat, maxZat uint64, send func() (string, error), definitelyNotSent func(error) bool) (txid string, prior *payRecord, err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	st := p.load()
	if r, ok := st.Paid[token]; ok {
		return r.TxID, &r, nil
	}
	if zat > maxZat || zat > p.MaxPerPayment || p.MaxPerDay < st.Spent || zat > p.MaxPerDay-st.Spent {
		return "", nil, errors.New("spending policy changed or exceeded; run the dry-run again")
	}
	txid, err = send()
	if err != nil {
		if !definitelyNotSent(err) {
			st.Paid[token] = payRecord{Zatoshi: zat, At: p.now().UTC().Format(time.RFC3339), Uncertain: true}
			st.Spent += zat
			_ = p.save(st)
			return "", nil, fmt.Errorf("%w (outcome unknown: check the wallet before paying again; this invoice is now locked)", err)
		}
		return "", nil, err
	}
	st.Paid[token] = payRecord{TxID: txid, Zatoshi: zat, At: p.now().UTC().Format(time.RFC3339)}
	st.Spent += zat
	if err := p.save(st); err != nil {
		return txid, nil, fmt.Errorf("paid (txid %s) but the journal could not be saved: %w", txid, err)
	}
	return txid, nil, nil
}
