// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"bufio"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strconv"
	"strings"
	"sync"
	"time"
)

// One trip per tool (a filter task took 211-296 s from the phone
// against 46 s on the desktop). A tool is a chain of browser calls where each
// needs a value from the one before (find the element, measure it, press it),
// and over Tor every call is a trip of 1-2.6 s. The PC may send such a chain
// as one message, the method SumoLink.batch on the browser's own DevTools
// socket: this end runs the steps against the phone's browser, which answers
// in milliseconds, and sends back one answer.
//
// So this end reads the stream's WebSocket frames instead of piping bytes:
// a batch message is taken out and run here, everything else passes as it
// came. It runs only calls the PC could send one by one over the same stream.
//
//	{"id":7,"method":"SumoLink.batch","sessionId":"S","params":{"steps":[
//	  {"method":"DOM.resolveNode","params":{"backendNodeId":12}},
//	  {"method":"Runtime.callFunctionOn","params":{"objectId":{"$ref":[0,"object","objectId"]}, ...}},
//	  {"each":{"$ref":[1,"result"]},"method":"DOM.describeNode","params":{"objectId":{"$item":["objectId"]}}}]}}
//
// Steps run in order, one after the other. {"$ref":[step, path...]} is a value
// from an earlier step's result; {"$first":[a, b, ...]} is the first of its
// values that is there. A step with "each" runs once per item of that list,
// all sent together, with {"$item":[path...]} a value from the item. A step
// with "unless" is left out when that value is there (the plan B of a chain:
// "unless the first try gave a point"). A step whose value is missing is not
// sent and answers with an error; the steps after it still run. The answer:
// {"steps":[{"result":...} | {"error":...} | {"items":[...]} | {"skipped":true}]}.
const batchMethod = "SumoLink.batch"

var batchMark = []byte(`"` + batchMethod + `"`)

const (
	maxFrame = 256 << 20 // a frame larger than this ends the stream
	maxHead  = 64 << 10  // an HTTP head larger than this is piped, not read
	// Ids for the calls made here: the PC's own count from 1 and never get near.
	firstBatchID = 2_000_000_000
	lastBatchID  = 2_147_000_000
)

// stepWait: how long one call may take before its step answers with an error.
var stepWait = 60 * time.Second

// serveCDP joins the PC's end of a stream to the browser's DevTools socket
// until either ends. The caller closes both.
func serveCDP(pc, browser io.ReadWriter) {
	p := &cdpProxy{
		pc: pc, browser: browser,
		pcR:     bufio.NewReaderSize(pc, 32<<10),
		brR:     bufio.NewReaderSize(browser, 32<<10),
		pending: map[int64]chan []byte{},
		nextID:  firstBatchID,
		over:    make(chan struct{}),
	}
	frames := p.handshake()
	done := make(chan struct{}, 2)
	run := func(f func()) {
		go func() {
			f()
			done <- struct{}{}
		}()
	}
	if frames {
		run(p.fromPC)
		run(p.fromBrowser)
	} else {
		run(func() { _, _ = io.Copy(browser, p.pcR) })
		run(func() { _, _ = io.Copy(pc, p.brR) })
	}
	<-done
	close(p.over)
}

type cdpProxy struct {
	pc, browser io.ReadWriter
	pcR, brR    *bufio.Reader
	pcMu, brMu  sync.Mutex // one frame at a time toward each side

	mu      sync.Mutex
	pending map[int64]chan []byte // a call made here -> where its answer goes
	nextID  int64
	over    chan struct{} // closed when the stream ends
}

// handshake passes the stream's first request and, for a WebSocket upgrade,
// the browser's answer. True: the stream is WebSocket frames from here on.
func (p *cdpProxy) handshake() bool {
	head, upgrade := readHead(p.pcR, true)
	if len(head) == 0 {
		return false
	}
	if upgrade {
		// No compression per message: this end reads the frames, and the
		// stream itself is packed (cdpwire).
		head = dropHeader(head, "sec-websocket-extensions")
	}
	if _, err := p.browser.Write(head); err != nil || !upgrade {
		return false
	}
	answer, _ := readHead(p.brR, false)
	if len(answer) == 0 {
		return false
	}
	if _, err := p.pc.Write(answer); err != nil {
		return false
	}
	line, _, _ := bytes.Cut(answer, []byte("\r\n"))
	return bytes.HasPrefix(line, []byte("HTTP/1.1 101")) && bytes.HasSuffix(answer, []byte("\r\n\r\n"))
}

