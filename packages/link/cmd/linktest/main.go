// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// linktest stands in for a phone: it runs its own tor as a client and checks a
// running sumo-link over the real onion: pairing and the tunnel, and sync
// between the desktop on localhost and the phone.
//
//	linktest all    --control <Sumo Link>\control.json --tor tor.exe --work DIR
//	linktest phone  --control <Sumo Link>\control.json --tor tor.exe --work DIR
//	linktest helper --link sumo-link --phone sumo-link-phone --tor tor --work NEW_DIR   (Linux)
//	linktest pcs    --link sumo-link --tor tor --work NEW_DIR   (Linux: two computers, one linked to the other)
//
// "all" pairs a phone and runs every check, then keeps the phone's keys in
// DIR\phone.json; "phone" connects again with them (after sumo-link restarts).
// "helper" starts both halves itself (helper.go): the phone half is the real
// sumo-link-phone, checked through its localhost port.
// Prints PASS/FAIL lines; exit 1 on any FAIL. Uses no GPU: the model is a stub.
package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"sumo/link/internal/keys"
	"sumo/link/internal/link"
	"sumo/link/internal/syncclient"
	"sumo/link/internal/tor"
)

var (
	failed  bool
	control link.ControlInfo
)

func pass(f string, a ...any) { fmt.Printf("PASS "+f+"\n", a...) }
func failf(f string, a ...any) {
	failed = true
	fmt.Printf("FAIL "+f+"\n", a...)
}

type phone struct {
	Onion    string `json:"onion"`
	Private  string `json:"private"`
	Public   string `json:"public"`
	Token    string `json:"token"`
	DeviceID string `json:"device_id"`
}

func main() {
	if len(os.Args) < 2 {
		fmt.Fprintln(os.Stderr, "usage: linktest all|phone --control FILE --tor TOR --work DIR | helper --link L --phone P --tor TOR --work DIR | pcs --link L --tor TOR --work DIR")
		os.Exit(2)
	}
	mode := os.Args[1]
	if mode == "helper" || mode == "pcs" {
		if mode == "helper" {
			runHelper(os.Args[2:])
		} else {
			runPCs(os.Args[2:])
		}
		if failed {
			os.Exit(1)
		}
		return
	}
	fs := flag.NewFlagSet(mode, flag.ExitOnError)
	ctlFile := fs.String("control", "", "sumo-link's control.json")
	torExe := fs.String("tor", "", "tor.exe")
	work := fs.String("work", "", "work folder")
	_ = fs.Parse(os.Args[2:])
	b, err := os.ReadFile(*ctlFile)
	if err != nil || json.Unmarshal(b, &control) != nil {
		fmt.Printf("FAIL control.json: %v\n", err)
		os.Exit(1)
	}
	ctx := context.Background()
	start := time.Now()
	client, err := tor.Start(ctx, tor.Options{Exe: *torExe, DataDir: filepath.Join(*work, "tor"),
		Extra: []string{"SocksPort auto"}})
	if err != nil {
		fmt.Printf("FAIL client tor: %v\n", err)
		os.Exit(1)
	}
	defer client.Stop()
	bctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	err = client.WaitBootstrap(bctx)
	cancel()
	if err != nil {
		fmt.Printf("FAIL client tor bootstrap: %v\n", err)
		os.Exit(1)
	}
	pass("client tor bootstrapped in %.1f s", time.Since(start).Seconds())
	socks := socksAddr(client)

	switch mode {
	case "all":
		runAll(ctx, client, socks, *torExe, *work)
	case "phone":
		var p phone
		b, err := os.ReadFile(filepath.Join(*work, "phone.json"))
		if err != nil || json.Unmarshal(b, &p) != nil {
			failf("phone.json: %v", err)
			break
		}
		addKey(client, p.Onion, p.Private)
		code, info := phoneGet(ctx, socks, p.Onion, p.Token, "/link/info", 4*time.Minute)
		if code == 200 && info["device_id"] == p.DeviceID {
			pass("the paired phone reaches %s with its own key", p.Onion)
		} else {
			failf("the paired phone: %d %v", code, info)
		}
	default:
		fmt.Fprintln(os.Stderr, "unknown mode", mode)
		os.Exit(2)
	}
	if failed {
		os.Exit(1)
	}
}

