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

	"sumo/link/internal/keys"
	"sumo/link/internal/link"
	"sumo/link/internal/paircode"
	"sumo/link/internal/syncclient"
)

// The "pcs" mode: two desktop helpers on this machine, each with its own folder and tor. Computer B links
// to computer A with A's code, then uses A's assistant through its own local port and gets nothing else of A;
// asks for sync, gets it once A approves, loses it when A turns it off; serves no device of its own while
// linked, and unlinks.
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

	// A: a sync chain, as its browser sets it. No model is ticked for SumoLink: nobody is told to.
	_, chainKey, _ := ed25519.GenerateKey(rand.Reader)
	onA := &syncclient.Client{HTTP: &http.Client{Timeout: 70 * time.Second},
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", a.ci.SyncPort), Key: chainKey, GUID: "linktest-a"}
	if code, out := a.ctl("POST", "/control/sync-chain", map[string]string{"chain_id": onA.ChainID(), "seed": testSeed},
		10*time.Second); code != 200 {
		failf("A sync-chain: %d %v", code, out)
		return
	}
	_, ownKey, _ := ed25519.GenerateKey(rand.Reader)
	onB := &syncclient.Client{HTTP: &http.Client{Timeout: 90 * time.Second}, UserAgent: computerUA,
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", b.ci.SyncPort), Key: ownKey, GUID: "linktest-b"}
	if code, out := b.ctl("POST", "/control/sync-chain", map[string]string{"chain_id": onB.ChainID(), "seed": testSeed},
		10*time.Second); code != 200 {
		failf("B sync-chain: %d %v", code, out)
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

	// A's code links B. The text carries the seed, as an older Sumo on A would put it there: B must not use it.
	_, out = a.ctl("POST", "/control/pair/start", map[string]string{"kind": "computer"}, 60*time.Second)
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
	if len(devs) == 1 && devs[0]["name"] == host && devs[0]["kind"] == "computer" && devs[0]["sync"] == nil {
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

	// A's assistant through B's own local port, with nothing ticked on A.
	_, lv := b.ctl("GET", "/control/linked", nil, 10*time.Second)
	aiURL, _ := lv["ai_url"].(string)
	config := func() string {
		_, m := local("GET", aiURL+"/config", "", nil, 90*time.Second)
		state, _ := m["state"].(string)
		return state
	}
	if waitFor(3*time.Minute, func() bool { return config() == "closed" }) {
		pass("B is told that Sumo is closed on A")
	} else {
		failf("B with no assistant on A: %q", config())
	}
	stopAgent, err := a.startAgent()
	if err != nil {
		failf("A's agent server: %v", err)
		return
	}
	defer stopAgent()
	if !waitFor(time.Minute, func() bool { return config() == "ready" }) {
		failf("B does not see A's assistant once it runs: %q", config())
	} else if first, n, err := streamFrom(ctx, &http.Client{Timeout: 2 * time.Minute}, aiURL+"/language-model", ""); err != nil || n < 4 {
		failf("a request to A's assistant through B: %d events, %v", n, err)
	} else {
		pass("B's assistant runs on A's: found by itself, an answer streams (%d events, first after %.1f s)", n, first.Seconds())
	}
	if c, _ := local("GET", aiURL+"/config", "evil.example:80", nil, 10*time.Second); c == 403 {
		pass("B's local port refuses another Host (403)")
	} else {
		failf("B's local port with a wrong Host: %d", c)
	}

	// Sync: B's own until both sides agree.
	viaB := &syncclient.Client{HTTP: &http.Client{Timeout: 90 * time.Second}, UserAgent: computerUA,
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", b.ci.SyncPort), Key: chainKey, GUID: "linktest-b"}
	handoff := func() map[string]any {
		_, h := b.ctl("GET", "/control/sync-handoff", nil, 10*time.Second)
		return h
	}
	nothing := func(when string) {
		_, c, _ := viaB.CommitBookmark(ctx, "linktest-refused", []byte("Yi0w"))
		items, _, _, _ := onA.Bookmarks(ctx, 0)
		if handoff()["chain_id"] == onB.ChainID() && c == 403 && len(items) == 0 {
			pass("%s: B keeps its own sync, and nothing of it reaches A", when)
		} else {
			failf("%s: B's handoff %v, a commit with A's key %d, %d items on A", when, handoff()["chain_id"], c, len(items))
		}
	}
	nothing("linked")
	b.ctl("POST", "/control/linked/sync", map[string]bool{"want": true}, 10*time.Second)
	device := func() map[string]any {
		if _, d := a.ctlList("/control/devices"); len(d) == 1 {
			return d[0]
		}
		return nil
	}
	if !waitFor(3*time.Minute, func() bool { return device()["sync"] == "asked" }) {
		failf("A never heard B ask for sync: %v", device())
		return
	}
	nothing("asked, not approved")
	id, _ := device()["id"].(string)
	t0 = time.Now()
	if code, out := a.ctl("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": true}, 10*time.Second); code != 200 {
		failf("A approves: %d %v", code, out)
	}
	if waitFor(3*time.Minute, func() bool { return handoff()["chain_id"] == onA.ChainID() }) && handoff()["seed"] == testSeed {
		pass("approved: B's sync handoff is A's chain and seed after %.1f s", time.Since(t0).Seconds())
	} else {
		failf("approved, but B's handoff is %v", handoff()["chain_id"])
	}
	if r, c, err := viaB.CommitBookmark(ctx, "linktest-b-bookmark", []byte("Yi0x")); err != nil || c != 200 || r == nil {
		failf("commit through B: %d %v", c, err)
	} else if items, _, c, err := onA.Bookmarks(ctx, 0); err != nil || c != 200 || len(items) != 1 ||
		items[0].GetOriginatorClientItemId() != "linktest-b-bookmark" {
		failf("A did not get B's bookmark: %d %v (%d items)", c, err, len(items))
	} else {
		pass("sync: a bookmark committed through B's local port is on A's chain")
	}
	a.ctl("POST", "/control/devices/"+id+"/sync", map[string]bool{"approved": false}, 10*time.Second)
	_, c, _ := viaB.CommitBookmark(ctx, "linktest-after", []byte("Yi0y"))
	left := waitFor(3*time.Minute, func() bool { return handoff()["leave"] == onA.ChainID() })
	items, _, _, _ := onA.Bookmarks(ctx, 0)
	if c == 403 && left && handoff()["chain_id"] == onB.ChainID() && len(items) == 1 {
		pass("turned off on A: B is refused, goes back to its own sync, and A keeps everything")
	} else {
		failf("turned off on A: a commit %d, B's handoff %v, %d items on A", c, handoff(), len(items))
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

// computerUA is how a computer's sync requests name it.
const computerUA = "Chrome LINUX 160.0.0.0 (linktest)"

// startAgent gives p an agent server, as its Sumo does: it proves itself with the link's key and answers as an
// assistant whose model is set up.
func (p *pc) startAgent() (stop func(), err error) {
	launchKey, key := keys.Token(32), ""
	mux := http.NewServeMux()
	srv := httptest.NewServer(mux)
	port := srv.URL[strings.LastIndex(srv.URL, ":")+1:]
	mux.HandleFunc("GET /sumo-link/prove", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"proof": link.AgentProof(key, r.URL.Query().Get("nonce"), port)})
	})
	mux.HandleFunc("GET /sumo-link/config", func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]string{"state": "ready"})
	})
	mux.HandleFunc("POST /sumo-link/language-model", stubModel)
	code, out := p.ctl("POST", "/control/agent-target", map[string]string{"url": srv.URL, "key": launchKey}, 10*time.Second)
	key, _ = out["agent_key"].(string)
	if code != 200 || key == "" {
		srv.Close()
		return nil, fmt.Errorf("agent-target: %d %v", code, out)
	}
	return srv.Close, nil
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
