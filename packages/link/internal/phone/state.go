// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package phone

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/url"
	"os"
	"path/filepath"
	"strings"

	"sumo/link/internal/keys"
)

// State is state.bin (0600): the pairing with one PC, encrypted with the key the app hands over at each start
// (Config.Key; the phone's own key store keeps it). The sync seed is never kept: the pair reply gives it to the
// app once.
type State struct {
	Onion    string `json:"onion"`   // the PC's address, without ".onion"
	Private  string `json:"private"` // the phone's x25519 client key, base32: it never leaves the phone
	Public   string `json:"public"`  // its public half (the PC holds it)
	Token    string `json:"token"`   // the phone's app token (the PC keeps its hash)
	DeviceID string `json:"device_id"`
	Paired   int64  `json:"paired"`  // unix seconds
	LastOK   int64  `json:"last_ok"` // unix seconds: the PC last answered
}

// newSeal makes the cipher that state.bin is written and read with (AES-256-GCM).
func newSeal(key []byte) (cipher.AEAD, error) {
	if len(key) != 32 {
		return nil, errors.New("the state's key is not 32 bytes")
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// writeState writes st: a new nonce, then the sealed JSON.
func writeState(path string, seal cipher.AEAD, st *State) error {
	b, err := json.Marshal(st)
	if err != nil {
		return err
	}
	nonce := make([]byte, seal.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return err
	}
	return writeFile(path, seal.Seal(nonce, nonce, b, nil))
}

// loadState reads state.bin; nil when the phone is not paired.
func loadState(path string, seal cipher.AEAD) (*State, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(b) < seal.NonceSize() {
		return nil, errors.New("cut short")
	}
	if b, err = seal.Open(nil, b[:seal.NonceSize()], b[seal.NonceSize():], nil); err != nil {
		return nil, err
	}
	return parseState(b)
}

// importState takes over the pairing an older Sumo kept as plain JSON: it is sealed into path and the old file is
// removed. An update must never cost a phone its pairing: whoever changes where or how it is kept, keeps this up.
func importState(old, path string, seal cipher.AEAD) (*State, error) {
	b, err := os.ReadFile(old)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	st, err := parseState(b)
	if err != nil { // no pairing in it: nothing to keep
		return nil, errors.Join(err, os.Remove(old))
	}
	if err := writeState(path, seal, st); err != nil {
		return st, err // it works for now, and the old file is there for the next start
	}
	return st, os.Remove(old)
}

func parseState(b []byte) (*State, error) {
	var st State
	if err := json.Unmarshal(b, &st); err != nil {
		return nil, err
	}
	if !validOnion(st.Onion) || st.Token == "" || !keys.ValidPublic(st.Private) {
		return nil, errors.New("incomplete")
	}
	return &st, nil
}

// writeFile writes 0600 through a temporary file and a rename: a killed app never leaves half a file.
func writeFile(path string, b []byte) error {
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// loadSecret reads <dir>/secret, or makes it at the first start: 64 hex characters that the app reads
// and puts in every /link/<secret>/ URL.
func loadSecret(dir string) (string, error) {
	p := filepath.Join(dir, "secret")
	if b, err := os.ReadFile(p); err == nil {
		if s := strings.TrimSpace(string(b)); len(s) == 64 && isHex(s) {
			return s, nil
		}
	}
	s := keys.Token(32)
	return s, writeFile(p, []byte(s))
}

func isHex(s string) bool {
	_, err := hex.DecodeString(s)
	return err == nil && strings.ToLower(s) == s
}

// Code is what the pairing QR holds:
//
//	sumo-link://pair?v=1&onion=<addr>.onion&bk=<one-time x25519 key>&bt=<one-time token>[&seed=<24 words>]
//
// lan and fp (a home-network shortcut) are ignored.
type Code struct {
	Onion string // without ".onion"
	BK    string // the one-time client key, base32
	BT    string // the one-time token
	Seed  string // the sync chain's 24 words, or "" (the browser adds them when it has a chain)
}

// ParseCode checks a scanned QR's text.
func ParseCode(payload string) (Code, error) {
	u, err := url.Parse(strings.TrimSpace(payload))
	if err != nil || u.Scheme != "sumo-link" || u.Host != "pair" {
		return Code{}, errors.New("not a valid SumoLink pairing code")
	}
	q := u.Query()
	if v := q.Get("v"); v != "1" {
		return Code{}, fmt.Errorf("unsupported pairing code version %q. Update Sumo on this phone", v)
	}
	c := Code{
		Onion: strings.ToLower(strings.TrimSuffix(q.Get("onion"), ".onion")),
		BK:    strings.ToUpper(q.Get("bk")),
		BT:    q.Get("bt"),
		Seed:  strings.Join(strings.Fields(q.Get("seed")), " "),
	}
	switch {
	case !validOnion(c.Onion):
		return Code{}, errors.New("the pairing code has no valid onion address")
	case !keys.ValidPublic(c.BK): // the same 32-byte base32 form as a public key
		return Code{}, errors.New("the pairing code has no valid key")
	case len(c.BT) < 32:
		return Code{}, errors.New("the pairing code has no valid token")
	case c.Seed != "" && !validSeed(c.Seed):
		return Code{}, errors.New("the pairing code's sync key is not 24 words")
	}
	return c, nil
}

// validOnion: a v3 onion address without ".onion" (56 base32 characters, lowercase).
func validOnion(s string) bool {
	if len(s) != 56 {
		return false
	}
	for _, c := range s {
		if (c < 'a' || c > 'z') && (c < '2' || c > '7') {
			return false
		}
	}
	return true
}

// validSeed: 24 lowercase words (BIP39's alphabet); the browser checks the rest.
func validSeed(seed string) bool {
	words := strings.Fields(seed)
	if len(words) != 24 {
		return false
	}
	for _, w := range words {
		if len(w) > 8 {
			return false
		}
		for _, c := range w {
			if c < 'a' || c > 'z' {
				return false
			}
		}
	}
	return true
}
