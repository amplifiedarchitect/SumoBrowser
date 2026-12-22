// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package tor

import (
	"context"
	"encoding/binary"
	"fmt"
	"io"
	"net"
	"strconv"
	"time"
)

// SOCKSError is a SOCKS5 reply other than success. Tor's onion-service codes
// (prop 304): 0xF0 descriptor not found, 0xF1 descriptor invalid, 0xF2
// introduction failed, 0xF3 rendezvous failed, 0xF4 missing client
// authorization, 0xF5 wrong client authorization, 0xF6 bad address,
// 0xF7 introduction timed out.
type SOCKSError struct{ Code byte }

func (e SOCKSError) Error() string { return fmt.Sprintf("socks: reply 0x%02X", e.Code) }

// DialSOCKS connects to host:port through a SOCKS5 proxy, leaving the name to
// the proxy (tor resolves .onion itself). Tor's extended errors need the
// client to offer no-auth (0x00); username/password isolation is not used.
func DialSOCKS(ctx context.Context, proxy, addr string) (net.Conn, error) {
	host, portStr, err := net.SplitHostPort(addr)
	if err != nil {
		return nil, err
	}
	port, err := strconv.Atoi(portStr)
	if err != nil {
		return nil, err
	}
	var d net.Dialer
	c, err := d.DialContext(ctx, "tcp", proxy)
	if err != nil {
		return nil, err
	}
	if dl, ok := ctx.Deadline(); ok {
		_ = c.SetDeadline(dl)
	}
	fail := func(err error) (net.Conn, error) { c.Close(); return nil, err }
	if _, err := c.Write([]byte{5, 1, 0}); err != nil {
		return fail(err)
	}
	var b [2]byte
	if _, err := io.ReadFull(c, b[:]); err != nil {
		return fail(err)
	}
	if b[0] != 5 || b[1] != 0 {
		return fail(fmt.Errorf("socks: method refused (%v)", b))
	}
	req := []byte{5, 1, 0, 3, byte(len(host))}
	req = append(req, host...)
	req = binary.BigEndian.AppendUint16(req, uint16(port))
	if _, err := c.Write(req); err != nil {
		return fail(err)
	}
	var h [4]byte
	if _, err := io.ReadFull(c, h[:]); err != nil {
		return fail(err)
	}
	if h[1] != 0 {
		return fail(SOCKSError{h[1]})
	}
	var skip int
	switch h[3] {
	case 1:
		skip = 4
	case 4:
		skip = 16
	case 3:
		var n [1]byte
		if _, err := io.ReadFull(c, n[:]); err != nil {
			return fail(err)
		}
		skip = int(n[0])
	}
	if _, err := io.ReadFull(c, make([]byte, skip+2)); err != nil {
		return fail(err)
	}
	_ = c.SetDeadline(time.Time{})
	return c, nil
}
