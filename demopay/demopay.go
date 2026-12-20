// Package demopay pays invoices from a zecd wallet over its JSON-RPC. It exists for demos on
// testnet only: it spends money, so the server enables it solely when DEMO_PAY=1 on testnet.
package demopay

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/zecpay/zecpay/zip321"
)

// RPCError is an error object returned by zecd.
type RPCError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *RPCError) Error() string { return fmt.Sprintf("zecd: %s (code %d)", e.Message, e.Code) }

// ErrInsufficientFunds means the wallet cannot cover the amount plus fee.
var ErrInsufficientFunds = errors.New("the demo wallet does not have enough spendable funds for this amount")

type Client struct {
	URL, User, Pass string
	HTTP            *http.Client
}

func (c *Client) client() *http.Client {
	if c.HTTP != nil {
		return c.HTTP
	}
	return &http.Client{Timeout: 150 * time.Second} // proving a shielded send takes seconds
}

// Pay sends zatoshis to address with the memo and returns the txid.
func (c *Client) Pay(address string, zatoshis uint64, memo string) (string, error) {
	params := []any{address, zip321.FormatAmount(zatoshis), "", "", false, false, nil, "", false, nil, true}
	if memo != "" {
		params = append(params, hex.EncodeToString([]byte(memo)))
	}
	body, _ := json.Marshal(map[string]any{"jsonrpc": "1.0", "id": 1, "method": "sendtoaddress", "params": params})
	req, err := http.NewRequest(http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.SetBasicAuth(c.User, c.Pass)
	req.Header.Set("Content-Type", "text/plain")
	res, err := c.client().Do(req)
	if err != nil {
		return "", fmt.Errorf("demo wallet unreachable (start it: docker compose --profile demo up -d zecd): %w", err)
	}
	defer res.Body.Close()

	var out struct {
		Result json.RawMessage `json:"result"`
		Error  *RPCError       `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return "", fmt.Errorf("zecd: unexpected response (HTTP %d)", res.StatusCode)
	}
	if out.Error != nil {
		if out.Error.Code == -6 {
			return "", ErrInsufficientFunds
		}
		return "", out.Error
	}
	var verbose struct {
		TxID string `json:"txid"`
	}
	if json.Unmarshal(out.Result, &verbose) == nil && verbose.TxID != "" {
		return verbose.TxID, nil
	}
	var plain string
	if json.Unmarshal(out.Result, &plain) == nil && plain != "" {
		return plain, nil
	}
	return "", errors.New("zecd: no txid in response")
}

// Balance returns the spendable and unconfirmed balance (in ZEC) reported by zecd.
func (c *Client) Balance() (spendable, unconfirmed string, err error) {
	body, _ := json.Marshal(map[string]any{"jsonrpc": "1.0", "id": 1, "method": "getwalletinfo", "params": []any{}})
	req, err := http.NewRequest(http.MethodPost, c.URL, bytes.NewReader(body))
	if err != nil {
		return "", "", err
	}
	req.SetBasicAuth(c.User, c.Pass)
	req.Header.Set("Content-Type", "text/plain")
	res, err := c.client().Do(req)
	if err != nil {
		return "", "", fmt.Errorf("wallet unreachable: %w", err)
	}
	defer res.Body.Close()
	var out struct {
		Result struct {
			Balance     json.Number `json:"balance"`
			Unconfirmed json.Number `json:"unconfirmed_balance"`
		} `json:"result"`
		Error *RPCError `json:"error"`
	}
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil {
		return "", "", fmt.Errorf("zecd: unexpected response (HTTP %d)", res.StatusCode)
	}
	if out.Error != nil {
		return "", "", out.Error
	}
	return out.Result.Balance.String(), out.Result.Unconfirmed.String(), nil
}
