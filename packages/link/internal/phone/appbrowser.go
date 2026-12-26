// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"context"
	"crypto/sha1"
	"encoding/base64"
	"fmt"
	"net"
	"net/http"
	"strings"
	"sync"
)

// AppBrowser is the DevTools socket of a browser that is part of this process
// (the iPhone app). It speaks Chromium's side of the socket, so the PC finds
// the phone's browser as it finds any other, and hands each message to the app.
type AppBrowser struct {
	// Receive gets the PC's messages, one at a time for each connection.
	Receive func(connection int64, message []byte)
	// Closed is called once when a connection is over.
	Closed func(connection int64)

	mu    sync.Mutex
	last  int64
	conns map[int64]chan []byte // each connection's messages on their way to the PC
}

// outbox: messages that may wait for a PC that reads slowly. One that does not
// read at all is let go.
const outbox = 4096

func (b *AppBrowser) dial(context.Context) (net.Conn, error) {
	ours, theirs := net.Pipe()
	go b.serve(ours)
	return theirs, nil
}

// Send passes the app's message to the PC. It never blocks.
func (b *AppBrowser) Send(connection int64, message []byte) {
	b.mu.Lock()
	defer b.mu.Unlock()
	out, ok := b.conns[connection]
	if !ok {
		return
	}
	select {
	case out <- message:
	default:
		b.endLocked(connection)
	}
}

func (b *AppBrowser) endLocked(connection int64) {
	if out, ok := b.conns[connection]; ok {
		delete(b.conns, connection)
		close(out)
	}
}

func (b *AppBrowser) serve(c net.Conn) {
	defer c.Close()
	r := bufio.NewReader(c)
	req, err := http.ReadRequest(r)
	if err != nil {
		return
	}
	if !strings.EqualFold(req.Header.Get("Upgrade"), "websocket") {
		// The first question of every DevTools client: where the browser's own socket is.
		body := fmt.Sprintf(`{"Browser":"Sumo","Protocol-Version":"1.3","webSocketDebuggerUrl":"ws://%s/devtools/browser"}`, req.Host)
		fmt.Fprintf(c, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", len(body), body)
		return
	}
	sum := sha1.Sum([]byte(req.Header.Get("Sec-WebSocket-Key") + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
	accept := base64.StdEncoding.EncodeToString(sum[:])
	if _, err := fmt.Fprintf(c, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", accept); err != nil {
		return
	}
	out := make(chan []byte, outbox)
	b.mu.Lock()
	b.last++
	id := b.last
	if b.conns == nil {
		b.conns = map[int64]chan []byte{}
	}
	b.conns[id] = out
	b.mu.Unlock()
	go func() {
		defer c.Close()
		for message := range out {
			if _, err := c.Write(textFrame(message, false)); err != nil {
				return
			}
		}
	}()
	b.read(r, id)
	b.mu.Lock()
	b.endLocked(id)
	b.mu.Unlock()
	b.Closed(id)
}

// read hands the app each message until the connection ends. A message may
// come in several frames.
func (b *AppBrowser) read(r *bufio.Reader, id int64) {
	const (
		final   = 0x80
		control = 0x08 // close, ping and pong
		closing = 0x08
	)
	var message []byte
	for {
		f, err := readFrame(r)
		if err != nil {
			return
		}
		kind := f.head[0] & 0x0f
		if kind&control != 0 {
			if kind == closing {
				return
			}
			continue // the link has its own checks that both ends are there
		}
		message = append(message, f.plain()...)
		if f.head[0]&final != 0 {
			b.Receive(id, message)
			message = nil
		}
	}
}
