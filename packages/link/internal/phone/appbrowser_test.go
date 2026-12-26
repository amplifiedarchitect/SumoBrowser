// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"strings"
	"testing"
	"time"
)

// echoApp answers each command with its own method, as the app's browser would.
func echoApp(t *testing.T) (*AppBrowser, chan int64) {
	t.Helper()
	b := &AppBrowser{}
	closed := make(chan int64, 1)
	b.Receive = func(connection int64, message []byte) {
		var call struct {
			ID     int64  `json:"id"`
			Method string `json:"method"`
		}
		if err := json.Unmarshal(message, &call); err != nil {
			t.Errorf("not JSON: %s", message)
			return
		}
		answer, _ := json.Marshal(map[string]any{"objectId": call.Method})
		b.Send(connection, append([]byte(`{"id":`+jsonInt(call.ID)+`,"result":`), append(answer, '}')...))
	}
	b.Closed = func(connection int64) { closed <- connection }
	return b, closed
}

func jsonInt(n int64) string {
	b, _ := json.Marshal(n)
	return string(b)
}

func TestAppBrowserSaysWhereItsSocketIs(t *testing.T) {
	b, _ := echoApp(t)
	client := http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) { return b.dial(ctx) }}}
	resp, err := client.Get("http://127.0.0.1:9000/json/version")
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(resp.Body)
	if !strings.Contains(string(body), `"webSocketDebuggerUrl":"ws://127.0.0.1:9000/devtools/browser"`) {
		t.Fatalf("got %s", body)
	}
}

func TestAppBrowserBehindTheProxy(t *testing.T) {
	b, closed := echoApp(t)
	browser, _ := b.dial(context.Background())
	pc, stream := net.Pipe()
	go func() { serveCDP(stream, browser); stream.Close(); browser.Close() }()
	_ = pc.SetDeadline(time.Now().Add(10 * time.Second))

	r := bufio.NewReader(pc)
	if _, err := io.WriteString(pc, "GET /devtools/browser HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"); err != nil {
		t.Fatal(err)
	}
	resp, err := http.ReadResponse(r, nil)
	if err != nil {
		t.Fatal(err)
	}
	// The key and its answer are the example of RFC 6455.
	if got := resp.Header.Get("Sec-WebSocket-Accept"); resp.StatusCode != 101 || got != "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=" {
		t.Fatalf("status %d, accept %q", resp.StatusCode, got)
	}

	ask := func(message string) string {
		t.Helper()
		if _, err := pc.Write(textFrame([]byte(message), true)); err != nil {
			t.Fatal(err)
		}
		f, err := readFrame(r)
		if err != nil {
			t.Fatal(err)
		}
		return string(f.plain())
	}
	if got := ask(`{"id":7,"method":"Target.getTargets"}`); got != `{"id":7,"result":{"objectId":"Target.getTargets"}}` {
		t.Fatalf("got %s", got)
	}
	got := ask(`{"id":8,"method":"SumoLink.batch","params":{"steps":[{"method":"DOM.resolveNode"},{"method":"DOM.focus","params":{"objectId":{"$ref":[0,"objectId"]}}}]}}`)
	if !strings.Contains(got, `"DOM.focus"`) || !strings.HasPrefix(got, `{"id":8,`) {
		t.Fatalf("got %s", got)
	}
	pc.Close()
	select {
	case id := <-closed:
		b.Send(id, []byte("{}")) // a message after the end goes nowhere
	case <-time.After(5 * time.Second):
		t.Fatal("the end of the connection was not told")
	}
}

// A command that comes in several frames reaches the app whole.
func TestAppBrowserJoinsFrames(t *testing.T) {
	b := &AppBrowser{Closed: func(int64) {}}
	got := make(chan string, 1)
	b.Receive = func(_ int64, message []byte) { got <- string(message) }
	head := func(first byte, text string) string { return string([]byte{first, byte(len(text))}) + text }
	b.read(bufio.NewReader(strings.NewReader(head(0x01, `{"id"`)+head(0x89, "ping")+head(0x80, `:1}`))), 1)
	if message := <-got; message != `{"id":1}` {
		t.Fatalf("got %q", message)
	}
}
