// Package zip321 builds ZIP-321 payment request URIs (zcash:<addr>?amount=..&memo=..).
package zip321

import (
	"encoding/base64"
	"errors"
	"fmt"
	"net/url"
	"strings"
)

const zatoshiPerZEC = 100_000_000

// MaxMemoBytes is the size of the Zcash shielded memo field.
const MaxMemoBytes = 512

// Request is a single-recipient payment request.
type Request struct {
	Address  string
	Zatoshis uint64 // 0 means "no amount specified"
	Memo     []byte // optional, only valid for shielded addresses
	Message  string // optional human-readable note
}

// FormatAmount renders zatoshis as a ZEC decimal without trailing zeros.
func FormatAmount(z uint64) string {
	whole, frac := z/zatoshiPerZEC, z%zatoshiPerZEC
	if frac == 0 {
		return fmt.Sprintf("%d", whole)
	}
	f := strings.TrimRight(fmt.Sprintf("%08d", frac), "0")
	return fmt.Sprintf("%d.%s", whole, f)
}

// URI returns the zcash: payment URI.
func (r Request) URI() (string, error) {
	if r.Address == "" {
		return "", errors.New("zip321: empty address")
	}
	if len(r.Memo) > MaxMemoBytes {
		return "", fmt.Errorf("zip321: memo is %d bytes, max %d", len(r.Memo), MaxMemoBytes)
	}
	var params []string
	if r.Zatoshis > 0 {
		params = append(params, "amount="+FormatAmount(r.Zatoshis))
	}
	if len(r.Memo) > 0 {
		params = append(params, "memo="+base64.RawURLEncoding.EncodeToString(r.Memo))
	}
	if r.Message != "" {
		params = append(params, "message="+url.PathEscape(r.Message))
	}
	uri := "zcash:" + r.Address
	if len(params) > 0 {
		uri += "?" + strings.Join(params, "&")
	}
	return uri, nil
}

// ParseAmount converts a decimal ZEC string ("1.5", "0.00000001") to zatoshis
// without floating point. At most 8 decimals; must be > 0 and <= 21,000,000 ZEC.
func ParseAmount(s string) (uint64, error) {
	s = strings.TrimSpace(strings.ReplaceAll(s, ",", "."))
	whole, frac, _ := strings.Cut(s, ".")
	if whole == "" && frac == "" || len(frac) > 8 {
		return 0, fmt.Errorf("zip321: invalid amount %q", s)
	}
	var w, f uint64
	for _, c := range whole {
		if c < '0' || c > '9' {
			return 0, fmt.Errorf("zip321: invalid amount %q", s)
		}
		if w = w*10 + uint64(c-'0'); w > 21_000_000 {
			return 0, fmt.Errorf("zip321: amount too large")
		}
	}
	for _, c := range frac + strings.Repeat("0", 8-len(frac)) {
		if c < '0' || c > '9' {
			return 0, fmt.Errorf("zip321: invalid amount %q", s)
		}
		f = f*10 + uint64(c-'0')
	}
	z := w*zatoshiPerZEC + f
	if z == 0 || z > 21_000_000*zatoshiPerZEC {
		return 0, fmt.Errorf("zip321: amount out of range")
	}
	return z, nil
}