func runAll(ctx context.Context, client *tor.Process, socks, torExe, work string) {
	// A stub model (OpenAI-style, streaming): no GPU.
	model := httptest.NewServer(http.HandlerFunc(stubModel))
	defer model.Close()

	// Non-local AI targets are refused.
	if code, _ := ctl("POST", "/control/ai-target", map[string]string{"url": "http://example.com/v1"}); code == 400 {
		pass("the AI proxy refuses a non-local target")
	} else {
		failf("a non-local AI target answered %d", code)
	}
	if code, _ := ctl("POST", "/control/ai-target", map[string]string{"url": model.URL + "/v1"}); code != 200 {
		failf("ai-target: %d", code)
	}

	// Pairing with the QR's one-time key.
	code, out := ctl("POST", "/control/pair/start", nil)
	if code != 200 {
		failf("pair/start: %d %v", code, out)
		return
	}
	q := mustQuery(out["payload"].(string))
	onion, bk, bt := strings.TrimSuffix(q.Get("onion"), ".onion"), q.Get("bk"), q.Get("bt")
	addKey(client, onion, bk)
	p := newPhone(onion)
	code, res := phonePost(ctx, socks, onion, bt, "/link/pair", map[string]string{
		"name": "linktest", "client_pub": p.Public, "token": p.Token}, 5*time.Minute)
	if code != 200 {
		failf("pairing over the onion: %d %v", code, res)
		return
	}
	p.DeviceID, _ = res["device_id"].(string)
	pass("paired over the onion with the QR's one-time key (device %s)", p.DeviceID)
	addKey(client, onion, p.Private) // the phone's own key from now on

	// The phone's own key works (after the PC drops the QR key).
	if code, _ := phoneGet(ctx, socks, onion, p.Token, "/link/info", 4*time.Minute); code == 200 {
		pass("the phone's own key reaches the PC")
	} else {
		failf("the phone's own key: %d", code)
	}
	// The QR is spent.
	if code, _ := phonePost(ctx, socks, onion, bt, "/link/pair", map[string]string{
		"name": "again", "client_pub": p.Public, "token": keys.Token(32)}, 2*time.Minute); code == 401 {
		pass("a used QR code is refused")
	} else {
		failf("a used QR code answered %d", code)
	}

	// Not reachable without a key: a second tor with no keys.
	stranger, err := startStranger(ctx, client, torExe, work)
	if err != nil {
		failf("second tor: %v", err)
	} else {
		_, err := phoneDial(ctx, socksAddr(stranger), onion, 90*time.Second)
		var se tor.SOCKSError
		if errors.As(err, &se) && (se.Code == 0xF4 || se.Code == 0xF5 || se.Code == 0xF0 || se.Code == 0xF1) {
			pass("without a key the onion cannot be read (tor: 0x%02X)", se.Code)
		} else if err != nil {
			pass("without a key the onion is unreachable (%v)", err)
		} else {
			failf("a tor without a key connected to the onion")
		}
		stranger.Stop()
	}

	// A chat streams through the link.
	t0 := time.Now()
	first, total, err := streamChat(ctx, socks, onion, p.Token)
	if err == nil && total >= 4 {
		pass("a chat streams over the link: %d events, first after %.1f s, last after %.1f s",
			total, first.Seconds(), time.Since(t0).Seconds())
	} else {
		failf("chat over the link: events %d, err %v", total, err)
	}

	// Rotation: new key and token over the open tunnel; then the old ones fail.
	next := newPhone(onion)
	if code, _ := phonePost(ctx, socks, onion, p.Token, "/link/rotate", map[string]string{
		"client_pub": next.Public, "token": next.Token}, 2*time.Minute); code != 200 {
		failf("rotate: %d", code)
	} else {
		time.Sleep(3 * time.Second) // the PC adds the new key
		addKey(client, onion, next.Private)
		if code, info := phoneGet(ctx, socks, onion, next.Token, "/link/info", 4*time.Minute); code == 200 && info["rotate_due"] == false {
			pass("key rotation: the new key and token work")
		} else {
			failf("after rotation: %d %v", code, info)
		}
		if code, _ := phoneGet(ctx, socks, onion, p.Token, "/link/info", 3*time.Minute); code == 401 || code == 0 {
			pass("key rotation: the old token is refused")
		} else {
			failf("old token after rotation: %d", code)
		}
		next.DeviceID = p.DeviceID
		p = next
	}

	// Sync (Feature 3): the desktop on localhost, the phone over the onion.
	runSync(ctx, socks, onion, p)

	// A removed phone is refused: pair a second phone, remove it.
	code, out = ctl("POST", "/control/pair/start", nil)
	if code == 200 {
		q2 := mustQuery(out["payload"].(string))
		second := newPhone(onion)
		// The second phone uses its own tor client (its own keys).
		other, err := startStranger(ctx, client, torExe, filepath.Join(work, "second"))
		if err != nil {
			failf("second phone tor: %v", err)
		} else {
			os2 := socksAddr(other)
			addKey(other, onion, q2.Get("bk"))
			code, res := phonePost(ctx, os2, onion, q2.Get("bt"), "/link/pair", map[string]string{
				"name": "second", "client_pub": second.Public, "token": second.Token}, 5*time.Minute)
			if code != 200 {
				failf("second pairing: %d %v", code, res)
			} else {
				addKey(other, onion, second.Private)
				id, _ := res["device_id"].(string)
				time.Sleep(3 * time.Second)
				if code, _ := ctl("DELETE", "/control/devices/"+id, nil); code != 200 {
					failf("remove device: %d", code)
				}
				code, _ := phoneGet(ctx, os2, onion, second.Token, "/link/info", 2*time.Minute)
				if code != 200 {
					pass("a removed phone is refused (%s)", codeText(code))
				} else {
					failf("a removed phone still reaches the PC")
				}
				if code, _ := phoneGet(ctx, socks, onion, p.Token, "/link/info", 4*time.Minute); code == 200 {
					pass("the other phone still works after the removal")
				} else {
					failf("the remaining phone after a removal: %d", code)
				}
			}
			other.Stop()
		}
	}

	// Reset link address: the phone learns the new address over the old one.
	code, out = ctl("POST", "/control/reset-address", nil)
	if code != 200 {
		failf("reset-address: %d %v", code, out)
	} else {
		newOnion := strings.TrimSuffix(out["onion"].(string), ".onion")
		code, info := phoneGet(ctx, socks, onion, p.Token, "/link/info", 4*time.Minute)
		told, _ := info["onion"].(string)
		if code == 200 && strings.TrimSuffix(told, ".onion") == newOnion && newOnion != onion {
			addKey(client, newOnion, p.Private)
			if code, _ := phoneGet(ctx, socks, newOnion, p.Token, "/link/info", 5*time.Minute); code == 200 {
				pass("reset link address: the phone moved to the new address without pairing again")
				p.Onion = newOnion
			} else {
				failf("new address: %d", code)
			}
		} else {
			failf("old address after reset: %d, told %q, want %q", code, told, newOnion)
		}
	}

	b, _ := json.MarshalIndent(p, "", "  ")
	_ = os.WriteFile(filepath.Join(work, "phone.json"), b, 0o600)
}

