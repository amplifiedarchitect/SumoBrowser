// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package syncsrv_test

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"sumo/link/internal/syncclient"
	"sumo/link/internal/syncsrv"
)

func newKey(t *testing.T) ed25519.PrivateKey {
	t.Helper()
	_, k, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	return k
}

type fixture struct {
	srv   *syncsrv.Server
	http  *httptest.Server
	chain atomic.Value
	path  string
}

func setup(t *testing.T) *fixture {
	t.Helper()
	f := &fixture{path: filepath.Join(t.TempDir(), "sync.db")}
	f.chain.Store("")
	s, err := syncsrv.Open(f.path, func() string { return f.chain.Load().(string) })
	if err != nil {
		t.Fatal(err)
	}
	f.srv = s
	f.http = httptest.NewServer(s)
	t.Cleanup(func() { f.http.Close(); s.Close() })
	return f
}

func (f *fixture) client(key ed25519.PrivateKey, guid string) *syncclient.Client {
	return &syncclient.Client{HTTP: f.http.Client(), Base: f.http.URL + "/v2", Key: key, GUID: guid}
}

func TestOnlyTheChainSet(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	mine, other := newKey(t), newKey(t)
	a := f.client(mine, "guid-a")
	if _, code, _ := a.CommitBookmark(ctx, "b1", []byte("x")); code != http.StatusForbidden {
		t.Fatalf("no chain set: want 403, got %d", code)
	}
	f.chain.Store(a.ChainID())
	rsp, code, err := a.CommitBookmark(ctx, "b1", []byte("x"))
	if err != nil || code != http.StatusOK || len(rsp.GetCommit().GetEntryresponse()) != 1 {
		t.Fatalf("own chain commit: %d %v %v", code, err, rsp)
	}
	b := f.client(other, "guid-b")
	if _, code, _ := b.CommitBookmark(ctx, "b2", []byte("y")); code != http.StatusForbidden {
		t.Fatalf("a wrong seed: want 403, got %d", code)
	}
	if _, code, _ := b.Notify(ctx, -1, 0); code != http.StatusForbidden {
		t.Fatalf("a wrong seed on notify: want 403, got %d", code)
	}
	// No token at all.
	resp, err := http.Post(f.http.URL+"/v2/command/", "application/octet-stream", bytes.NewReader(nil))
	if err != nil || resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("no token: want 401, got %v %v", resp.StatusCode, err)
	}
	resp.Body.Close()
}

func TestCommitThenFetchOnAnotherDevice(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	key := newKey(t)
	pc, phone := f.client(key, "guid-pc"), f.client(key, "guid-phone")
	f.chain.Store(pc.ChainID())
	for i, id := range []string{"b1", "b2", "b3"} {
		if _, code, err := pc.CommitBookmark(ctx, id, []byte{byte(i)}); err != nil || code != http.StatusOK {
			t.Fatalf("commit %s: %d %v", id, code, err)
		}
	}
	got, tok, code, err := phone.Bookmarks(ctx, 0)
	if err != nil || code != http.StatusOK {
		t.Fatalf("get updates: %d %v", code, err)
	}
	if len(got) != 3 {
		t.Fatalf("want 3 bookmarks, got %d", len(got))
	}
	if again, _, _, _ := phone.Bookmarks(ctx, tok); len(again) != 0 {
		t.Fatalf("after the token: want 0, got %d", len(again))
	}
}

func TestNotifyWakesOtherDevicesOnly(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	key := newKey(t)
	pc, phone := f.client(key, "guid-pc"), f.client(key, "guid-phone")
	f.chain.Store(pc.ChainID())

	n0, code, err := phone.Notify(ctx, -1, 0)
	if err != nil || code != http.StatusOK || n0.Changed {
		t.Fatalf("first notify: %d %v %+v", code, err, n0)
	}
	done := make(chan syncclient.Notify, 1)
	go func() {
		n, _, _ := phone.Notify(ctx, n0.Seq, 20*time.Second)
		done <- n
	}()
	time.Sleep(200 * time.Millisecond)
	start := time.Now()
	if _, code, _ := pc.CommitBookmark(ctx, "b1", []byte("x")); code != http.StatusOK {
		t.Fatalf("commit: %d", code)
	}
	select {
	case n := <-done:
		if !n.Changed || n.Seq <= n0.Seq {
			t.Fatalf("woken: %+v", n)
		}
		if d := time.Since(start); d > time.Second {
			t.Fatalf("woke after %v, want < 1 s", d)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("notify did not return after another device's commit")
	}

	// The committer's own commit does not wake it: it times out unchanged, with the new seq.
	n1, _, _ := pc.Notify(ctx, -1, 0)
	go func() {
		n, _, _ := pc.Notify(ctx, n1.Seq, 2*time.Second)
		done <- n
	}()
	time.Sleep(200 * time.Millisecond)
	pc.CommitBookmark(ctx, "b2", []byte("y"))
	n := <-done
	if n.Changed || n.Seq != n1.Seq+1 {
		t.Fatalf("own commit: want unchanged at seq %d, got %+v", n1.Seq+1, n)
	}

	// A seq from before a restart reads as changed at once.
	if n, _, _ := phone.Notify(ctx, 5, 10*time.Second); !n.Changed {
		t.Fatalf("an old seq: want changed, got %+v", n)
	}
}

func TestStoreHasNoPlaintextAndClearChain(t *testing.T) {
	f := setup(t)
	ctx := context.Background()
	key := newKey(t)
	pc := f.client(key, "guid-pc")
	f.chain.Store(pc.ChainID())
	// What a browser sends: the bookmark encrypted before it leaves (here an
	// opaque blob standing for it); the URL and title never reach the server.
	secret := []byte("https://example.com/private-page-title")
	blob := make([]byte, len(secret))
	rand.Read(blob)
	if _, code, _ := pc.CommitBookmark(ctx, "b1", []byte(base64.StdEncoding.EncodeToString(blob))); code != http.StatusOK {
		t.Fatalf("commit: %d", code)
	}
	f.http.Close()
	f.srv.Close()
	raw, err := os.ReadFile(f.path)
	if err != nil {
		t.Fatal(err)
	}
	if wal, err := os.ReadFile(f.path + "-wal"); err == nil {
		raw = append(raw, wal...)
	}
	if bytes.Contains(raw, secret) {
		t.Fatal("sync.db holds the plaintext")
	}

	// Reopen: the item survived; ClearChain removes it.
	s2, err := syncsrv.Open(f.path, func() string { return pc.ChainID() })
	if err != nil {
		t.Fatal(err)
	}
	defer s2.Close()
	h := httptest.NewServer(s2)
	defer h.Close()
	c := &syncclient.Client{HTTP: h.Client(), Base: h.URL + "/v2", Key: key, GUID: "guid-pc"}
	if got, _, _, _ := c.Bookmarks(ctx, 0); len(got) != 1 {
		t.Fatalf("after reopen: want 1, got %d", len(got))
	}
	if err := s2.ClearChain(ctx, pc.ChainID()); err != nil {
		t.Fatal(err)
	}
	if got, _, _, _ := c.Bookmarks(ctx, 0); len(got) != 0 {
		t.Fatalf("after ClearChain: want 0, got %d", len(got))
	}
}
