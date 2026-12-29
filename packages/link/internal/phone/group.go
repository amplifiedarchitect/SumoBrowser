// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"path/filepath"
	"strconv"
	"sync"
)

// Group is a phone's links to several PCs: a Helper of its own for each, all through one tor and into one browser.
// PC 0 keeps its files in Config.Dir, as a phone with one PC does; PC n has Config.Dir/pcs/n.
type Group struct {
	cfg  Config
	tor  *sharedTor
	quit context.CancelFunc

	mu   sync.Mutex
	open map[int]*opened // nil once the group has stopped
}

type opened struct {
	*Helper
	at   int           // its port
	over chan struct{} // closed when the helper has ended
}

// NewGroup makes a group without links. cfg is every link's.
func NewGroup(cfg Config) *Group {
	ctx, quit := context.WithCancel(context.Background())
	return &Group{cfg: cfg, quit: quit, tor: newTor(ctx, cfg, filepath.Join(cfg.Dir, "tor")), open: map[int]*opened{}}
}

// Open starts the link to PC n on 127.0.0.1:port (another port when that one is taken) and gives its port; that of the
// running link when there is one.
func (g *Group) Open(n, port int) (int, error) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if g.open == nil {
		return 0, errors.New("the link has stopped")
	}
	if o := g.open[n]; o != nil {
		return o.at, nil
	}
	cfg := g.cfg
	if n != 0 {
		cfg.Dir = filepath.Join(cfg.Dir, "pcs", strconv.Itoa(n))
	}
	h, err := newLink(cfg, g.tor)
	if err != nil {
		return 0, err
	}
	ln, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		if ln, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			h.leave()
			return 0, err
		}
	}
	o := &opened{h, ln.Addr().(*net.TCPAddr).Port, make(chan struct{})}
	g.open[n] = o
	go func() {
		if err := h.Run(ln); err != nil {
			log.Printf("sumo-link: PC %d: %v", n, err)
		}
		h.leave()
		close(o.over)
	}()
	return o.at, nil
}

// Close ends the link to PC n and waits for it. Its files stay.
func (g *Group) Close(n int) {
	g.mu.Lock()
	defer g.mu.Unlock()
	if o := g.open[n]; o != nil {
		o.Quit()
		<-o.over
		delete(g.open, n)
	}
}

// Link is the running link to PC n, or nil.
func (g *Group) Link(n int) *Helper {
	g.mu.Lock()
	defer g.mu.Unlock()
	if o := g.open[n]; o != nil {
		return o.Helper
	}
	return nil
}

// Over is closed when the link to PC n has ended; nil when it was never opened.
func (g *Group) Over(n int) <-chan struct{} {
	g.mu.Lock()
	defer g.mu.Unlock()
	if o := g.open[n]; o != nil {
		return o.over
	}
	return nil
}

// Do is a line from an app that runs this as a program, and gives the line to answer with. "open N": "OPEN N <port>", or
// "OPEN N 0 <why not>". "close N": "CLOSED N". PC 0 is the program's own to open and close.
func (g *Group) Do(line string) string {
	var what string
	var n int
	if _, err := fmt.Sscanf(line, "%s %d", &what, &n); err != nil || n < 1 {
		return "UNKNOWN"
	}
	switch what {
	case "open":
		at, err := g.Open(n, 0)
		if err != nil {
			return fmt.Sprintf("OPEN %d 0 %v", n, err)
		}
		return fmt.Sprintf("OPEN %d %d", n, at)
	case "close":
		g.Close(n)
		return fmt.Sprintf("CLOSED %d", n)
	}
	return "UNKNOWN"
}

// Stop ends every link, then tor, and waits for all.
func (g *Group) Stop() {
	g.mu.Lock()
	defer g.mu.Unlock()
	for _, o := range g.open {
		o.Quit()
	}
	for _, o := range g.open {
		<-o.over
	}
	g.open = nil
	g.quit()
	g.tor.wg.Wait()
}

// leave takes h's key out of the tor it shared.
func (h *Helper) leave() {
	h.quit()
	h.setKey(h, "", "")
}