// readHead reads an HTTP head, up to its empty line, and says whether it asks
// for a WebSocket. Whatever it read comes back, also when it is no HTTP head
// (then it is passed on as it is and the stream is piped).
func readHead(r *bufio.Reader, request bool) (head []byte, upgrade bool) {
	for {
		line, err := r.ReadBytes('\n')
		head = append(head, line...)
		if err != nil || len(head) > maxHead {
			return head, false
		}
		first := len(head) == len(line)
		if first && request && !(bytes.HasPrefix(line, []byte("GET ")) && bytes.HasSuffix(line, []byte(" HTTP/1.1\r\n"))) {
			return head, false
		}
		if bytes.Equal(line, []byte("\r\n")) {
			return head, upgrade
		}
		if name, value, ok := bytes.Cut(line, []byte(":")); ok &&
			strings.EqualFold(string(name), "upgrade") && strings.EqualFold(strings.TrimSpace(string(value)), "websocket") {
			upgrade = true
		}
	}
}

// dropHeader removes one header line from an HTTP head (name in lower case).
func dropHeader(head []byte, name string) []byte {
	var out []byte
	for _, line := range bytes.SplitAfter(head, []byte("\n")) {
		if key, _, ok := bytes.Cut(line, []byte(":")); ok && strings.EqualFold(string(key), name) {
			continue
		}
		out = append(out, line...)
	}
	return out
}

// wsFrame is one WebSocket frame as it came: head and payload are passed on
// unchanged unless the frame is taken out.
type wsFrame struct {
	head, payload []byte
	text          bool // a whole text message in one frame, not compressed
	masked        bool
	key           [4]byte
}

var errFrameTooBig = errors.New("a WebSocket frame over the size limit")

func readFrame(r *bufio.Reader) (*wsFrame, error) {
	var h [14]byte
	if _, err := io.ReadFull(r, h[:2]); err != nil {
		return nil, err
	}
	n := 2
	f := &wsFrame{text: h[0] == 0x81, masked: h[1]&0x80 != 0}
	size := uint64(h[1] & 0x7f)
	switch size {
	case 126:
		if _, err := io.ReadFull(r, h[2:4]); err != nil {
			return nil, err
		}
		size, n = uint64(binary.BigEndian.Uint16(h[2:4])), 4
	case 127:
		if _, err := io.ReadFull(r, h[2:10]); err != nil {
			return nil, err
		}
		size, n = binary.BigEndian.Uint64(h[2:10]), 10
	}
	if f.masked {
		if _, err := io.ReadFull(r, h[n:n+4]); err != nil {
			return nil, err
		}
		copy(f.key[:], h[n:n+4])
		n += 4
	}
	if size > maxFrame {
		return nil, errFrameTooBig
	}
	f.head = append([]byte(nil), h[:n]...)
	f.payload = make([]byte, size)
	if _, err := io.ReadFull(r, f.payload); err != nil {
		return nil, err
	}
	return f, nil
}

// plain is the frame's text, unmasked (a copy when the frame is masked).
func (f *wsFrame) plain() []byte {
	if !f.masked {
		return f.payload
	}
	out := make([]byte, len(f.payload))
	for i, b := range f.payload {
		out[i] = b ^ f.key[i&3]
	}
	return out
}

// textFrame builds one text frame. A client's frames are masked; the key is
// zero, which leaves the text as it is.
func textFrame(payload []byte, masked bool) []byte {
	head := []byte{0x81, 0}
	switch n := len(payload); {
	case n < 126:
		head[1] = byte(n)
	case n <= 0xffff:
		head[1] = 126
		head = binary.BigEndian.AppendUint16(head, uint16(n))
	default:
		head[1] = 127
		head = binary.BigEndian.AppendUint64(head, uint64(n))
	}
	if masked {
		head[1] |= 0x80
		head = append(head, 0, 0, 0, 0)
	}
	return append(head, payload...)
}

func (p *cdpProxy) toBrowser(parts ...[]byte) error { return writeAll(&p.brMu, p.browser, parts) }
func (p *cdpProxy) toPC(parts ...[]byte) error      { return writeAll(&p.pcMu, p.pc, parts) }

func writeAll(mu *sync.Mutex, w io.Writer, parts [][]byte) error {
	mu.Lock()
	defer mu.Unlock()
	for _, part := range parts {
		if _, err := w.Write(part); err != nil {
			return err
		}
	}
	return nil
}

