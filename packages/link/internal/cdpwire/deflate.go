// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package cdpwire is what both ends of a phone's browser stream share: the
// stream's compression. A look at a store page is a 500 KB tree of text that
// packs to about 30 KB, and over Tor the size is what the wait is made of
// (measured: 5-6 s for that tree against 1-2.6 s for a small answer).
package cdpwire

import (
	"compress/flate"
	"io"
	"sync"
)

// EncodingHeader is how the two ends agree: the phone asks for Deflate on the
// stream's upgrade request, a PC that knows it says so on its answer, and
// from there both directions are one deflate stream each. An end that does
// not know the header leaves it out, and the stream stays as it was.
const (
	EncodingHeader = "Sumo-Cdp-Encoding"
	Deflate        = "deflate"
)

// Deflated packs what is written to rwc and unpacks what is read from it.
// Every Write is flushed, so a message never waits in the packer for more.
func Deflated(rwc io.ReadWriteCloser) io.ReadWriteCloser {
	w, _ := flate.NewWriter(rwc, flate.DefaultCompression) // the level is valid
	return &deflated{rwc: rwc, r: flate.NewReader(rwc), w: w}
}

type deflated struct {
	rwc io.ReadWriteCloser
	r   io.ReadCloser
	mu  sync.Mutex // one Write at a time: a flate.Writer is not safe for two
	w   *flate.Writer
}

func (d *deflated) Read(p []byte) (int, error) { return d.r.Read(p) }

func (d *deflated) Write(p []byte) (int, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	n, err := d.w.Write(p)
	if err != nil {
		return n, err
	}
	return n, d.w.Flush()
}

func (d *deflated) Close() error { return d.rwc.Close() }