// runSync: a test chain (a fresh key, set with reset-encryption, so it also
// replaces an earlier run's), the desktop syncing on localhost and the phone
// over the onion: notify wakes the phone on the desktop's commit, the phone
// fetches it, a wrong seed is refused, a reset clears the old chain.
func runSync(ctx context.Context, socks, onion string, p phone) {
	ph := &syncclient.Client{HTTP: httpClient(socks), Base: "http://" + onion + ".onion/s/" + p.Token + "/v2",
		GUID: "linktest-phone"}
	ph.HTTP.Timeout = 90 * time.Second
	syncChecks(ctx, ph)
}

// syncChecks runs the sync checks with the phone's client ph (its Key is set here: the test chain's).
func syncChecks(ctx context.Context, ph *syncclient.Client) {
	if control.SyncPort == 0 {
		failf("sync: control.json has no sync_port")
		return
	}
	_, key, _ := ed25519.GenerateKey(rand.Reader)
	desk := &syncclient.Client{HTTP: &http.Client{Timeout: 70 * time.Second},
		Base: fmt.Sprintf("http://127.0.0.1:%d/v2", control.SyncPort), Key: key, GUID: "linktest-desktop"}
	ph.Key = key
	if code, out := ctl("POST", "/control/reset-encryption", map[string]string{"chain_id": desk.ChainID()}); code != 200 {
		failf("sync: set the test chain: %d %v", code, out)
		return
	}

	// The phone's first notify (current seq), retried while the circuit is built.
	var n0 syncclient.Notify
	deadline := time.Now().Add(3 * time.Minute)
	for {
		n, code, err := ph.Notify(ctx, -1, 0)
		if err == nil && code == 200 {
			n0 = n
			break
		}
		if time.Now().After(deadline) {
			failf("sync: notify over the onion: %d %v", code, err)
			return
		}
		time.Sleep(3 * time.Second)
	}
	type woke struct {
		n    syncclient.Notify
		code int
		err  error
		at   time.Time
	}
	ch := make(chan woke, 1)
	go func() {
		n, code, err := ph.Notify(ctx, n0.Seq, 50*time.Second)
		ch <- woke{n, code, err, time.Now()}
	}()
	time.Sleep(5 * time.Second) // the long poll is waiting on the PC by now
	blob := make([]byte, 48)
	rand.Read(blob)
	if _, code, err := desk.CommitBookmark(ctx, "linktest-bookmark", []byte(base64.StdEncoding.EncodeToString(blob))); code != 200 {
		failf("sync: desktop commit on localhost: %d %v", code, err)
		return
	}
	committed := time.Now()
	select {
	case w := <-ch:
		lat := w.at.Sub(committed)
		if w.code == 200 && w.n.Changed && lat < time.Second {
			pass("sync: /v2/notify woke the phone %.2f s after the desktop's commit", lat.Seconds())
		} else {
			failf("sync: notify: %d %v %+v after %.2f s", w.code, w.err, w.n, lat.Seconds())
		}
	case <-time.After(60 * time.Second):
		failf("sync: notify never returned after the desktop's commit")
	}

	// The phone fetches the desktop's bookmark over the onion, then commits one back.
	got, _, code, err := ph.Bookmarks(ctx, 0)
	if code == 200 && len(got) == 1 && got[0].GetOriginatorClientItemId() == "linktest-bookmark" {
		pass("sync: the phone fetched the desktop's item over the onion")
	} else {
		failf("sync: phone GetUpdates: %d %v, %d items", code, err, len(got))
	}
	if _, code, _ := ph.CommitBookmark(ctx, "linktest-phone-bookmark", []byte("cGhvbmU=")); code != 200 {
		failf("sync: phone commit over the onion: %d", code)
	} else if got, _, _, _ := desk.Bookmarks(ctx, 0); len(got) == 2 {
		pass("sync: the desktop fetched the phone's item")
	} else {
		failf("sync: desktop sees %d items, want 2", len(got))
	}

	// A wrong seed is refused, over the onion too.
	_, otherKey, _ := ed25519.GenerateKey(rand.Reader)
	stranger := *ph
	stranger.Key = otherKey
	if _, code, _ := stranger.CommitBookmark(ctx, "x", []byte("eA==")); code == 403 {
		pass("sync: a wrong seed is refused (403)")
	} else {
		failf("sync: a wrong seed answered %d", code)
	}

	// "Remove and reset encryption": a new chain; the old one is gone.
	_, newKey, _ := ed25519.GenerateKey(rand.Reader)
	fresh := *desk
	fresh.Key = newKey
	if code, out := ctl("POST", "/control/reset-encryption", map[string]string{"chain_id": fresh.ChainID()}); code != 200 || out["cleared"] != true {
		failf("sync: reset-encryption: %d %v", code, out)
		return
	}
	_, oldCode, _ := ph.Notify(ctx, -1, 0)
	got, _, newCode, _ := fresh.Bookmarks(ctx, 0)
	if oldCode == 403 && newCode == 200 && len(got) == 0 {
		pass("sync: after a reset the old seed is refused and the new chain starts empty")
	} else {
		failf("sync: after reset: old %d, new %d with %d items", oldCode, newCode, len(got))
	}
}

