// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"fmt"
	"io"
	"maps"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"sumo/link/internal/tor"
)

// network stands in for tor: a SOCKS port that knows which PC is at which onion, and a control port that notes the
// client keys it is given.
type network struct {
	mu    sync.Mutex
	pcs   map[string]string // onion -> 127.0.0.1:port
	keys  map[string]string // onion -> key
	socks string
	ctrl  *tor.Controller
}

func newNetwork(t *testing.T) *network {
	t.Helper()
	n := &network{pcs: map[string]string{}, keys: map[string]string{}}
	serve := func(each func(net.Conn)) string {
		ln, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { ln.Close() })
		go func() {
			for {
				c, err := ln.Accept()
				if err != nil {
					return
				}
				go each(c)
			}
		}()
		return ln.Addr().String()
	}
	n.socks = serve(n.carry)
	ctrl, err := tor.Dial(serve(n.obey))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ctrl.Close() })
	n.ctrl = ctrl
	return n
}

// carry is one SOCKS5 connection by name.
func (n *network) carry(c net.Conn) {
	defer c.Close()
	b := make([]byte, 262)
	if _, err := io.ReadFull(c, b[:2]); err != nil {
		return
	}
	_, _ = io.ReadFull(c, b[:b[1]])
	_, _ = c.Write([]byte{5, 0})
	_, _ = io.ReadFull(c, b[:5])
	name := make([]byte, int(b[4])+2)
	_, _ = io.ReadFull(c, name)
	onion := strings.TrimSuffix(string(name[:b[4]]), ".onion")
	n.mu.Lock()
	addr, key := n.pcs[onion], n.keys[onion]
	n.mu.Unlock()
	pc, err := net.Dial("tcp", addr)
	if err != nil || key == "" {
		_, _ = c.Write([]byte{5, 4, 0, 1, 0, 0, 0, 0, 0, 0})
		return
	}
	defer pc.Close()
	_, _ = c.Write([]byte{5, 0, 0, 1, 0, 0, 0, 0, 0, 0})
	go func() { _, _ = io.Copy(pc, c); pc.Close() }()
	_, _ = io.Copy(c, pc)
}

// obey is tor's control port.
func (n *network) obey(c net.Conn) {
	defer c.Close()
	r := bufio.NewReader(c)
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		f := strings.Fields(line)
		n.mu.Lock()
		switch {
		case f[0] == "ONION_CLIENT_AUTH_ADD":
			n.keys[f[1]] = f[2]
		case f[0] == "ONION_CLIENT_AUTH_REMOVE":
			delete(n.keys, f[1])
		case f[0] == "SIGNAL":
			clear(n.keys)
		}
		n.mu.Unlock()
		_, _ = c.Write([]byte("250 OK\r\n"))
	}
}

func (n *network) held() map[string]string {
	n.mu.Lock()
	defer n.mu.Unlock()
	return maps.Clone(n.keys)
}

func (n *network) group(t *testing.T, dir string) *Group {
	g := NewGroup(Config{Dir: dir, Key: testKey, TorExe: "/nonexistent/tor"})
	g.tor.torOn, g.tor.tor, g.tor.socks, g.tor.progress = true, &tor.Process{Ctrl: n.ctrl}, n.socks, 100
	t.Cleanup(func() { g.Stop() })
	return g
}

// api opens link number pc and gives the address of its routes.
func api(t *testing.T, g *Group, pc int) string {
	t.Helper()
	port, err := g.Open(pc, 0)
	if err != nil {
		t.Fatal(err)
	}
	return fmt.Sprintf("http://127.0.0.1:%d/link/%s", port, g.open[pc].secret)
}

// newPC is a computer with a model that says its name, and the text that pairs with it.
func (n *network) newPC(t *testing.T, name string) (d *desktop, code func() string) {
	d = newDesktop(t)
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { fmt.Fprintf(w, `{"is":%q}`, name) }))
	t.Cleanup(model.Close)
	d.ctl("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"})
	return d, func() string {
		text := d.ctl("POST", "/control/pair/start", nil)["payload"].(string)
		c, err := ParseCode(text)
		if err != nil {
			t.Fatal(err)
		}
		n.mu.Lock()
		n.pcs[c.Onion] = fmt.Sprintf("127.0.0.1:%d", d.ci.PhonePort)
		n.mu.Unlock()
		return text
	}
}

func pairWith(t *testing.T, at, code string) (int, map[string]any) {
	return do(t, "POST", at+"/pair", "", map[string]string{"payload": code, "name": "iPhone"})
}

func answers(t *testing.T, at, name string) {
	t.Helper()
	if code, out := do(t, "GET", at+"/ai/v1/models", "", nil); code != 200 || out["is"] != name {
		t.Errorf("%s: %d %v", name, code, out)
	}
}

