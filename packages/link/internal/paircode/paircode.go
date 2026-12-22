// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package paircode is pairing by a typed code, for a device with no camera. The computer shows a
// 12-character code for a pairing it started (the same one its QR code starts). Both sides run the code
// through Argon2id and get the same three things: the key of a temporary onion address, the client key
// that may read it, and the token of its one page. The computer serves the pairing's text (the QR's)
// there once, then takes the address down. The text then pairs as a scanned QR does. Nothing of ours
// in between, and the lasting keys are never shown or typed.
package paircode

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha3"
	"crypto/sha512"
	"encoding/base32"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"strings"
	"sync"
	"time"

	"golang.org/x/crypto/argon2"

	"sumo/link/internal/keys"
)

// Alphabet has no look-alikes: no 0 or O, no 1, I or L, no U or V.
const Alphabet = "23456789ABCDEFGHJKMNPQRSTWXYZ"

// Length is the code's length without its dashes: 29^12, about 2^58 codes.
const Length = 12

// Argon2id's cost: about a second on a phone. A guess costs the same, and the address lives 10 minutes.
const (
	argonTime    = 3
	argonMemory  = 64 * 1024 // KiB
	argonThreads = 4
	argonSalt    = "sumo-link pairing code v1"
)

// Path is the one page of a code's address.
const Path = "/link/code"

var (
	// ErrBadCode: the typed text is not a code.
	ErrBadCode = errors.New("a code has 12 letters and numbers, like K7QM-2XPD-9RTA")
	// ErrNotFound: no computer serves this code (wrong, already used or expired).
	ErrNotFound = errors.New("no computer answers this code. Check it, or show a new code on the computer (a code works once, for 10 minutes)")
)

// New makes a random code, formatted for showing (K7QM-2XPD-9RTA).
func New() string {
	b := make([]byte, Length)
	n := big.NewInt(int64(len(Alphabet)))
	for i := range b {
		v, err := rand.Int(rand.Reader, n)
		if err != nil {
			panic(err) // the system's random source failed: nothing safe to do
		}
		b[i] = Alphabet[v.Int64()]
	}
	return Format(string(b))
}

// Format puts the dashes in a normalized code.
func Format(code string) string {
	if len(code) != Length {
		return code
	}
	return code[:4] + "-" + code[4:8] + "-" + code[8:]
}

// Normalize reads a typed code: with or without dashes and spaces, in any case. It returns the 12
// characters, or ErrBadCode.
func Normalize(typed string) (string, error) {
	var b strings.Builder
	for _, r := range strings.ToUpper(typed) {
		switch {
		case r == '-' || r == ' ' || r == '\t':
		case r < 128 && strings.ContainsRune(Alphabet, r):
			b.WriteRune(r)
		default:
			return "", ErrBadCode
		}
	}
	if b.Len() != Length {
		return "", ErrBadCode
	}
	return b.String(), nil
}

// Keys is what both sides derive from a code.
type Keys struct {
	OnionKey  string      // "ED25519-V3:<base64>": ADD_ONION's key for the temporary address
	OnionID   string      // the address without ".onion"
	Client    keys.X25519 // the only client key that can read the address
	PageToken string      // the bearer token of its one page
}

var onionB32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// Derive runs a normalized code through Argon2id (slow by design).
func Derive(code string) (Keys, error) {
	if c, err := Normalize(code); err != nil || c != code {
		return Keys{}, ErrBadCode
	}
	out := argon2.IDKey([]byte(code), []byte(argonSalt), argonTime, argonMemory, argonThreads, 96)
	seed, clientRaw, page := out[:32], out[32:64], out[64:]

	// Tor's v3 onion key is the expanded ed25519 key: SHA-512 of the seed, the scalar clamped.
	h := sha512.Sum512(seed)
	h[0] &= 248
	h[31] &= 127
	h[31] |= 64
	pub := ed25519.NewKeyFromSeed(seed).Public().(ed25519.PublicKey)
	client, err := keys.X25519FromBytes(clientRaw)
	if err != nil {
		return Keys{}, err
	}
	return Keys{
		OnionKey:  "ED25519-V3:" + base64.StdEncoding.EncodeToString(h[:]),
		OnionID:   OnionID(pub),
		Client:    client,
		PageToken: base64.RawURLEncoding.EncodeToString(page),
	}, nil
}

