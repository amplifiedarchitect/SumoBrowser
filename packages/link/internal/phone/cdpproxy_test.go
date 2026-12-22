// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"strings"
	"testing"
	"time"
)

const upgradeRequest = "GET /devtools/browser/x HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
	"Sec-WebSocket-Extensions: permessage-deflate\r\nSec-WebSocket-Key: k\r\n\r\n"

// fakeBrowser answers the WebSocket upgrade, then each call by its method.
// It gives the request head it saw and every call in the order they came.
func fakeBrowser(t *testing.T, conn net.Conn, answer func(method string, params map[string]any) string) (head chan string, calls chan string) {
	t.Helper()
	head, calls = make(chan string, 1), make(chan string, 64)
	go func() {
		r := bufio.NewReader(conn)
		seen, _ := readHead(r, true)
		head <- string(seen)
		_, _ = io.WriteString(conn, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n")
		for {
			f, err := readFrame(r)
			if err != nil {
				return
			}
			var call struct {
				ID        int64          `json:"id"`
				Method    string         `json:"method"`
				Params    map[string]any `json:"params"`
				SessionID string         `json:"sessionId"`
			}
			if !f.masked || json.Unmarshal(f.plain(), &call) != nil {
				t.Errorf("the browser got a frame it cannot read: %q", f.plain())
				return
			}
			calls <- call.Method + "@" + call.SessionID
			_, _ = conn.Write(textFrame([]byte(fmt.Sprintf(`{"id":%d,%s}`, call.ID, answer(call.Method, call.Params))), false))
		}
	}()
	return head, calls
}

// joined starts the proxy between a PC end and a fake browser.
func joined(t *testing.T, answer func(string, map[string]any) string) (pc net.Conn, pcR *bufio.Reader, head, calls chan string) {
	t.Helper()
	pc, pcFar := net.Pipe()
	browserNear, browser := net.Pipe()
	t.Cleanup(func() { pc.Close(); pcFar.Close(); browserNear.Close(); browser.Close() })
	head, calls = fakeBrowser(t, browser, answer)
	go serveCDP(pcFar, browserNear)
	_ = pc.SetDeadline(time.Now().Add(5 * time.Second))
	return pc, bufio.NewReader(pc), head, calls
}

// maskedText is a client's text frame with a real mask, as the PC sends it.
func maskedText(text string) []byte {
	key := [4]byte{7, 99, 200, 31}
	frame := textFrame([]byte(text), true)
	at := len(frame) - len(text)
	copy(frame[at-4:at], key[:])
	for i := range text {
		frame[at+i] ^= key[i&3]
	}
	return frame
}

func readText(t *testing.T, r *bufio.Reader) string {
	t.Helper()
	f, err := readFrame(r)
	if err != nil {
		t.Fatalf("no frame for the PC: %v", err)
	}
	return string(f.plain())
}

func TestBatchRunsAChainOnThePhoneAndAnswersOnce(t *testing.T) {
	pc, pcR, head, calls := joined(t, func(method string, params map[string]any) string {
		switch method {
		case "DOM.resolveNode":
			return `"result":{"object":{"objectId":"obj-12"}}`
		case "Runtime.getProperties":
			if params["objectId"] != "obj-12" {
				return `"error":{"code":-32000,"message":"wrong object"}`
			}
			return `"result":{"result":[{"name":"0","value":{"value":"[]"}},{"name":"1","value":{"objectId":"el-1"}},{"name":"2","value":{"objectId":"el-2"}}]}`
		case "DOM.describeNode":
			return fmt.Sprintf(`"result":{"node":{"backendNodeId":"%v"}}`, params["objectId"])
		case "Runtime.evaluate":
			return `"error":{"code":-32000,"message":"boom"}`
		}
		return `"result":{}`
	})
	_, _ = io.WriteString(pc, upgradeRequest)
	if got := <-head; strings.Contains(strings.ToLower(got), "sec-websocket-extensions") || !strings.Contains(got, "Sec-WebSocket-Key: k\r\n") {
		t.Fatalf("the browser got this request head: %q", got)
	}
	if answer, _ := readHead(pcR, false); !strings.HasPrefix(string(answer), "HTTP/1.1 101") {
		t.Fatalf("the PC got %q", answer)
	}

	// A call that is no batch passes as it came, and so does its answer.
	_, _ = pc.Write(maskedText(`{"id":1,"method":"Page.enable","sessionId":"S"}`))
	if got := readText(t, pcR); got != `{"id":1,"result":{}}` {
		t.Fatalf("a plain call's answer: %s", got)
	}
	if got := <-calls; got != "Page.enable@S" {
		t.Fatalf("the browser saw %s", got)
	}

	_, _ = pc.Write(maskedText(`{"id":2,"method":"SumoLink.batch","sessionId":"S","params":{"steps":[
		{"method":"DOM.resolveNode","params":{"backendNodeId":12}},
		{"method":"Runtime.getProperties","params":{"objectId":{"$ref":[0,"object","objectId"]},"ownProperties":true}},
		{"each":{"$ref":[1,"result"]},"method":"DOM.describeNode","params":{"objectId":{"$item":["value","objectId"]}}},
		{"method":"Runtime.evaluate","params":{"expression":"1"}},
		{"method":"Input.dispatchMouseEvent","params":{"x":{"$ref":[3,"result","value"]}}},
		{"method":"Page.getFrameTree","sessionId":"other"}]}}`))
	var got struct {
		ID        int64
		SessionID string
		Result    struct {
			Steps []struct {
				Result map[string]any
				Error  map[string]any
				Items  []struct {
					Result map[string]any
					Error  map[string]any
				}
			}
		}
	}
	text := readText(t, pcR)
	if err := json.Unmarshal([]byte(text), &got); err != nil {
		t.Fatalf("the batch's answer %s: %v", text, err)
	}
	steps := got.Result.Steps
	if got.ID != 2 || got.SessionID != "S" || len(steps) != 6 {
		t.Fatalf("the batch's answer: %s", text)
	}
	if steps[0].Result == nil || steps[1].Result == nil || steps[5].Result == nil {
		t.Fatalf("steps that should have a result: %s", text)
	}
	// The list's first item has no element: it is not sent; the others are.
	items := steps[2].Items
	if len(items) != 3 || items[0].Error == nil ||
		fmt.Sprint(items[1].Result["node"]) != "map[backendNodeId:el-1]" || fmt.Sprint(items[2].Result["node"]) != "map[backendNodeId:el-2]" {
		t.Fatalf("the each step: %s", text)
	}
	// A failed call is its step's error; a step that needs its value is not sent.
	if steps[3].Error["message"] != "boom" || !strings.Contains(fmt.Sprint(steps[4].Error["message"]), "was not sent") {
		t.Fatalf("the failed steps: %s", text)
	}
	want := []string{"DOM.resolveNode@S", "Runtime.getProperties@S", "DOM.describeNode@S", "DOM.describeNode@S", "Runtime.evaluate@S", "Page.getFrameTree@other"}
	for i, each := range want {
		if seen := <-calls; seen != each {
			t.Fatalf("call %d reached the browser as %s, want %s", i, seen, each)
		}
	}
	select {
	case extra := <-calls:
		t.Fatalf("a call that should not have been sent: %s", extra)
	default:
	}
}

func TestBatchOverAnEmptyListAnswersWithNoItems(t *testing.T) {
	pc, pcR, _, _ := joined(t, func(string, map[string]any) string { return `"result":{"result":[]}` })
	_, _ = io.WriteString(pc, upgradeRequest)
	_, _ = readHead(pcR, false)
	_, _ = pc.Write(maskedText(`{"id":9,"method":"SumoLink.batch","params":{"steps":[
		{"method":"Runtime.getProperties","params":{}},
		{"each":{"$ref":[0,"result"]},"method":"DOM.describeNode","params":{}}]}}`))
	if got := readText(t, pcR); got != `{"id":9,"result":{"steps":[{"result":{"result":[]}},{"items":[]}]}}` {
		t.Fatalf("the answer: %s", got)
	}
}

// The browser's events pass to the PC while a batch waits, and a step the
// browser never answers ends as that step's error.
func TestBatchLetsEventsThroughAndGivesUpOnASilentCall(t *testing.T) {
	old := stepWait
	stepWait = 200 * time.Millisecond
	t.Cleanup(func() { stepWait = old })
	pc, pcFar := net.Pipe()
	browserNear, browser := net.Pipe()
	t.Cleanup(func() { pc.Close(); pcFar.Close(); browserNear.Close(); browser.Close() })
	go serveCDP(pcFar, browserNear)
	_ = pc.SetDeadline(time.Now().Add(5 * time.Second))
	go func() {
		r := bufio.NewReader(browser)
		_, _ = readHead(r, true)
		_, _ = io.WriteString(browser, "HTTP/1.1 101 Switching Protocols\r\n\r\n")
		if _, err := readFrame(r); err == nil { // the step's call: no answer, an event
			_, _ = browser.Write(textFrame([]byte(`{"method":"Page.loadEventFired","params":{}}`), false))
		}
		_, _ = io.Copy(io.Discard, r)
	}()
	pcR := bufio.NewReader(pc)
	_, _ = io.WriteString(pc, upgradeRequest)
	_, _ = readHead(pcR, false)
	_, _ = pc.Write(maskedText(`{"id":3,"method":"SumoLink.batch","params":{"steps":[{"method":"Runtime.evaluate","params":{}}]}}`))
	if got := readText(t, pcR); got != `{"method":"Page.loadEventFired","params":{}}` {
		t.Fatalf("the event: %s", got)
	}
	if got := readText(t, pcR); !strings.Contains(got, `"id":3`) || !strings.Contains(got, "did not answer") {
		t.Fatalf("the batch's answer: %s", got)
	}
}

// A request that is no WebSocket upgrade (the agent's /json/version) is piped.
func TestPlainRequestIsPiped(t *testing.T) {
	pc, pcFar := net.Pipe()
	browserNear, browser := net.Pipe()
	t.Cleanup(func() { pc.Close(); pcFar.Close(); browserNear.Close(); browser.Close() })
	go serveCDP(pcFar, browserNear)
	_ = pc.SetDeadline(time.Now().Add(5 * time.Second))
	go func() {
		r := bufio.NewReader(browser)
		seen, _ := readHead(r, true)
		_, _ = fmt.Fprintf(browser, "HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(seen), seen)
	}()
	request := "GET /json/version HTTP/1.1\r\nHost: x\r\n\r\n"
	_, _ = io.WriteString(pc, request)
	want := fmt.Sprintf("HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(request), request)
	got := make([]byte, len(want))
	if _, err := io.ReadFull(pc, got); err != nil || string(got) != want {
		t.Fatalf("the PC got %q (%v)", got, err)
	}
}

// Plan B inside one batch: a step with "unless" is left out when the first try
// gave its value, and "$first" takes whichever try gave one.
func TestBatchUnlessAndFirst(t *testing.T) {
	tries := 0
	pc, pcR, _, calls := joined(t, func(method string, params map[string]any) string {
		switch method {
		case "Runtime.callFunctionOn":
			tries++
			if params["covered"] == true && tries == 1 {
				return `"result":{"result":{"value":{"blocker":"div#bar"}}}`
			}
			return fmt.Sprintf(`"result":{"result":{"value":{"point":{"x":%d}}}}`, tries)
		case "Input.dispatchMouseEvent":
			return fmt.Sprintf(`"result":{"at":%v}`, params["x"])
		}
		return `"result":{}`
	})
	_, _ = io.WriteString(pc, upgradeRequest)
	_, _ = readHead(pcR, false)
	batch := func(covered bool) string {
		return fmt.Sprintf(`{"id":5,"method":"SumoLink.batch","params":{"steps":[
			{"method":"Runtime.callFunctionOn","params":{"covered":%v}},
			{"unless":{"$ref":[0,"result","value","point"]},"method":"DOM.scrollIntoViewIfNeeded","params":{}},
			{"unless":{"$ref":[0,"result","value","point"]},"method":"Runtime.callFunctionOn","params":{}},
			{"method":"Input.dispatchMouseEvent","params":{"x":{"$first":[
				{"$ref":[0,"result","value","point","x"]},{"$ref":[2,"result","value","point","x"]}]}}}]}}`, covered)
	}
	// The first try gives the point: the plan B steps are left out.
	_, _ = pc.Write(maskedText(batch(false)))
	if got := readText(t, pcR); !strings.Contains(got, `{"skipped":true},{"skipped":true},{"result":{"at":1}}`) {
		t.Fatalf("a clear first try: %s", got)
	}
	// The first try is covered: plan B runs and its point is the one used.
	tries = 0
	_, _ = pc.Write(maskedText(batch(true)))
	if got := readText(t, pcR); !strings.Contains(got, `{"result":{}},{"result":{"result":{"value":{"point":{"x":2}}}}},{"result":{"at":2}}`) {
		t.Fatalf("a covered first try: %s", got)
	}
	want := []string{"Runtime.callFunctionOn@", "Input.dispatchMouseEvent@",
		"Runtime.callFunctionOn@", "DOM.scrollIntoViewIfNeeded@", "Runtime.callFunctionOn@", "Input.dispatchMouseEvent@"}
	for i, each := range want {
		if seen := <-calls; seen != each {
			t.Fatalf("call %d reached the browser as %s, want %s", i, seen, each)
		}
	}
}