// --- the phone's side ------------------------------------------------------

func newPhone(onion string) phone {
	kp, err := keys.NewX25519()
	if err != nil {
		panic(err)
	}
	return phone{Onion: onion, Private: kp.Private, Public: kp.Public, Token: keys.Token(32)}
}

func addKey(p *tor.Process, onion, priv string) {
	b64, err := keys.PrivateBase64(priv)
	if err == nil {
		_ = p.Ctrl.ClientAuthRemove(onion)
		err = p.Ctrl.ClientAuthAdd(onion, b64)
	}
	if err != nil {
		failf("client key for %s: %v", onion, err)
	}
}

func socksAddr(p *tor.Process) string {
	v, err := p.Ctrl.GetInfo("net/listeners/socks")
	if err != nil {
		failf("socks port: %v", err)
		return ""
	}
	return strings.Trim(strings.Fields(v)[0], `"`)
}

// startStranger starts another tor, warm: it copies the first tor's relay
// list so it does not download it again.
func startStranger(ctx context.Context, warm *tor.Process, torExe, dir string) (*tor.Process, error) {
	data := filepath.Join(dir, "tor-stranger")
	_ = os.RemoveAll(data)
	_ = os.MkdirAll(data, 0o700)
	for _, f := range []string{"cached-certs", "cached-microdesc-consensus", "cached-microdescs", "cached-microdescs.new"} {
		if b, err := os.ReadFile(filepath.Join(warm.DataDir, f)); err == nil {
			_ = os.WriteFile(filepath.Join(data, f), b, 0o600)
		}
	}
	p, err := tor.Start(ctx, tor.Options{Exe: torExe, DataDir: data, Extra: []string{"SocksPort auto"}})
	if err != nil {
		return nil, err
	}
	bctx, cancel := context.WithTimeout(ctx, 4*time.Minute)
	defer cancel()
	if err := p.WaitBootstrap(bctx); err != nil {
		p.Stop()
		return nil, err
	}
	return p, nil
}

