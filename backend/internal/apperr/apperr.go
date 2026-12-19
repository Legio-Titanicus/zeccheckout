// Package apperr defines typed application errors that the HTTP layer maps to status codes.
package apperr

import "errors"

type Kind int

const (
	Invalid Kind = iota + 1 // 400/422
	NotFound
	Conflict
	Forbidden
	Unauthorized
	Unavailable // dependency down: 503
)

type Error struct {
	Kind Kind
	Msg  string
}

func (e *Error) Error() string { return e.Msg }

func New(k Kind, msg string) error { return &Error{Kind: k, Msg: msg} }

func InvalidInput(msg string) error   { return New(Invalid, msg) }
func NotFoundErr(msg string) error    { return New(NotFound, msg) }
func ConflictErr(msg string) error    { return New(Conflict, msg) }
func ForbiddenErr(msg string) error   { return New(Forbidden, msg) }
func UnavailableErr(msg string) error { return New(Unavailable, msg) }

// KindOf returns the kind of err, or 0 for an unclassified (internal) error.
func KindOf(err error) Kind {
	var e *Error
	if errors.As(err, &e) {
		return e.Kind
	}
	return 0
}