func TestAPhoneWithTwoPCs(t *testing.T) {
	rotateWait = 0
	n, dir := newNetwork(t), t.TempDir()
	g := n.group(t, dir)
	_, homeCode := n.newPC(t, "home")
	_, workCode := n.newPC(t, "work")
	home, work := api(t, g, 0), api(t, g, 1)

	for at, code := range map[string]string{home: homeCode(), work: workCode()} {
		if code, out := pairWith(t, at, code); code != 200 {
			t.Fatalf("pair: %d %v", code, out)
		}
	}
	answers(t, home, "home")
	answers(t, work, "work")
	if keys := n.held(); len(keys) != 2 {
		t.Fatalf("tor holds %d keys", len(keys))
	}

	// The same PC a second time is refused, and nothing changes for the link that is there.
	again := api(t, g, 2)
	if code, out := pairWith(t, again, homeCode()); code != http.StatusConflict || out["error"] != ErrSamePC.Error() {
		t.Errorf("the same PC again: %d %v", code, out)
	}
	answers(t, home, "home")

	// Tor forgets every key with a fresh lookup: both go in again.
	before := n.held()
	g.tor.lookAgain(g.tor.tor, time.Now(), false)
	if !maps.Equal(before, n.held()) {
		t.Error("a fresh lookup lost a PC's key")
	}
	// While another PC answers, the next lookup waits: it would cost that one its circuits.
	looked := g.tor.looked
	if !g.open[1].othersAnswer() {
		t.Error("the other PC answers")
	}
	g.tor.lookAgain(g.tor.tor, time.Now(), true)
	if g.tor.looked != looked {
		t.Error("looked again at once")
	}

	// Another start of the app: both are there.
	g.Stop()
	if left := n.held(); len(left) != 0 {
		t.Errorf("keys after the stop: %d", len(left))
	}
	g = n.group(t, dir)
	home, work = api(t, g, 0), api(t, g, 1)
	answers(t, home, "home")
	answers(t, work, "work")

	// One goes, the other stays.
	if code, out := do(t, "POST", home+"/unpair", "", nil); code != 200 {
		t.Fatalf("unpair: %d %v", code, out)
	}
	if code, _ := do(t, "GET", home+"/ai/v1/models", "", nil); code != http.StatusServiceUnavailable {
		t.Errorf("the disconnected PC: %d", code)
	}
	answers(t, work, "work")
	if keys := n.held(); len(keys) != 1 {
		t.Errorf("tor holds %d keys", len(keys))
	}
	// Its place takes a new pairing.
	if code, out := pairWith(t, home, homeCode()); code != 200 {
		t.Fatalf("pair again: %d %v", code, out)
	}
	answers(t, home, "home")
}

func TestALinkOfAGroupOpensOnce(t *testing.T) {
	g := newNetwork(t).group(t, t.TempDir())
	first, err := g.Open(1, 0)
	if err != nil {
		t.Fatal(err)
	}
	if again, err := g.Open(1, 0); err != nil || again != first {
		t.Errorf("opened again: %d, %v", again, err)
	}
	g.Close(1)
	if ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", first)); err != nil {
		t.Error("a closed link still has its port")
	} else {
		ln.Close()
	}
	if _, err := g.Open(1, 0); err != nil {
		t.Error(err)
	}
	g.Stop()
	g.Stop()
	if _, err := g.Open(0, 0); err == nil {
		t.Error("a stopped group opened a link")
	}
}

func TestAProgramOpensPCsByLine(t *testing.T) {
	g := NewGroup(Config{Dir: t.TempDir(), Key: make([]byte, 32), TorExe: "none"})
	t.Cleanup(g.Stop)
	if g.Over(0) != nil {
		t.Error("PC 0 has ended before it began")
	}
	var n, port int
	said := g.Do("open 2\n")
	if c, _ := fmt.Sscanf(said, "OPEN %d %d", &n, &port); c != 2 || n != 2 || port == 0 {
		t.Fatalf("open: %q", said)
	}
	if again := g.Do("open 2\n"); again != said {
		t.Errorf("open again: %q, was %q", again, said)
	}
	over := g.Over(2)
	if said := g.Do("close 2\n"); said != "CLOSED 2" {
		t.Errorf("close: %q", said)
	}
	select {
	case <-over:
	default:
		t.Error("it is closed and has not ended")
	}
	for _, line := range []string{"open 0\n", "close 0\n", "open x\n", "\n", "stop 1\n"} {
		if said := g.Do(line); said != "UNKNOWN" {
			t.Errorf("%q: %q", line, said)
		}
	}
}