func phoneDial(ctx context.Context, socks, onion string, limit time.Duration) (net.Conn, error) {
	ctx, cancel := context.WithTimeout(ctx, limit)
	defer cancel()
	return tor.DialSOCKS(ctx, socks, onion+".onion:80")
}

func httpClient(socks string) *http.Client {
	return &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, addr string) (net.Conn, error) {
			return tor.DialSOCKS(ctx, socks, addr)
		},
		DisableKeepAlives: true,
	}}
}

// phoneDo retries while the onion is being republished (a connection error),
// up to limit; an HTTP answer ends it.
func phoneDo(ctx context.Context, socks, onion, token, method, path string, body any, limit time.Duration) (int, map[string]any) {
	deadline := time.Now().Add(limit)
	var lastErr error
	for time.Now().Before(deadline) {
		var rd io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rd = bytes.NewReader(b)
		}
		rctx, cancel := context.WithTimeout(ctx, 90*time.Second)
		req, _ := http.NewRequestWithContext(rctx, method, "http://"+onion+".onion"+path, rd)
		req.Header.Set("Authorization", "Bearer "+token)
		resp, err := httpClient(socks).Do(req)
		if err != nil {
			cancel()
			lastErr = err
			time.Sleep(3 * time.Second)
			continue
		}
		var out map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&out)
		resp.Body.Close()
		cancel()
		return resp.StatusCode, out
	}
	return 0, map[string]any{"error": fmt.Sprint(lastErr)}
}

