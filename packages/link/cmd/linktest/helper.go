// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"bufio"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"sumo/link/internal/paircode"
	"sumo/link/internal/syncclient"
)

// The "helper" mode: the phone half (sumo-link-phone, built for this machine) against the desktop half
// (sumo-link), both started here in folders under --work with ports of their own, and stopped by their
// own process ids at the end. The phone's tor gets the desktop tor's relay list (a warm start). Every
// check goes through the helper's localhost port, as the Android app and its sync engine use it. Linux
// only (it reads /proc to see the helpers' tor processes).

const testSeed = "abandon ability able about above absent absorb abstract absurd abuse access accident " +
	"account accuse achieve acid acoustic acquire across act action actor actress actual"

func runHelper(args []string) {
	fs := flag.NewFlagSet("helper", flag.ExitOnError)
	linkExe := fs.String("link", "", "sumo-link (the desktop half)")
	phoneExe := fs.String("phone", "", "sumo-link-phone (the phone half)")
	torExe := fs.String("tor", "", "tor")
	work := fs.String("work", "", "an empty or new work folder")
	_ = fs.Parse(args)
	if *linkExe == "" || *phoneExe == "" || *torExe == "" || *work == "" {
		failf("helper: --link, --phone, --tor and --work are required")
		return
	}
	if ents, _ := os.ReadDir(*work); len(ents) > 0 {
		failf("helper: --work %s is not empty", *work)
		return
	}
	deskDir, phoneDir := filepath.Join(*work, "desktop"), filepath.Join(*work, "phone")
	_ = os.MkdirAll(deskDir, 0o700)
	ctx := context.Background()

	// The desktop half; the PC asks the phone to rotate after 1 minute (instead of 30 days).
	t0 := time.Now()
	// An unused pairing (its QR and code) lives 3 minutes instead of 10, for the expired-code check.
	desk := exec.Command(*linkExe, "run", "--data", deskDir, "--tor", *torExe, "--rotate-after", "1m", "--pair-ttl", "3m")
	if err := desk.Start(); err != nil {
		failf("start sumo-link: %v", err)
		return
	}
	deskDone := make(chan struct{})
	go func() { _ = desk.Wait(); close(deskDone) }()
	defer stopDesktop(desk, deskDone)
	if !waitFor(30*time.Second, func() bool {
		b, err := os.ReadFile(filepath.Join(deskDir, "control.json"))
		return err == nil && json.Unmarshal(b, &control) == nil && control.Port != 0
	}) {
		failf("sumo-link wrote no control.json")
		return
	}
	if !waitFor(5*time.Minute, func() bool { _, st := ctl("GET", "/control/status", nil); return st["bootstrap"] == 100.0 }) {
		failf("the desktop's tor did not bootstrap in 5 min")
		return
	}
	pass("desktop: sumo-link (pid %d) and its tor up in %.1f s", desk.Process.Pid, time.Since(t0).Seconds())

	model := httptest.NewServer(http.HandlerFunc(stubModel))
	defer model.Close()
	if code, out := ctl("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"}); code != 200 {
		failf("ai-target: %d %v", code, out)
	}
	code, out := ctl("POST", "/control/pair/start", nil)
	if code != 200 {
		failf("pair/start: %d %v", code, out)
		return
	}
	// The browser adds the sync seed to the QR (sumo-sync.helpers.ts pairingPayload).
	payload := out["payload"].(string) + "&seed=" + strings.ReplaceAll(url.QueryEscape(testSeed), "+", "%20")
	onion := strings.TrimSuffix(mustQuery(payload).Get("onion"), ".onion")

	// The phone half, its tor warmed with the desktop's relay list.
	warmTor(filepath.Join(deskDir, "tor"), filepath.Join(phoneDir, "tor"))
	ph, err := startPhone(*phoneExe, phoneDir, *torExe, filepath.Join(*work, "phone.log"))
	if err != nil {
		failf("start sumo-link-phone: %v", err)
		return
	}
	defer ph.kill()
	secretB, _ := os.ReadFile(filepath.Join(phoneDir, "secret"))
	secret := string(secretB)
	base := fmt.Sprintf("http://127.0.0.1:%d", ph.port)
	api := base + "/link/" + secret
	if code, st := local("GET", api+"/status", "", nil, 5*time.Second); code == 200 && st["paired"] == false &&
		len(children(ph.pid())) == 0 {
		pass("helper: READY %d; not paired, and no tor before the first pair", ph.port)
	} else {
		failf("helper before pairing: %d %v, children %v", code, st, children(ph.pid()))
	}

	// Pairing by a typed code (no camera): the PC shows it for the QR's pairing.
	code, out = ctl("POST", "/control/pair/code", map[string]string{"text": payload})
	typed, _ := out["code"].(string)
	if code != 200 || len(typed) != 14 {
		failf("pair/code: %d %v", code, out)
		return
	}
	t0 = time.Now()
	code, res := local("POST", api+"/code", "", map[string]string{"code": strings.ToLower(strings.ReplaceAll(typed, "-", ""))},
		5*time.Minute)
	if code != 200 || res["payload"] != payload {
		failf("the code's text: %d %v", code, res)
		return
	}
	pass("a typed code (lower case, no dashes) gave the QR's whole text over its own onion in %.1f s", time.Since(t0).Seconds())

	// Pairing with the text the code gave (the QR's payload).
	t0 = time.Now()
	code, res = local("POST", api+"/pair", "", map[string]string{"payload": res["payload"].(string), "name": "linktest helper"}, 5*time.Minute)
	if id, _ := res["device_id"].(string); code != 200 || res["seed"] != testSeed || res["onion"] != onion+".onion" || id == "" {
		failf("pair through the helper: %d %v", code, res)
		return
	}
	pass("pair through the helper in %.1f s (device %s); the reply gives the seed", time.Since(t0).Seconds(), res["device_id"])
	checkFiles(phoneDir)
	if _, st := ctl("GET", "/control/status", nil); st["devices"] != 1.0 {
		failf("the PC lists %v devices, want 1", st["devices"])
	}
	code, st := local("GET", api+"/status", "", nil, 5*time.Second)
	if code == 200 && st["paired"] == true && st["onion"] == onion+".onion" && st["device_id"] == res["device_id"] &&
		st["tor_progress"] == 100.0 {
		pass("status: paired, tor 100%%, reachable %v", st["reachable"])
	} else {
		failf("status after pairing: %d %v", code, st)
	}
	if code, _ := local("POST", api+"/pair", "", map[string]string{"payload": payload, "name": "again"}, 10*time.Second); code == 409 {
		pass("a second pair while paired is refused (409)")
	} else {
		failf("a second pair answered %d", code)
	}

	// A wrong code, a used one, then an expired one: refused, and the phone's pairing stays as it was.
	t0 = time.Now()
	if code, out := local("POST", api+"/code", "", map[string]string{"code": paircode.New()}, 3*time.Minute); code == 404 {
		pass("a wrong code is refused (404, %.1f s)", time.Since(t0).Seconds())
	} else {
		failf("a wrong code: %d %v", code, out)
	}
	t0 = time.Now()
	if code, out := local("POST", api+"/code", "", map[string]string{"code": typed}, 3*time.Minute); code == 404 {
		pass("a used code is refused (404, %.1f s)", time.Since(t0).Seconds())
	} else {
		failf("a used code: %d %v", code, out)
	}
	_, out = ctl("POST", "/control/pair/start", nil)
	code, out = ctl("POST", "/control/pair/code", map[string]string{"text": out["payload"].(string)})
	expires, _ := time.Parse(time.RFC3339, fmt.Sprint(out["expires"]))
	expired, _ := out["code"].(string)
	if code != 200 || expired == "" || expires.IsZero() {
		failf("second pair/code: %d %v", code, out)
	} else {
		time.Sleep(time.Until(expires) + 70*time.Second) // past its end, and the PC's sweep (every minute) ran
		t0 = time.Now()
		if code, out := local("POST", api+"/code", "", map[string]string{"code": expired}, 3*time.Minute); code == 404 {
			pass("an expired code is refused (404, %.1f s)", time.Since(t0).Seconds())
		} else {
			failf("an expired code: %d %v", code, out)
		}
	}
	if code, st := local("GET", api+"/status", "", nil, 5*time.Second); code == 200 && st["paired"] == true &&
		st["device_id"] == res["device_id"] {
		pass("after the refused codes the phone is paired as before (device %s)", st["device_id"])
	} else {
		failf("status after the refused codes: %d %v", code, st)
	}

	// Check: /link/info with the phone's own key (the PC dropped the QR's).
	t0 = time.Now()
	code, st = local("POST", api+"/check", "", nil, 9*time.Minute)
	checked := time.Now()
	if code == 200 && st["reachable"] == true && st["error"] == "" && time.Now().Unix()-int64(st["last_ok"].(float64)) < 30 {
		pass("check: /link/info over the onion with the phone's own key (%.1f s)", time.Since(t0).Seconds())
	} else {
		failf("check: %d %v", code, st)
	}

	// A chat through the helper's AI route.
	t1 := time.Now()
	first, total, err := streamFrom(ctx, &http.Client{Timeout: 3 * time.Minute}, api+"/ai/v1/chat/completions", "")
	if err == nil && total >= 4 {
		pass("a chat streams through the helper: %d events, first after %.1f s, last after %.1f s",
			total, first.Seconds(), time.Since(t1).Seconds())
	} else {
		failf("chat through the helper: events %d, err %v", total, err)
	}

	// Sync through http://127.0.0.1:<port>/v2, as the browser's sync engine calls it.
	syncChecks(ctx, &syncclient.Client{HTTP: &http.Client{Timeout: 90 * time.Second}, Base: base + "/v2", GUID: "linktest-phone"})

	// Refused: a wrong secret, a wrong Host (DNS rebinding), sync too.
	hostile := fmt.Sprintf("evil.example:%d", ph.port)
	c1, _ := local("GET", base+"/link/"+strings.Repeat("0", 64)+"/status", "", nil, 5*time.Second)
	c2, _ := local("GET", base+"/link/"+secret[:63]+"/status", "", nil, 5*time.Second)
	c3, _ := local("GET", api+"/status", hostile, nil, 5*time.Second)
	c4, _ := local("GET", base+"/v2/notify", hostile, nil, 5*time.Second)
	c5, _ := local("GET", api+"/status", fmt.Sprintf("localhost:%d", ph.port), nil, 5*time.Second)
	if c1 == 404 && c2 == 404 && c3 == 403 && c4 == 403 && c5 == 200 {
		pass("a wrong secret is refused (404); a wrong Host is refused (403), on /v2 too; localhost:%d is served", ph.port)
	} else {
		failf("refusals: wrong secret %d, short secret %d, wrong Host %d, sync wrong Host %d, localhost %d", c1, c2, c3, c4, c5)
	}

	// Rotation: a check after the PC's 1 minute rotates the key and token; sync's local URL stays.
	if wait := 65*time.Second - time.Since(checked); wait > 0 {
		time.Sleep(wait)
	}
	before := readPhone(phoneDir)
	t0 = time.Now()
	code, st = local("POST", api+"/check", "", nil, 9*time.Minute)
	after := readPhone(phoneDir)
	if code == 200 && st["reachable"] == true && st["error"] == "" && after.Token != before.Token &&
		after.Private != before.Private && after.Token != "" {
		pass("check rotated the phone's key and token (the PC asked) and reached the PC with the new ones (%.1f s)",
			time.Since(t0).Seconds())
	} else {
		failf("rotation: %d %v, token changed %v", code, st, after.Token != before.Token)
	}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	chain := hex.EncodeToString(key.Public().(ed25519.PublicKey))
	if code, out := ctl("POST", "/control/reset-encryption", map[string]string{"chain_id": chain}); code != 200 {
		failf("set a chain: %d %v", code, out)
	}
	syncAfter := &syncclient.Client{HTTP: &http.Client{Timeout: 90 * time.Second}, Base: base + "/v2", Key: key, GUID: "linktest-phone"}
	if waitFor(3*time.Minute, func() bool { _, code, err := syncAfter.Notify(ctx, -1, 0); return err == nil && code == 200 }) {
		pass("sync through the same local URL after the rotation (the helper sends the new token)")
	} else {
		_, code, err := syncAfter.Notify(ctx, -1, 0)
		failf("sync after the rotation: %d %v", code, err)
	}

	// Reset link address: the next check follows the PC to the new address.
	code, out = ctl("POST", "/control/reset-address", nil)
	if code != 200 {
		failf("reset-address: %d %v", code, out)
	} else {
		newOnion := strings.TrimSuffix(out["onion"].(string), ".onion")
		t0 = time.Now()
		code, st = local("POST", api+"/check", "", nil, 12*time.Minute)
		if code == 200 && newOnion != onion && st["onion"] == newOnion+".onion" && st["reachable"] == true &&
			readPhone(phoneDir).Onion == newOnion {
			pass("check followed the PC to its new address and reached it there (%.1f s)", time.Since(t0).Seconds())
		} else {
			failf("after reset-address: %d %v, want %s", code, st, newOnion)
		}
	}

	// stdin EOF (the app died): the helper and its tor stop. Started again, it reconnects from state.bin.
	tors := children(ph.pid())
	_ = ph.stdin.Close()
	if ph.waitExit(20*time.Second) && waitFor(15*time.Second, func() bool { return !anyAlive(tors) }) && len(tors) == 1 {
		pass("stdin EOF: the helper quit and stopped its tor (pid %d)", tors[0])
	} else {
		failf("stdin EOF: helper exited %v, tor %v alive %v", ph.exitedNow(), tors, anyAlive(tors))
	}
	ph, err = startPhone(*phoneExe, phoneDir, *torExe, filepath.Join(*work, "phone.log"))
	if err != nil {
		failf("restart sumo-link-phone: %v", err)
		return
	}
	defer ph.kill()
	secretB, _ = os.ReadFile(filepath.Join(phoneDir, "secret"))
	base = fmt.Sprintf("http://127.0.0.1:%d", ph.port)
	api = base + "/link/" + secret
	t0 = time.Now()
	ok := waitFor(3*time.Minute, func() bool {
		_, st := local("GET", api+"/status", "", nil, 5*time.Second)
		return st["paired"] == true && st["tor_progress"] == 100.0
	})
	code, st = local("POST", api+"/check", "", nil, 9*time.Minute)
	if string(secretB) == secret && ok && code == 200 && st["reachable"] == true && len(children(ph.pid())) == 1 {
		pass("restarted: same secret, tor at launch with the saved key, the PC reached again (%.1f s)", time.Since(t0).Seconds())
	} else {
		failf("after a restart: secret kept %v, tor ready %v, check %d %v", string(secretB) == secret, ok, code, st)
	}

	// Unpair, then quit.
	code, _ = local("POST", api+"/unpair", "", nil, 30*time.Second)
	_, st = local("GET", api+"/status", "", nil, 5*time.Second)
	c6, _ := local("GET", base+"/v2/notify", "", nil, 5*time.Second)
	_, statErr := os.Stat(filepath.Join(phoneDir, "state.bin"))
	if code == 200 && st["paired"] == false && c6 == 503 && errors.Is(statErr, os.ErrNotExist) {
		pass("unpair: state.bin gone, status unpaired, sync answers 503")
	} else {
		failf("unpair: %d %v, sync %d, state.bin %v", code, st, c6, statErr)
	}
	tors = children(ph.pid())
	code, _ = local("POST", api+"/quit", "", nil, 5*time.Second)
	if code == 200 && ph.waitExit(20*time.Second) && waitFor(15*time.Second, func() bool { return !anyAlive(tors) }) {
		pass("quit: the helper and its tor stopped")
	} else {
		failf("quit: %d, helper exited %v, tor %v alive %v", code, ph.exitedNow(), tors, anyAlive(tors))
	}

	deskTors := children(desk.Process.Pid)
	stopDesktop(desk, deskDone)
	if waitFor(15*time.Second, func() bool { return !anyAlive(deskTors) }) {
		pass("desktop stopped with its tor: no process of this test is left")
	} else {
		failf("the desktop's tor %v is still running", deskTors)
	}
}

