// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"

	"sumo/link/internal/link"
	"sumo/link/internal/phone"
)

// linkHalf is the phone helper as this computer's half that pairs with another computer (link.LinkHalf).
// It never lends this computer's browser.
type linkHalf struct{ *phone.Helper }

func newLink(torExe string) func(dir string, key []byte) (link.LinkHalf, error) {
	return func(dir string, key []byte) (link.LinkHalf, error) {
		h, err := phone.New(phone.Config{Dir: dir, Key: key, TorExe: torExe, NoBrowser: true})
		if err != nil {
			return nil, err
		}
		return linkHalf{h}, nil
	}
}

func (l linkHalf) Status() link.LinkStatus {
	s := l.Helper.Status()
	return link.LinkStatus{Paired: s.Paired, Reachable: s.Reachable, TorProgress: s.TorProgress, Error: s.Error,
		SyncChain: s.SyncChain}
}

func (l linkHalf) Pair(ctx context.Context, text, name string) (string, int, error) {
	_, seed, code, err := l.Helper.Pair(ctx, text, name)
	return seed, code, err
}
