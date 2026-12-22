// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package cdpwire

import (
	"bytes"
	"io"
	"net"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

type counted struct {
	net.Conn
	sent *atomic.Int64
}

func (c counted) Write(p []byte) (int, error) {
	c.sent.Add(int64(len(p)))
	return c.Conn.Write(p)
}

// Each message arrives whole without waiting for the next one, both ways, and
// repeated text travels as a fraction of its size.
func TestDeflatedCarriesEachMessageAtOnce(t *testing.T) {
	a, b := net.Pipe()
	var sent atomic.Int64
	phone, pc := Deflated(counted{a, &sent}), Deflated(b)
	defer phone.Close()
	defer pc.Close()

	tree := []byte(strings.Repeat(`{"nodeId":"12","role":{"type":"role","value":"button"}},`, 5000))
	go func() { _, _ = phone.Write(tree) }()
	got := make([]byte, len(tree))
	_ = b.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := io.ReadFull(pc, got); err != nil {
		t.Fatalf("the tree did not arrive: %v", err)
	}
	if !bytes.Equal(got, tree) {
		t.Fatal("the tree arrived changed")
	}
	if n := sent.Load(); n > int64(len(tree))/10 {
		t.Fatalf("%d bytes sent for %d of repeated text", n, len(tree))
	}

	go func() { _, _ = pc.Write([]byte("ping")) }()
	small := make([]byte, 4)
	_ = a.SetReadDeadline(time.Now().Add(5 * time.Second))
	if _, err := io.ReadFull(phone, small); err != nil || string(small) != "ping" {
		t.Fatalf("a small message the other way: %q %v", small, err)
	}
}
