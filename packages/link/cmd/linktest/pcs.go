// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"sumo/link/internal/link"
	"sumo/link/internal/paircode"
	"sumo/link/internal/syncclient"
)

// The "pcs" mode: two desktop helpers on this machine, each with its own folder and tor. Computer B links
// to computer A with A's code, then uses A's model and A's sync through its own local port, serves no
// device of its own while linked, and unlinks.
//
//	linktest pcs --link sumo-link --tor tor --work NEW_DIR   (Linux)

type pc struct {
	name string
	cmd  *exec.Cmd
	done chan struct{}
	ci   link.ControlInfo
}

func startPC(exe, torExe, dir, name string) (*pc, error) {
	_ = os.MkdirAll(dir, 0o700)
	p := &pc{name: name, done: make(chan struct{})}
	p.cmd = exec.Command(exe, "run", "--data", dir, "--tor", torExe)
	if err := p.cmd.Start(); err != nil {
		return nil, err
	}
	go func() { _ = p.cmd.Wait(); close(p.done) }()
	if !waitFor(30*time.Second, func() bool {
		b, err := os.ReadFile(filepath.Join(dir, "control.json"))
		return err == nil && json.Unmarshal(b, &p.ci) == nil && p.ci.Port != 0
	}) {
		p.stop()
		return nil, fmt.Errorf("%s wrote no control.json", name)
	}
	return p, nil
}