// --- the processes ----------------------------------------------------------

type phoneProc struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	port   int
	exited chan struct{}
}

// startPhone runs sumo-link-phone as the app does (stdin held open) and reads its READY line.
func startPhone(exe, dir, torExe, logPath string) (*phoneProc, error) {
	cmd := exec.Command(exe, "--dir", dir, "--tor", torExe, "--port", "0")
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	logf, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return nil, err
	}
	r, w, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	cmd.Stdout, cmd.Stderr = w, logf
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	w.Close()
	_, _ = io.WriteString(stdin, hex.EncodeToString(stateKey)+"\n")
	p := &phoneProc{cmd: cmd, stdin: stdin, exited: make(chan struct{})}
	go func() { _ = cmd.Wait(); logf.Close(); close(p.exited) }()
	line := make(chan string, 1)
	go func() {
		sc := bufio.NewScanner(r)
		for sc.Scan() {
			select {
			case line <- sc.Text():
			default:
			}
		}
		r.Close()
	}()
	select {
	case l := <-line:
		port, err := strconv.Atoi(strings.TrimPrefix(l, "READY "))
		if !strings.HasPrefix(l, "READY ") || err != nil {
			p.kill()
			return nil, fmt.Errorf("first line %q", l)
		}
		p.port = port
		return p, nil
	case <-p.exited:
		return nil, errors.New("exited before READY (see phone.log)")
	case <-time.After(15 * time.Second):
		p.kill()
		return nil, errors.New("no READY line in 15 s")
	}
}

