// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: MPL-2.0

package datastore

// Unique, increasing mtimes (Sumo, README.md). A client's progress token is the
// newest mtime it was given, and the next GetUpdates asks for "mtime > token";
// items that share the token's millisecond but fell past the batch limit would
// never be sent. On DynamoDB each write took milliseconds, so this was rare;
// on a local SQLite file a commit of many items writes them all in the same
// millisecond. sumo-link is the store's only writer, so one process-wide clock
// that never repeats a value is enough. NewSQLite raises its floor to the
// store's newest mtime, so a clock set back does not repeat old values either.

import (
	"sync/atomic"
	"time"
)

var lastMillis atomic.Int64

// NowMillis is the current time in Unix milliseconds, but always later than
// every value it returned before.
func NowMillis() int64 {
	for {
		last := lastMillis.Load()
		now := time.Now().UnixMilli()
		if now <= last {
			now = last + 1
		}
		if lastMillis.CompareAndSwap(last, now) {
			return now
		}
	}
}

// raiseMillisFloor makes NowMillis return values above v.
func raiseMillisFloor(v int64) {
	for {
		last := lastMillis.Load()
		if v <= last || lastMillis.CompareAndSwap(last, v) {
			return
		}
	}
}