func (p *pc) ctl(method, path string, body any, limit time.Duration) (int, map[string]any) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", p.ci.Port, path), rd)
	req.Header.Set("Authorization", "Bearer "+p.ci.Token)
	resp, err := (&http.Client{Timeout: limit}).Do(req)
	if err != nil {
		return 0, map[string]any{"error": err.Error()}
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func (p *pc) stop() {
	select {
	case <-p.done:
		return
	default:
	}
	_, _ = p.ctl("POST", "/control/shutdown", nil, 10*time.Second)
	select {
	case <-p.done:
	case <-time.After(15 * time.Second):
		_ = p.cmd.Process.Kill()
		<-p.done
	}
}

func runPCs(args []string) {
	fs := flag.NewFlagSet("pcs", flag.ExitOnError)
	linkExe := fs.String("link", "", "sumo-link (the desktop helper)")
	torExe := fs.String("tor", "", "tor")
	work := fs.String("work", "", "an empty or new work folder")
	_ = fs.Parse(args)
	if *linkExe == "" || *torExe == "" || *work == "" {
		failf("pcs: --link, --tor and --work are required")
		return
	}
	if ents, _ := os.ReadDir(*work); len(ents) > 0 {
		failf("pcs: --work %s is not empty", *work)
		return
	}
	ctx := context.Background()
	t0 := time.Now()
	a, err := startPC(*linkExe, *torExe, filepath.Join(*work, "a"), "A")
	if err != nil {
		failf("start A: %v", err)
		return
	}
	defer a.stop()
	b, err := startPC(*linkExe, *torExe, filepath.Join(*work, "b"), "B")
	if err != nil {
		failf("start B: %v", err)
		return
	}
	defer b.stop()
	for _, p := range []*pc{a, b} {
		if !waitFor(5*time.Minute, func() bool {
			_, st := p.ctl("GET", "/control/status", nil, 10*time.Second)
			return st["bootstrap"] == 100.0
		}) {
			failf("%s's tor did not bootstrap in 5 min", p.name)
			return
		}
	}
	pass("two computers: A and B, each its own helper and tor, up in %.1f s", time.Since(t0).Seconds())

	// A: a model and a sync chain, as its browser sets them.
	model := httptest.NewServer(http.HandlerFunc(stubModel))
	defer model.Close()
	if code, out := a.ctl("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"}, 10*time.Second); code != 200 {
		failf("A ai-target: %d %v", code, out)
	}
	_, chainKey, _ := ed25519.GenerateKey(rand.Reader)
	onA := &syncclient.Client{HTTP: &http.Client{Timeout: 70 * time.Second},
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", a.ci.SyncPort), Key: chainKey, GUID: "linktest-a"}
	if code, out := a.ctl("POST", "/control/sync-chain", map[string]string{"chain_id": onA.ChainID(), "seed": testSeed},
		10*time.Second); code != 200 {
		failf("A sync-chain: %d %v", code, out)
		return
	}
	// B: one pairing of its own before it links (its onion is up).
	if code, _ := b.ctl("POST", "/control/pair/start", nil, 60*time.Second); code != 200 {
		failf("B pair/start before linking: %d", code)
	}

	// A wrong code: refused, B stays as it was.
	t0 = time.Now()
	code, out := b.ctl("POST", "/control/linked", map[string]string{"code": paircode.New()}, 6*time.Minute)
	_, st := b.ctl("GET", "/control/status", nil, 10*time.Second)
	if code == 404 && st["linked"] == false {
		pass("B: a wrong code is refused (404, %.1f s) and B is not linked", time.Since(t0).Seconds())
	} else {
		failf("B wrong code: %d %v, linked %v", code, out, st["linked"])
	}

	// A's code links B.
	_, out = a.ctl("POST", "/control/pair/start", nil, 60*time.Second)
	text := out["payload"].(string) + "&seed=" + strings.ReplaceAll(url.QueryEscape(testSeed), "+", "%20")
	code, out = a.ctl("POST", "/control/pair/code", map[string]string{"text": text}, 60*time.Second)
	typed, _ := out["code"].(string)
	if code != 200 || typed == "" {
		failf("A pair/code: %d %v", code, out)
		return
	}
	t0 = time.Now()
	code, out = b.ctl("POST", "/control/linked", map[string]string{"code": typed}, 8*time.Minute)
	if code != 200 || out["linked"] != true {
		failf("B links with A's code: %d %v", code, out)
		return
	}
	_, devs := a.ctlList("/control/devices")
	host, _ := os.Hostname()
	if len(devs) == 1 && devs[0]["name"] == host {
		pass("B linked with A's code in %.1f s; A lists it as %q", time.Since(t0).Seconds(), host)
	} else {
		failf("A's devices after B linked: %v", devs)
	}

	// While linked, B pairs no device and its onion is down.
	code1, _ := b.ctl("POST", "/control/pair/start", nil, 30*time.Second)
	code2, _ := b.ctl("POST", "/control/pair/code", map[string]string{"text": "sumo-link://pair?v=1"}, 30*time.Second)
	_, st = b.ctl("GET", "/control/status", nil, 10*time.Second)
	if code1 == 409 && code2 == 409 && st["linked"] == true && st["reachable"] == false {
		pass("linked B pairs no device (409, 409); its own onion is down")
	} else {
		failf("linked B: pair/start %d, pair/code %d, status %v", code1, code2, st)
	}

	// A's model through B's own local port.
	_, lv := b.ctl("GET", "/control/linked", nil, 10*time.Second)
	aiURL, _ := lv["ai_url"].(string)
	var models map[string]any
	if !waitFor(3*time.Minute, func() bool {
		c, m := local("GET", aiURL+"/models", "", nil, 90*time.Second)
		models = m
		return c == 200
	}) || !strings.Contains(fmt.Sprint(models), "stub") {
		failf("A's model through B (%v): %v", lv["sync"], models)
	} else if first, n, err := streamFrom(ctx, &http.Client{Timeout: 2 * time.Minute}, aiURL+"/chat/completions", ""); err != nil || n < 4 {
		failf("a chat with A's model through B: %d events, %v", n, err)
	} else {
		pass("B's assistant reaches A's model at its local port: models listed, a chat streams (%d events, first after %.1f s)",
			n, first.Seconds())
	}
	if c, _ := local("GET", aiURL+"/models", "evil.example:80", nil, 10*time.Second); c == 403 {
		pass("B's local port refuses another Host (403)")
	} else {
		failf("B's local port with a wrong Host: %d", c)
	}

	// Sync: B hands over A's chain and seed (its browser then moves to it), and B's sync port reaches A's chain.
	var hand map[string]any
	if waitFor(3*time.Minute, func() bool {
		_, hand = b.ctl("GET", "/control/sync-handoff", nil, 10*time.Second)
		return hand["chain_id"] == onA.ChainID()
	}) && hand["seed"] == testSeed {
		pass("B's sync handoff is A's chain and seed")
	} else {
		failf("B's handoff: %v", hand)
	}
	viaB := &syncclient.Client{HTTP: &http.Client{Timeout: 90 * time.Second},
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", b.ci.SyncPort), Key: chainKey, GUID: "linktest-b"}
	if r, c, err := viaB.CommitBookmark(ctx, "linktest-b-bookmark", []byte("Yi0x")); err != nil || c != 200 || r == nil {
		failf("commit through B: %d %v", c, err)
	} else if items, _, c, err := onA.Bookmarks(ctx, 0); err != nil || c != 200 || len(items) != 1 ||
		items[0].GetOriginatorClientItemId() != "linktest-b-bookmark" {
		failf("A did not get B's bookmark: %d %v (%d items)", c, err, len(items))
	} else {
		pass("sync: a bookmark committed through B's local port is on A's chain")
	}

	// Unlink: B serves its own devices again; the used code is refused.
	code, _ = b.ctl("DELETE", "/control/linked", nil, 60*time.Second)
	_, st = b.ctl("GET", "/control/status", nil, 10*time.Second)
	code1, _ = b.ctl("POST", "/control/pair/start", nil, 60*time.Second)
	if code == 200 && st["linked"] == false && code1 == 200 {
		pass("unlink: B is not linked and pairs its own devices again")
	} else {
		failf("unlink: %d, status %v, pair/start %d", code, st, code1)
	}
	t0 = time.Now()
	if code, out := b.ctl("POST", "/control/linked", map[string]string{"code": typed}, 6*time.Minute); code == 404 {
		pass("B: the used code is refused (404, %.1f s)", time.Since(t0).Seconds())
	} else {
		failf("B used code: %d %v", code, out)
	}
	b.stop()
	a.stop()
	pass("both computers stopped")
}

func (p *pc) ctlList(path string) (int, []map[string]any) {
	req, _ := http.NewRequest("GET", fmt.Sprintf("http://127.0.0.1:%d%s", p.ci.Port, path), nil)
	req.Header.Set("Authorization", "Bearer "+p.ci.Token)
	resp, err := (&http.Client{Timeout: 10 * time.Second}).Do(req)
	if err != nil {
		return 0, nil
	}
	defer resp.Body.Close()
	var out []map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}