// fromPC passes the PC's frames to the browser, and takes out the batches.
func (p *cdpProxy) fromPC() {
	for {
		f, err := readFrame(p.pcR)
		if err != nil {
			return
		}
		if f.text {
			if text := f.plain(); bytes.Contains(text, batchMark) {
				var call batchCall
				if json.Unmarshal(text, &call) == nil && call.Method == batchMethod {
					go p.runBatch(&call)
					continue
				}
			}
		}
		if p.toBrowser(f.head, f.payload) != nil {
			return
		}
	}
}

// fromBrowser passes the browser's frames to the PC, and keeps the answers
// to the calls made here.
func (p *cdpProxy) fromBrowser() {
	for {
		f, err := readFrame(p.brR)
		if err != nil {
			return
		}
		if f.text && !f.masked {
			if id, ok := answerID(f.payload); ok && p.deliver(id, f.payload) {
				continue
			}
		}
		if p.toPC(f.head, f.payload) != nil {
			return
		}
	}
}

// answerID reads the id of a browser's answer. Chromium writes it first
// ({"id":7,...}); an event starts with its method and has none.
func answerID(text []byte) (int64, bool) {
	const start = `{"id":`
	if !bytes.HasPrefix(text, []byte(start)) {
		return 0, false
	}
	end := len(start)
	for end < len(text) && text[end] >= '0' && text[end] <= '9' {
		end++
	}
	id, err := strconv.ParseInt(string(text[len(start):end]), 10, 64)
	return id, err == nil && id >= firstBatchID
}

func (p *cdpProxy) deliver(id int64, answer []byte) bool {
	p.mu.Lock()
	to := p.pending[id]
	delete(p.pending, id)
	p.mu.Unlock()
	if to == nil {
		return false
	}
	to <- answer
	return true
}

type batchCall struct {
	ID        int64  `json:"id"`
	Method    string `json:"method"`
	SessionID string `json:"sessionId"`
	Params    struct {
		Steps []batchStep `json:"steps"`
	} `json:"params"`
}

type batchStep struct {
	Method    string `json:"method"`
	Params    any    `json:"params"`
	SessionID string `json:"sessionId"`
	Each      any    `json:"each"`
	Unless    any    `json:"unless"`
}

// stepAnswer is what one step gave: a call's result or error, or one answer
// per item for a step with "each".
type stepAnswer struct {
	Result  json.RawMessage
	Error   json.RawMessage
	Items   []stepAnswer
	Skipped bool
	// value is Result decoded, for the steps after it.
	value any
}

func stepError(format string, args ...any) stepAnswer {
	text, _ := json.Marshal(map[string]string{"message": batchMethod + ": " + fmt.Sprintf(format, args...)})
	return stepAnswer{Error: text}
}

// runBatch runs one batch against the browser and answers the PC once.
func (p *cdpProxy) runBatch(call *batchCall) {
	answers := make([]stepAnswer, len(call.Params.Steps))
	for i, step := range call.Params.Steps {
		session := step.SessionID
		if session == "" {
			session = call.SessionID
		}
		if step.Unless != nil {
			if _, there := resolve(step.Unless, answers[:i], nil); there {
				answers[i] = stepAnswer{Skipped: true}
				continue
			}
		}
		if step.Each == nil {
			answers[i] = p.runStep(step.Method, step.Params, session, answers[:i], nil)
			continue
		}
		list, ok := resolve(step.Each, answers[:i], nil)
		items, isList := list.([]any)
		if !ok || !isList {
			answers[i] = stepError("step %d has no list to go through", i)
			continue
		}
		// The items go out together: the browser answers them in one go.
		given := make([]stepAnswer, len(items))
		var wg sync.WaitGroup
		for n, item := range items {
			wg.Go(func() { given[n] = p.runStep(step.Method, step.Params, session, answers[:i], item) })
		}
		wg.Wait()
		answers[i] = stepAnswer{Items: given}
	}
	result := map[string]any{"id": call.ID, "result": map[string]any{"steps": answers}}
	if call.SessionID != "" {
		result["sessionId"] = call.SessionID
	}
	text, err := json.Marshal(result)
	if err != nil {
		return
	}
	_ = p.toPC(textFrame(text, false))
}

