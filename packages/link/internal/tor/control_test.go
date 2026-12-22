// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package tor

import (
	"bufio"
	"net"
	"strings"
	"testing"
	"time"
)

// A command with a line break in it would reach tor as two commands; the
// reply to the second would answer the next caller.
func TestDoRefusesLineBreaks(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	lines := make(chan string, 8)
	go func() {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		defer c.Close()
		r := bufio.NewReader(c)
		for {
			l, err := r.ReadString('\n')
			if err != nil {
				return
			}
			lines <- l
			_, _ = c.Write([]byte("250 OK\r\n"))
		}
	}()
	c, err := Dial(ln.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	key := strings.Repeat("A", 52)
	for _, bad := range []string{"ADD_ONION NEW:ED25519-V3 ClientAuthV3=" + key + "\r\nSIGNAL HALT",
		"GETINFO version\n", "x\ry"} {
		if _, err := c.Do(bad); err == nil {
			t.Errorf("Do(%q) was sent", bad)
		}
	}
	if _, err := c.Do("GETINFO version"); err != nil {
		t.Fatal(err)
	}
	select {
	case l := <-lines:
		if l != "GETINFO version\r\n" {
			t.Fatalf("tor got %q first", l)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("nothing reached tor")
	}
}
