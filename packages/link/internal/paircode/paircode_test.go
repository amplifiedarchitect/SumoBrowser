// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package paircode

import (
	"context"
	"encoding/base64"
	"errors"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"sumo/link/internal/keys"
)

func TestANewCodeIsTwelveCharactersWithoutLookAlikes(t *testing.T) {
	seen := map[string]bool{}
	for range 200 {
		c := New()
		if len(c) != 14 || c[4] != '-' || c[9] != '-' {
			t.Fatalf("format: %q", c)
		}
		n, err := Normalize(c)
		if err != nil || len(n) != Length {
			t.Fatalf("Normalize(%q) = %q, %v", c, n, err)
		}
		if strings.ContainsAny(n, "01OILUV") {
			t.Fatalf("look-alike in %q", c)
		}
		seen[n] = true
	}
	if len(seen) != 200 {
		t.Fatalf("%d different codes of 200", len(seen))
	}
}

func TestATypedCodeIsReadWithOrWithoutDashesInAnyCase(t *testing.T) {
	for _, typed := range []string{"K7QM-2XPD-9RTA", "k7qm2xpd9rta", " k7qm 2xpd 9rta ", "K7QM-2xpd-9RTA"} {
		if n, err := Normalize(typed); err != nil || n != "K7QM2XPD9RTA" {
			t.Errorf("Normalize(%q) = %q, %v", typed, n, err)
		}
	}
	for _, bad := range []string{"", "K7QM-2XPD-9RT", "K7QM-2XPD-9RTAA", "K7QM-2XPD-9RT0", "K7QM-2XPD-9RTÄ", "K7QM_2XPD_9RTA"} {
		if _, err := Normalize(bad); !errors.Is(err, ErrBadCode) {
			t.Errorf("Normalize(%q) took it", bad)
		}
	}
}

func TestBothSidesDeriveTheSameKeysAndAnotherCodeOthers(t *testing.T) {
	a1, err := Derive("K7QM2XPD9RTA")
	if err != nil {
		t.Fatal(err)
	}
	a2, _ := Derive("K7QM2XPD9RTA")
	b, _ := Derive("K7QM2XPD9RTB")
	if a1 != a2 {
		t.Fatal("the same code gave different keys")
	}
	if a1.OnionID == b.OnionID || a1.Client.Private == b.Client.Private || a1.PageToken == b.PageToken ||
		a1.OnionKey == b.OnionKey {
		t.Fatal("two codes share a key")
	}
	if len(a1.OnionID) != 56 || strings.Trim(a1.OnionID, "abcdefghijklmnopqrstuvwxyz234567") != "" ||
		!strings.HasSuffix(a1.OnionID, "d") { // a v3 address ends in its version, 3: "d"
		t.Fatalf("onion id %q", a1.OnionID)
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(a1.OnionKey, "ED25519-V3:"))
	if err != nil || len(raw) != 64 || raw[0]&7 != 0 || raw[31]&0xc0 != 0x40 {
		t.Fatalf("the onion key is not a clamped expanded ed25519 key")
	}
	if pub, err := keys.PublicFromPrivate(a1.Client.Private); err != nil || pub != a1.Client.Public {
		t.Fatal("the client key's halves do not match")
	}
	if _, err := Derive("k7qm-2xpd-9rta"); !errors.Is(err, ErrBadCode) {
		t.Fatal("Derive takes only a normalized code")
	}
}

// fakeTor records the client keys Fetch gives it.
type fakeTor struct {
	mu   sync.Mutex
	keys map[string]string
	adds int
}

func (f *fakeTor) ClientAuthAdd(id, priv string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.keys[id] = priv
	f.adds++
	return nil
}

func (f *fakeTor) ClientAuthRemove(id string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	delete(f.keys, id)
	return nil
}

func serve(t *testing.T, k Keys, text string) (*httptest.Server, chan bool) {
	done := make(chan bool, 4)
	srv := httptest.NewServer(NewPage(k, text, func(served bool) { done <- served }))
	t.Cleanup(srv.Close)
	return srv, done
}

func dialTo(srv *httptest.Server) func(context.Context, string) (net.Conn, error) {
	return func(ctx context.Context, _ string) (net.Conn, error) {
		var d net.Dialer
		return d.DialContext(ctx, "tcp", srv.Listener.Addr().String())
	}
}

func TestTheTextIsServedOnceAndTheKeyLeavesTor(t *testing.T) {
	k, _ := Derive("K7QM2XPD9RTA")
	srv, done := serve(t, k, "sumo-link://pair?v=1")
	ft := &fakeTor{keys: map[string]string{}}
	get := func() (Tor, error) { return ft, nil }
	text, err := Fetch(context.Background(), k, get, dialTo(srv), 5*time.Second)
	if err != nil || text != "sumo-link://pair?v=1" {
		t.Fatalf("Fetch = %q, %v", text, err)
	}
	if served := <-done; !served {
		t.Fatal("done(false) after a good read")
	}
	if len(ft.keys) != 0 || ft.adds == 0 {
		t.Fatalf("tor keys after: %v (adds %d)", ft.keys, ft.adds)
	}
	if _, err := Fetch(context.Background(), k, get, dialTo(srv), 5*time.Second); !errors.Is(err, ErrNotFound) {
		t.Fatalf("a used code: %v", err)
	}
}

func TestThreeWrongTokensEndThePage(t *testing.T) {
	k, _ := Derive("K7QM2XPD9RTA")
	srv, done := serve(t, k, "secret text")
	for i := range 3 {
		req, _ := http.NewRequest("GET", srv.URL+Path, nil)
		req.Header.Set("Authorization", "Bearer wrong")
		resp, err := http.DefaultClient.Do(req)
		if err != nil || resp.StatusCode != http.StatusUnauthorized {
			t.Fatalf("wrong token %d: %v %v", i, resp, err)
		}
		resp.Body.Close()
	}
	if served := <-done; served {
		t.Fatal("done(true) without a read")
	}
	ft := &fakeTor{keys: map[string]string{}}
	if _, err := Fetch(context.Background(), k, func() (Tor, error) { return ft, nil }, dialTo(srv), 5*time.Second); !errors.Is(err, ErrNotFound) {
		t.Fatalf("after three wrong tokens the right one still read: %v", err)
	}
}

func TestAWrongCodeFindsNothing(t *testing.T) {
	k, _ := Derive("K7QM2XPD9RTA")
	ft := &fakeTor{keys: map[string]string{}}
	dial := func(context.Context, string) (net.Conn, error) { return nil, errors.New("descriptor not found") }
	t0 := time.Now()
	_, err := Fetch(context.Background(), k, func() (Tor, error) { return ft, nil }, dial, 4*time.Second)
	if !errors.Is(err, ErrNotFound) || time.Since(t0) > 8*time.Second {
		t.Fatalf("a wrong code: %v after %v", err, time.Since(t0))
	}
	if len(ft.keys) != 0 {
		t.Fatal("the code's key stayed in tor")
	}
}
