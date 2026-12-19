// Package http is the REST transport: routing, middleware and thin handlers (ТЗ §2.1, §13.3).
package http

import (
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	nethttp "net/http"

	"github.com/zecpay/zecpay/backend/internal/apperr"
	"github.com/zecpay/zecpay/backend/internal/auth"
)

func writeJSON(w nethttp.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

type errBody struct {
	Error string `json:"error"`
	Code  string `json:"code,omitempty"`
}

func writeErr(w nethttp.ResponseWriter, r *nethttp.Request, err error) {
	code, msg, public := classify(err)
	if !public {
		slog.Error("request failed", "path", r.URL.Path, "method", r.Method, "request_id", requestID(r), "err", err)
	}
	writeJSON(w, code, errBody{Error: msg})
}

// classify maps an error to an HTTP status and a client-safe message. Unclassified errors never leak details.
func classify(err error) (int, string, bool) {
	switch {
	case errors.Is(err, auth.ErrInvalidCredentials):
		return nethttp.StatusUnauthorized, err.Error(), true
	case errors.Is(err, auth.ErrInvalidToken):
		return nethttp.StatusUnauthorized, "authentication required", true
	case errors.Is(err, auth.ErrEmailTaken):
		return nethttp.StatusConflict, err.Error(), true
	case errors.Is(err, auth.ErrWeakPassword), errors.Is(err, auth.ErrInvalidEmail):
		return nethttp.StatusUnprocessableEntity, err.Error(), true
	}
	var ae *apperr.Error
	if errors.As(err, &ae) {
		switch ae.Kind {
		case apperr.Invalid:
			return nethttp.StatusUnprocessableEntity, ae.Msg, true
		case apperr.NotFound:
			return nethttp.StatusNotFound, ae.Msg, true
		case apperr.Conflict:
			return nethttp.StatusConflict, ae.Msg, true
		case apperr.Forbidden:
			return nethttp.StatusForbidden, ae.Msg, true
		case apperr.Unauthorized:
			return nethttp.StatusUnauthorized, ae.Msg, true
		case apperr.Unavailable:
			return nethttp.StatusServiceUnavailable, ae.Msg, true
		}
	}
	return nethttp.StatusInternalServerError, "internal error", false
}

const maxBody = 1 << 20

// decode reads a JSON body strictly: unknown fields and trailing data are rejected.
func decode(w nethttp.ResponseWriter, r *nethttp.Request, v any) error {
	dec := json.NewDecoder(nethttp.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		if errors.Is(err, io.EOF) {
			return apperr.InvalidInput("request body is required")
		}
		return apperr.InvalidInput("invalid JSON body: " + err.Error())
	}
	if dec.More() {
		return apperr.InvalidInput("unexpected data after the JSON body")
	}
	return nil
}