func phoneGet(ctx context.Context, socks, onion, token, path string, limit time.Duration) (int, map[string]any) {
	return phoneDo(ctx, socks, onion, token, "GET", path, nil, limit)
}

func phonePost(ctx context.Context, socks, onion, token, path string, body any, limit time.Duration) (int, map[string]any) {
	return phoneDo(ctx, socks, onion, token, "POST", path, body, limit)
}

func streamChat(ctx context.Context, socks, onion, token string) (first time.Duration, n int, err error) {
	return streamFrom(ctx, httpClient(socks), "http://"+onion+".onion/ai/v1/chat/completions", token)
}

// streamFrom reads a streamed chat from url; token is the phone's ("": the helper adds it).
func streamFrom(ctx context.Context, client *http.Client, url, token string) (first time.Duration, n int, err error) {
	req, _ := http.NewRequestWithContext(ctx, "POST", url,
		strings.NewReader(`{"model":"stub","stream":true,"messages":[{"role":"user","content":"hi"}]}`))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.Header.Set("Content-Type", "application/json")
	start := time.Now()
	resp, err := client.Do(req)
	if err != nil {
		return 0, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return 0, 0, fmt.Errorf("status %d", resp.StatusCode)
	}
	sc := bufio.NewScanner(resp.Body)
	var last time.Duration
	for sc.Scan() {
		if !strings.HasPrefix(sc.Text(), "data: ") {
			continue
		}
		if n == 0 {
			first = time.Since(start)
		}
		n++
		last = time.Since(start)
	}
	// Streamed: the first event came well before the last (the stub waits 400 ms between events).
	if n > 1 && last-first < time.Second {
		return first, n, fmt.Errorf("events arrived together (%.2f s apart): buffered, not streamed", (last - first).Seconds())
	}
	return first, n, sc.Err()
}

func stubModel(w http.ResponseWriter, r *http.Request) {
	if strings.HasSuffix(r.URL.Path, "/models") {
		_, _ = io.WriteString(w, `{"object":"list","data":[{"id":"stub"}]}`)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	for i, word := range []string{"Hello", " from", " the", " PC"} {
		fmt.Fprintf(w, "data: {\"choices\":[{\"index\":0,\"delta\":{\"content\":%q}}],\"n\":%d}\n\n", word, i)
		w.(http.Flusher).Flush()
		time.Sleep(400 * time.Millisecond)
	}
	_, _ = io.WriteString(w, "data: [DONE]\n\n")
}

// --- the control API (the browser's side, used here to drive the test) ------

func ctl(method, path string, body any) (int, map[string]any) {
	var rd io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		rd = bytes.NewReader(b)
	}
	req, _ := http.NewRequest(method, fmt.Sprintf("http://127.0.0.1:%d%s", control.Port, path), rd)
	req.Header.Set("Authorization", "Bearer "+control.Token)
	resp, err := (&http.Client{Timeout: 60 * time.Second}).Do(req)
	if err != nil {
		return 0, map[string]any{"error": err.Error()}
	}
	defer resp.Body.Close()
	var out map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&out)
	return resp.StatusCode, out
}

func mustQuery(payload string) url.Values {
	u, err := url.Parse(payload)
	if err != nil {
		failf("payload %q: %v", payload, err)
		return url.Values{}
	}
	return u.Query()
}

func codeText(code int) string {
	if code == 0 {
		return "no connection"
	}
	return fmt.Sprintf("HTTP %d", code)
}
