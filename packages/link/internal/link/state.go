// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package link

import (
	"encoding/json"
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"time"
)

// Device is a paired phone. Its private key and token never reach the PC:
// the PC keeps the public key and a hash of the token.
type Device struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	ClientPub string    `json:"client_pub"`
	TokenHash string    `json:"token_hash"`
	Created   time.Time `json:"created"`
	Rotated   time.Time `json:"rotated"`
	LastSeen  time.Time `json:"last_seen,omitempty"`
	// A rotation in progress: both keys are accepted until the phone uses the
	// new one.
	NextClientPub string `json:"next_client_pub,omitempty"`
	NextTokenHash string `json:"next_token_hash,omitempty"`
	Kind          string `json:"kind,omitempty"` // "phone", "computer" or "" (from before kinds): computer.go
	Sync          string `json:"sync,omitempty"` // a computer's sync: "", "asked" or "approved"
}

// Pairing is a one-time bootstrap key from a QR code: unused, unexpired.
type Pairing struct {
	ID        string    `json:"id"`
	ClientPub string    `json:"client_pub"`
	TokenHash string    `json:"token_hash"`
	Expires   time.Time `json:"expires"`
	Kind      string    `json:"kind,omitempty"` // what the person here said it is for
}

// State is what survives a restart (state.json in the data folder).
type State struct {
	OnionKey     string    `json:"onion_key,omitempty"` // "ED25519-V3:<base64>": the address never changes
	OnionID      string    `json:"onion_id,omitempty"`
	PrevOnionKey string    `json:"prev_onion_key,omitempty"` // after "Reset link address", for OldAddressFor
	PrevOnionID  string    `json:"prev_onion_id,omitempty"`
	PrevUntil    time.Time `json:"prev_until,omitempty"`
	AITarget     string    `json:"ai_target,omitempty"`
	AgentTarget  string    `json:"agent_target,omitempty"` // the PC's agent server: the phone's assistant
	SyncChain    string    `json:"sync_chain,omitempty"`   // the chain's public key (hex): not a secret
	// SyncSeed is the chain's seed (24 words; a secret, as OnionKey): this PC's
	// other profiles join with it, and after "Remove and reset encryption" the
	// devices still on the old chain move with it.
	SyncSeed string `json:"sync_seed,omitempty"`
	// While this computer is linked to another one (linked.go): LinkSync is where its sync with that one
	// stands ("", "asking", "asked", "on"); LinkSeed (a secret, as SyncSeed) and LinkChain are that one's,
	// only while on; LinkSyncEnd: the other one must still hear that sync ended here; LinkLeave is the
	// chain this computer's profiles leave.
	LinkSync    string `json:"link_sync,omitempty"`
	LinkSyncEnd bool   `json:"link_sync_end,omitempty"`
	LinkSeed    string `json:"link_seed,omitempty"`
	LinkChain   string `json:"link_chain,omitempty"`
	LinkLeave   string `json:"link_leave,omitempty"`
	// LinkNames are the names given here to the computers this one is linked to, by their numbers.
	LinkNames map[int]string `json:"link_names,omitempty"`
	Devices   []*Device      `json:"devices"`
	Pairings  []*Pairing     `json:"pairings"`
}

func loadState(path string) (*State, error) {
	b, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return &State{}, nil
	}
	if err != nil {
		return nil, err
	}
	var s State
	if err := json.Unmarshal(b, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

// saveFile writes atomically: a temporary file, then a rename over the old one.
func saveFile(path string, v any) error {
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, filepath.Clean(path))
}

func (s *State) device(id string) *Device {
	for _, d := range s.Devices {
		if d.ID == id {
			return d
		}
	}
	return nil
}
