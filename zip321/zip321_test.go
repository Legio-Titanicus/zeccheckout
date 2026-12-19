package zip321

import (
	"strings"
	"testing"
)

func TestFormatAmount(t *testing.T) {
	cases := map[uint64]string{
		0:           "0",
		100_000_000: "1",
		123_456_789: "1.23456789",
		50_000_000:  "0.5",
		1:           "0.00000001",
	}
	for in, want := range cases {
		if got := FormatAmount(in); got != want {
			t.Errorf("FormatAmount(%d)=%q want %q", in, got, want)
		}
	}
}

func TestURI(t *testing.T) {
	got, err := Request{Address: "utest1abc", Zatoshis: 150_000_000, Memo: []byte("This is a memo"), Message: "Thank you"}.URI()
	if err != nil {
		t.Fatal(err)
	}
	want := "zcash:utest1abc?amount=1.5&memo=VGhpcyBpcyBhIG1lbW8&message=Thank%20you"
	if got != want {
		t.Errorf("got %q want %q", got, want)
	}
}

func TestURIErrors(t *testing.T) {
	if _, err := (Request{}).URI(); err == nil {
		t.Error("expected error for empty address")
	}
	if _, err := (Request{Address: "a", Memo: []byte(strings.Repeat("x", 513))}).URI(); err == nil {
		t.Error("expected error for oversized memo")
	}
}

func TestParseAmount(t *testing.T) {
	ok := map[string]uint64{"1": 100_000_000, "0.5": 50_000_000, "1,5": 150_000_000, ".25": 25_000_000, "0.00000001": 1, "1.": 100_000_000}
	for in, want := range ok {
		if got, err := ParseAmount(in); err != nil || got != want {
			t.Errorf("ParseAmount(%q)=%d,%v want %d", in, got, err, want)
		}
	}
	for _, in := range []string{"", ".", "0", "abc", "-1", "1.123456789", "21000001", "1e3", "1.2.3"} {
		if _, err := ParseAmount(in); err == nil {
			t.Errorf("ParseAmount(%q) should fail", in)
		}
	}
}