func (p *phoneProc) pid() int { return p.cmd.Process.Pid }

func (p *phoneProc) waitExit(limit time.Duration) bool {
	select {
	case <-p.exited:
		return true
	case <-time.After(limit):
		return false
	}
}

func (p *phoneProc) exitedNow() bool { return p.waitExit(0) }

// kill ends the helper if it still runs (only this test's own process).
func (p *phoneProc) kill() {
	if !p.exitedNow() {
		_ = p.cmd.Process.Kill()
		<-p.exited
	}
}

// stopDesktop asks the test's sumo-link to stop, then kills it (its own pid) if it lingers.
func stopDesktop(desk *exec.Cmd, done chan struct{}) {
	select {
	case <-done:
		return
	default:
	}
	_, _ = ctl("POST", "/control/shutdown", nil)
	select {
	case <-done:
	case <-time.After(15 * time.Second):
		_ = desk.Process.Kill()
		<-done
	}
}

// children lists the running processes whose parent is pid (from /proc).
func children(pid int) []int {
	var out []int
	ents, _ := os.ReadDir("/proc")
	for _, e := range ents {
		n, err := strconv.Atoi(e.Name())
		if err != nil {
			continue
		}
		if state, ppid := procStat(n); ppid == pid && state != "Z" {
			out = append(out, n)
		}
	}
	return out
}

