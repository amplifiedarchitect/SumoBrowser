// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

package main

import (
	"context"
	"errors"

	"sumo/link/internal/link"
	"sumo/link/internal/phone"
)

// linkGroup is the phone's group of links as this computer's (link.LinkGroup). It never lends this computer's browser.
type linkGroup struct{ *phone.Group }

// linkHalf is one of them (link.LinkHalf).
type linkHalf struct{ *phone.Helper }

func newLinks(torExe string) func(dir string, key []byte) link.LinkGroup {
	return func(dir string, key []byte) link.LinkGroup {
		return linkGroup{phone.NewGroup(phone.Config{Dir: dir, Key: key, TorExe: torExe, NoBrowser: true, Kind: "computer"})}
	}
}

func (g linkGroup) Open(n int) (link.LinkHalf, error) {
	if _, err := g.Group.Open(n, 0); err != nil {
		return nil, err
	}
	return linkHalf{g.Link(n)}, nil
}

func (l linkHalf) Status() link.LinkStatus {
	s := l.Helper.Status()
	return link.LinkStatus{Paired: s.Paired, Reachable: s.Reachable, TorProgress: s.TorProgress, Error: s.Error}
}

// Pair drops a sync seed the text may carry (an older Sumo puts one in): it comes only with the approval.
func (l linkHalf) Pair(ctx context.Context, text, name string) (int, error) {
	_, _, code, err := l.Helper.Pair(ctx, text, name)
	if errors.Is(err, phone.ErrSamePC) {
		err = errors.New("this computer is already linked to that one")
	}
	return code, err
}
