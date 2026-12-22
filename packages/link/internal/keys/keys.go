// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package keys makes the keys Sumo Link hands out: x25519 pairs for Tor's
// onion-service client authorization, and random tokens.
package keys

import (
	"crypto/ecdh"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/base64"
	"encoding/hex"
	"fmt"
	"strings"
)

// b32 is Tor's encoding for client-auth keys: RFC 4648 base32, no padding.
var b32 = base32.StdEncoding.WithPadding(base32.NoPadding)

// X25519 is a client-auth key pair, both halves base32 as tor writes them.
type X25519 struct {
	Private string // 52 chars; the phone's ClientOnionAuthDir (or the QR's bootstrap key)
	Public  string // 52 chars; ADD_ONION ClientAuthV3=
}

// NewX25519 makes a fresh client-auth key pair.
func NewX25519() (X25519, error) {
	k, err := ecdh.X25519().GenerateKey(rand.Reader)
	if err != nil {
		return X25519{}, err
	}
	return X25519{Private: b32.EncodeToString(k.Bytes()), Public: b32.EncodeToString(k.PublicKey().Bytes())}, nil
}

// X25519FromBytes makes the client-auth key pair whose private half is raw (32 bytes): a key both sides
// derive from the same secret (a typed pairing code).
func X25519FromBytes(raw []byte) (X25519, error) {
	k, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		return X25519{}, err
	}
	return X25519{Private: b32.EncodeToString(k.Bytes()), Public: b32.EncodeToString(k.PublicKey().Bytes())}, nil
}

// PublicFromPrivate derives the public half of a base32 private key.
func PublicFromPrivate(priv string) (string, error) {
	raw, err := DecodeKey(priv)
	if err != nil {
		return "", err
	}
	k, err := ecdh.X25519().NewPrivateKey(raw)
	if err != nil {
		return "", err
	}
	return b32.EncodeToString(k.PublicKey().Bytes()), nil
}

// DecodeKey reads a 32-byte base32 key (upper or lower case).
func DecodeKey(s string) ([]byte, error) {
	raw, err := b32.DecodeString(strings.ToUpper(strings.TrimSpace(s)))
	if err != nil {
		return nil, fmt.Errorf("key: %w", err)
	}
	if len(raw) != 32 {
		return nil, fmt.Errorf("key: %d bytes, want 32", len(raw))
	}
	return raw, nil
}

// ValidPublic reports whether s is a well-formed base32 x25519 key.
func ValidPublic(s string) bool {
	_, err := DecodeKey(s)
	return err == nil
}

// CanonicalPublic is s re-encoded from its 32 bytes: upper case, no padding,
// nothing around it. Keep this form, never what a phone sent: DecodeKey
// forgives spaces and line breaks around a key, and a key that kept them
// would carry them into tor's control port.
func CanonicalPublic(s string) (string, error) {
	raw, err := DecodeKey(s)
	if err != nil {
		return "", err
	}
	return b32.EncodeToString(raw), nil
}

// PrivateBase64 converts a base32 private key to the base64 blob tor's
// ONION_CLIENT_AUTH_ADD command takes.
func PrivateBase64(priv string) (string, error) {
	raw, err := DecodeKey(priv)
	if err != nil {
		return "", err
	}
	return base64.StdEncoding.EncodeToString(raw), nil
}

// Token returns n random bytes as hex.
func Token(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err) // the system's random source failed: nothing safe to do
	}
	return hex.EncodeToString(b)
}

// Hash is how a token is stored: sha256, hex.
func Hash(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

// SameHash compares a token with a stored hash in constant time.
func SameHash(token, hash string) bool {
	if token == "" || hash == "" {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(Hash(token)), []byte(hash)) == 1
}