// OnionID is a v3 onion address (without ".onion") of an ed25519 public key (rend-spec-v3 §6).
func OnionID(pub ed25519.PublicKey) string {
	const version = 3
	sum := sha3.New256()
	sum.Write([]byte(".onion checksum"))
	sum.Write(pub)
	sum.Write([]byte{version})
	check := sum.Sum(nil)
	raw := append(append(append([]byte{}, pub...), check[:2]...), version)
	return strings.ToLower(onionB32.EncodeToString(raw))
}

// --- the computer's side ----------------------------------------------------------------------------

// Page serves one pairing text to the holder of the code's page token, once. done runs once: after the
// text left (served true), or after three wrong tokens (served false). The caller then takes the
// address down.
type Page struct {
	tokenHash string
	text      string
	done      func(served bool)

	mu     sync.Mutex
	served bool
	fails  int
	ended  bool
}

// NewPage makes the page of a code's address.
func NewPage(k Keys, text string, done func(served bool)) *Page {
	return &Page{tokenHash: keys.Hash(k.PageToken), text: text, done: done}
}

func (p *Page) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet || r.URL.Path != Path {
		http.NotFound(w, r)
		return
	}
	tok, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	p.mu.Lock()
	switch {
	case p.ended:
		p.mu.Unlock()
		http.Error(w, "gone", http.StatusGone)
		return
	case !keys.SameHash(tok, p.tokenHash):
		p.fails++
		end := p.fails >= 3
		if end {
			p.ended = true
		}
		p.mu.Unlock()
		http.Error(w, "unauthorized", http.StatusUnauthorized)
		if end {
			p.done(false)
		}
		return
	}
	p.ended, p.served = true, true
	text := p.text
	p.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(w).Encode(map[string]string{"text": text})
	p.done(true)
}

// --- the reading side -------------------------------------------------------------------------------

// Tor is what Fetch needs of the reading side's tor: the code's client key in and out again.
type Tor interface {
	ClientAuthAdd(serviceID, privBase64 string) error
	ClientAuthRemove(serviceID string) error
}

// Fetch reads the text a computer serves for k, through dial (tor's SOCKS port). It looks for the
// address for lookFor (a fresh one takes its first seconds to be published; a wrong code has none), then
// gives ErrNotFound. The client key is added for each try (a restarted tor has none) and removed after.
func Fetch(ctx context.Context, k Keys, t func() (Tor, error), dial func(context.Context, string) (net.Conn, error),
	lookFor time.Duration) (string, error) {
	priv, err := keys.PrivateBase64(k.Client.Private)
	if err != nil {
		return "", err
	}
	added := Tor(nil)
	defer func() {
		if added != nil {
			_ = added.ClientAuthRemove(k.OnionID)
		}
	}()
	client := &http.Client{Transport: &http.Transport{
		DialContext:       func(ctx context.Context, _, addr string) (net.Conn, error) { return dial(ctx, addr) },
		DisableKeepAlives: true,
	}}
	ctx, cancel := context.WithTimeout(ctx, lookFor)
	defer cancel()
	for {
		if tt, err := t(); err == nil && tt.ClientAuthAdd(k.OnionID, priv) == nil {
			added = tt
		}
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+k.OnionID+".onion"+Path, nil)
		if err != nil {
			return "", err
		}
		req.Header.Set("Authorization", "Bearer "+k.PageToken)
		resp, err := client.Do(req)
		if err == nil {
			defer resp.Body.Close()
			if resp.StatusCode != http.StatusOK {
				return "", ErrNotFound // used (410) or refused: the same to the person
			}
			var out struct {
				Text string `json:"text"`
			}
			if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<10)).Decode(&out); err != nil || out.Text == "" {
				return "", fmt.Errorf("the computer's answer was not a pairing")
			}
			return out.Text, nil
		}
		select {
		case <-ctx.Done():
			return "", ErrNotFound
		case <-time.After(3 * time.Second):
		}
	}
}