// MarshalJSON keeps an empty "items" list in the answer (a step with "each"
// over an empty list), which omitempty would drop.
func (a stepAnswer) MarshalJSON() ([]byte, error) {
	out := map[string]any{}
	if a.Result != nil {
		out["result"] = a.Result
	}
	if a.Error != nil {
		out["error"] = a.Error
	}
	if a.Items != nil {
		out["items"] = a.Items
	}
	if a.Skipped {
		out["skipped"] = true
	}
	return json.Marshal(out)
}

// runStep makes one call and waits for its answer.
func (p *cdpProxy) runStep(method string, params any, session string, before []stepAnswer, item any) stepAnswer {
	if method == "" || method == batchMethod {
		return stepError("a step needs a browser method")
	}
	resolved, ok := resolve(params, before, item)
	if !ok {
		return stepError("%s was not sent: a step before it did not give the value it needs", method)
	}
	if resolved == nil {
		resolved = map[string]any{}
	}
	answer := make(chan []byte, 1)
	p.mu.Lock()
	id := p.nextID
	p.nextID++
	if p.nextID > lastBatchID {
		p.nextID = firstBatchID
	}
	p.pending[id] = answer
	p.mu.Unlock()
	forget := func() {
		p.mu.Lock()
		delete(p.pending, id)
		p.mu.Unlock()
	}
	message := map[string]any{"id": id, "method": method, "params": resolved}
	if session != "" {
		message["sessionId"] = session
	}
	text, err := json.Marshal(message)
	if err == nil {
		err = p.toBrowser(textFrame(text, true))
	}
	if err != nil {
		forget()
		return stepError("%s could not be sent: %v", method, err)
	}
	wait := time.NewTimer(stepWait)
	defer wait.Stop()
	select {
	case got := <-answer:
		var parsed struct {
			Result json.RawMessage `json:"result"`
			Error  json.RawMessage `json:"error"`
		}
		if err := json.Unmarshal(got, &parsed); err != nil {
			return stepError("%s: the browser's answer could not be read", method)
		}
		if parsed.Error != nil {
			return stepAnswer{Error: parsed.Error}
		}
		out := stepAnswer{Result: parsed.Result}
		if out.Result == nil {
			out.Result = json.RawMessage(`{}`)
		}
		_ = json.Unmarshal(out.Result, &out.value)
		return out
	case <-wait.C:
		forget()
		return stepError("%s: the browser did not answer in %s", method, stepWait)
	case <-p.over:
		forget()
		return stepError("%s: the stream ended", method)
	}
}

// resolve puts the values in: {"$ref":[step, path...]} from an earlier step's
// result, {"$item":[path...]} from the item of an "each" step, {"$first":[...]}
// the first of its values that is there. False: a value is not there.
func resolve(value any, before []stepAnswer, item any) (any, bool) {
	switch v := value.(type) {
	case map[string]any:
		if len(v) == 1 {
			if path, ok := v["$ref"].([]any); ok {
				if len(path) == 0 {
					return nil, false
				}
				step, isNumber := path[0].(float64)
				if !isNumber || step < 0 || int(step) >= len(before) || before[int(step)].Result == nil {
					return nil, false
				}
				return walk(before[int(step)].value, path[1:])
			}
			if path, ok := v["$item"].([]any); ok {
				return walk(item, path)
			}
			if choices, ok := v["$first"].([]any); ok {
				for _, choice := range choices {
					if got, there := resolve(choice, before, item); there {
						return got, true
					}
				}
				return nil, false
			}
		}
		out := make(map[string]any, len(v))
		for key, each := range v {
			got, ok := resolve(each, before, item)
			if !ok {
				return nil, false
			}
			out[key] = got
		}
		return out, true
	case []any:
		out := make([]any, len(v))
		for i, each := range v {
			got, ok := resolve(each, before, item)
			if !ok {
				return nil, false
			}
			out[i] = got
		}
		return out, true
	default:
		return value, true
	}
}

// walk follows a path of names and list positions into a decoded value.
func walk(value any, path []any) (any, bool) {
	for _, key := range path {
		switch k := key.(type) {
		case string:
			object, ok := value.(map[string]any)
			if !ok {
				return nil, false
			}
			if value, ok = object[k]; !ok {
				return nil, false
			}
		case float64:
			list, ok := value.([]any)
			if !ok || k < 0 || int(k) >= len(list) {
				return nil, false
			}
			value = list[int(k)]
		default:
			return nil, false
		}
	}
	return value, value != nil
}
