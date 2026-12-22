// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"net"
	"testing"
)

// The desktop's sync listener keeps its port across restarts, and moves only
// when another program holds it.
func TestListenSyncPortReusesItsPort(t *testing.T) {
	dir := t.TempDir()
	l1, err := listenSyncPort(dir)
	if err != nil {
		t.Fatal(err)
	}
	port := l1.Addr().(*net.TCPAddr).Port
	l1.Close()

	l2, err := listenSyncPort(dir)
	if err != nil {
		t.Fatal(err)
	}
	if got := l2.Addr().(*net.TCPAddr).Port; got != port {
		t.Fatalf("restart got port %d, want the saved %d", got, port)
	}

	// l2 still holds the port: a third start must take a new one and save it.
	l3, err := listenSyncPort(dir)
	if err != nil {
		t.Fatal(err)
	}
	moved := l3.Addr().(*net.TCPAddr).Port
	if moved == port {
		t.Fatalf("got the taken port %d", port)
	}
	l2.Close()
	l3.Close()
	l4, err := listenSyncPort(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer l4.Close()
	if got := l4.Addr().(*net.TCPAddr).Port; got != moved {
		t.Fatalf("after the move got %d, want the newly saved %d", got, moved)
	}
}