func anyAlive(pids []int) bool {
	for _, p := range pids {
		if state, _ := procStat(p); state != "" && state != "Z" {
			return true
		}
	}
	return false
}

// procStat reads a process's state and parent from /proc/<pid>/stat ("" when it is gone).
func procStat(pid int) (string, int) {
	b, err := os.ReadFile(fmt.Sprintf("/proc/%d/stat", pid))
	if err != nil {
		return "", 0
	}
	s := string(b)
	i := strings.LastIndexByte(s, ')')
	if i < 0 || i+2 > len(s) {
		return "", 0
	}
	f := strings.Fields(s[i+2:])
	if len(f) < 2 {
		return "", 0
	}
	ppid, _ := strconv.Atoi(f[1])
	return f[0], ppid
}

// --- helpers -------------------------------------------------------------------

// warmTor copies a bootstrapped tor's relay list into a new tor's folder (as startStranger does).
func warmTor(from, to string) {
	_ = os.MkdirAll(to, 0o700)
	for _, f := range []string{"cached-certs", "cached-microdesc-consensus", "cached-microdescs", "cached-microdescs.new"} {
		if b, err := os.ReadFile(filepath.Join(from, f)); err == nil {
			_ = os.WriteFile(filepath.Join(to, f), b, 0o600)
		}
	}
}

