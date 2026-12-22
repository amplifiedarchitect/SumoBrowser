// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package tor runs Sumo Link's own tor and speaks its control protocol
// (control-spec.txt): cookie authentication, onion services with client
// authorization (ADD_ONION / DEL_ONION), client keys (ONION_CLIENT_AUTH_ADD),
// bootstrap state and HS_DESC events.
package tor

import (
	"bufio"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Reply is one control-port reply: its status code and its lines without the
// "NNN-"/"NNN " prefix. Data lines ("NNN+") are folded into the line before.
type Reply struct {
	Code  int
	Lines []string
}

// Err returns nil for a 2xx reply.
func (r Reply) Err() error {
	if r.Code >= 200 && r.Code < 300 {
		return nil
	}
	return fmt.Errorf("tor: %d %s", r.Code, strings.Join(r.Lines, " | "))
}

// Controller is a connection to tor's control port.
type Controller struct {
	conn    net.Conn
	mu      sync.Mutex // one command at a time
	replies chan Reply
	done    chan struct{}

	evMu   sync.Mutex
	events []func(line string)
}

// Dial connects to a control port ("127.0.0.1:9051").
func Dial(addr string) (*Controller, error) {
	conn, err := net.DialTimeout("tcp", addr, 10*time.Second)
	if err != nil {
		return nil, err
	}
	c := &Controller{conn: conn, replies: make(chan Reply, 4), done: make(chan struct{})}
	go c.read()
	return c, nil
}

// OnEvent registers a callback for asynchronous events (the line after "650 ").
func (c *Controller) OnEvent(f func(line string)) {
	c.evMu.Lock()
	c.events = append(c.events, f)
	c.evMu.Unlock()
}

func (c *Controller) read() {
	defer close(c.done)
	r := bufio.NewReader(c.conn)
	var cur Reply
	for {
		line, err := r.ReadString('\n')
		if err != nil {
			return
		}
		line = strings.TrimRight(line, "\r\n")
		if len(line) < 4 {
			continue
		}
		code, err := strconv.Atoi(line[:3])
		if err != nil {
			continue
		}
		sep, text := line[3], line[4:]
		if sep == '+' { // data reply: lines until "."
			var data []string
			for {
				d, err := r.ReadString('\n')
				if err != nil {
					return
				}
				d = strings.TrimRight(d, "\r\n")
				if d == "." {
					break
				}
				data = append(data, strings.TrimPrefix(d, "."))
			}
			text += "\n" + strings.Join(data, "\n")
		}
		cur.Code = code
		cur.Lines = append(cur.Lines, text)
		if sep != ' ' {
			continue
		}
		if code == 650 {
			c.evMu.Lock()
			fs := append([]func(string){}, c.events...)
			c.evMu.Unlock()
			for _, l := range cur.Lines {
				for _, f := range fs {
					f(l)
				}
			}
		} else {
			c.replies <- cur
		}
		cur = Reply{}
	}
}

// Do sends one command and waits for its reply.
func (c *Controller) Do(cmd string) (Reply, error) {
	// One command is one line. A line break inside would be a second command
	// whose reply the next caller reads as its own.
	if strings.ContainsAny(cmd, "\r\n") {
		return Reply{}, errors.New("tor: a control command cannot hold a line break")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, err := c.conn.Write([]byte(cmd + "\r\n")); err != nil {
		return Reply{}, err
	}
	select {
	case r := <-c.replies:
		return r, nil
	case <-c.done:
		return Reply{}, errors.New("tor: control connection closed")
	case <-time.After(60 * time.Second):
		return Reply{}, errors.New("tor: no reply in 60 s")
	}
}

// Closed is closed when the control connection ends (tor exited).
func (c *Controller) Closed() <-chan struct{} { return c.done }

// Close ends the connection.
func (c *Controller) Close() error { return c.conn.Close() }

// AuthenticateCookie authenticates with the cookie file tor wrote.
func (c *Controller) AuthenticateCookie(cookieFile string) error {
	cookie, err := os.ReadFile(cookieFile)
	if err != nil {
		return err
	}
	r, err := c.Do("AUTHENTICATE " + hex.EncodeToString(cookie))
	if err != nil {
		return err
	}
	return r.Err()
}

// GetInfo returns the value of one GETINFO key.
func (c *Controller) GetInfo(key string) (string, error) {
	r, err := c.Do("GETINFO " + key)
	if err != nil {
		return "", err
	}
	if err := r.Err(); err != nil {
		return "", err
	}
	for _, l := range r.Lines {
		if v, ok := strings.CutPrefix(l, key+"="); ok {
			return v, nil
		}
	}
	return "", fmt.Errorf("tor: GETINFO %s: no value", key)
}

// Bootstrap returns tor's bootstrap progress (0-100).
func (c *Controller) Bootstrap() (int, error) {
	v, err := c.GetInfo("status/bootstrap-phase")
	if err != nil {
		return 0, err
	}
	for _, f := range strings.Fields(v) {
		if p, ok := strings.CutPrefix(f, "PROGRESS="); ok {
			return strconv.Atoi(p)
		}
	}
	return 0, fmt.Errorf("tor: no PROGRESS in %q", v)
}

// Onion is an onion service added over the control port.
type Onion struct {
	ServiceID  string // the address without ".onion"
	PrivateKey string // "ED25519-V3:<base64>", set when the key was new
}

// AddOnion adds a v3 onion service mapping virtual port 80 to target
// ("127.0.0.1:port"), readable only by the given client keys (base32 x25519
// public keys; at least one). key is "ED25519-V3:<base64>" to keep an address,
// or "" for a new one.
func (c *Controller) AddOnion(key, target string, clientKeys []string) (Onion, error) {
	if len(clientKeys) == 0 {
		return Onion{}, errors.New("tor: an onion service needs at least one client key")
	}
	if key == "" {
		key = "NEW:ED25519-V3"
	}
	cmd := fmt.Sprintf("ADD_ONION %s Flags=V3Auth Port=80,%s", key, target)
	for _, k := range clientKeys {
		cmd += " ClientAuthV3=" + k
	}
	r, err := c.Do(cmd)
	if err != nil {
		return Onion{}, err
	}
	if err := r.Err(); err != nil {
		return Onion{}, err
	}
	var o Onion
	for _, l := range r.Lines {
		if v, ok := strings.CutPrefix(l, "ServiceID="); ok {
			o.ServiceID = v
		}
		if v, ok := strings.CutPrefix(l, "PrivateKey="); ok {
			o.PrivateKey = v
		}
	}
	if o.ServiceID == "" {
		return Onion{}, errors.New("tor: ADD_ONION gave no ServiceID")
	}
	return o, nil
}

// DelOnion removes an onion service (its circuits close).
func (c *Controller) DelOnion(serviceID string) error {
	r, err := c.Do("DEL_ONION " + serviceID)
	if err != nil {
		return err
	}
	return r.Err()
}

// ClientAuthAdd gives this tor (as a client) the private key for an onion:
// base64 of the 32-byte x25519 private key.
func (c *Controller) ClientAuthAdd(serviceID, privBase64 string) error {
	r, err := c.Do(fmt.Sprintf("ONION_CLIENT_AUTH_ADD %s x25519:%s", serviceID, privBase64))
	if err != nil {
		return err
	}
	return r.Err()
}

// ClientAuthRemove forgets this tor's key for an onion.
func (c *Controller) ClientAuthRemove(serviceID string) error {
	r, err := c.Do("ONION_CLIENT_AUTH_REMOVE " + serviceID)
	if err != nil {
		return err
	}
	return r.Err()
}