// local calls the helper on 127.0.0.1 (host: a Host header to send instead).
func local(method, u, host string, body any, limit time.Duration) (int, map[string]any) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = strings.NewReader(string(b))
	}
	req, _ := http.NewRequest(method, u, rd)
	if host != "" {
		req.Host = host
	}
	resp, err := (&http.Client{Timeout: limit}).Do(req)
	if err != nil {
		return 0, map[string]any{"error": err.Error()}
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func waitFor(limit time.Duration, ok func() bool) bool {
	deadline := time.Now().Add(limit)
	for {
		if ok() {
			return true
		}
		if time.Now().After(deadline) {
			return false
		}
		time.Sleep(time.Second)
	}
}

// stateKey is the key the app would keep: the phone half encrypts its saved pairing with it.
var stateKey = []byte("linktest's key, not a real one!!")

func readPhone(dir string) phone {
	var p phone
	block, _ := aes.NewCipher(stateKey)
	seal, _ := cipher.NewGCM(block)
	b, _ := os.ReadFile(filepath.Join(dir, "state.bin"))
	if len(b) > seal.NonceSize() {
		b, _ = seal.Open(nil, b[:seal.NonceSize()], b[seal.NonceSize():], nil)
	}
	_ = json.Unmarshal(b, &p)
	return p
}

// checkFiles: the folder 0700, secret and state.bin 0600, and state.bin encrypted.
func checkFiles(dir string) {
	bad := []string{}
	for p, want := range map[string]os.FileMode{dir: 0o700, filepath.Join(dir, "secret"): 0o600,
		filepath.Join(dir, "state.bin"): 0o600} {
		if fi, err := os.Stat(p); err != nil || fi.Mode().Perm() != want {
			bad = append(bad, filepath.Base(p))
		}
	}
	b, _ := os.ReadFile(filepath.Join(dir, "state.bin"))
	if p := readPhone(dir); p.Token == "" || strings.Contains(string(b), p.Token) || strings.Contains(string(b), "onion") {
		bad = append(bad, "state.bin not encrypted")
	}
	if len(bad) == 0 {
		pass("state: folder 0700, secret and state.bin 0600, the pairing encrypted")
	} else {
		failf("state files: %v", bad)
	}
}
