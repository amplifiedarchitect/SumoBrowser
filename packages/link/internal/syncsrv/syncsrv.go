// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package syncsrv is Sumo Link's sync server: go-sync on SQLite
// (third_party/gosync) for the one chain this PC's Sumo set up, plus
// /v2/notify, a long poll that returns as soon as another device of the chain
// commits. Every item is end-to-end encrypted by the browsers
// before it is sent; the store holds encrypted blobs, item IDs and times.
//
// Routes (mounted at /v2 on the desktop's localhost listener, and behind the
// device token at /s/<token>/v2 on the phone listener):
//
//	POST /v2/command/                      go-sync (GetUpdates, Commit, ClearServerData)
//	GET  /v2/notify?since=N&guid=G&wait=S  {"seq": N, "changed": bool}
//
// Both need go-sync's token (Authorization: Bearer, the chain's key signs a
// time) for the chain set with SetChain; any other chain is refused.
package syncsrv

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog"
	zlog "github.com/rs/zerolog/log"

	"sumo/link/third_party/gosync/cache"
	"sumo/link/third_party/gosync/controller"
	"sumo/link/third_party/gosync/datastore"
	gsmw "sumo/link/third_party/gosync/middleware"
	gsctx "sumo/link/third_party/gosync/synccontext"
)

// Server is the sync server over one SQLite file.
type Server struct {
	db      *datastore.SQLite
	cache   *cache.Cache
	notify  *notifier
	chain   func() string // the allowed chain (state.json's sync_chain)
	handler http.Handler

	mu        sync.Mutex
	lastPurge time.Time
}

// SetLogOutput sends go-sync's log lines (warnings and errors) to w: sumo-link
// has no console.
func SetLogOutput(w io.Writer) {
	zlog.Logger = zerolog.New(w).Level(zerolog.WarnLevel).With().Timestamp().Logger()
}

// Open opens (or creates) the store at path. chain returns the one chain this
// server serves ("" until the browser sets it: everything is refused).
func Open(path string, chain func() string) (*Server, error) {
	db, err := datastore.NewSQLite(path)
	if err != nil {
		return nil, err
	}
	c := cache.NewCache(cache.NewMemoryClient())
	s := &Server{db: db, cache: c, notify: newNotifier(), chain: chain}

	r := chi.NewRouter()
	r.Use(gsmw.CommonResponseHeaders)
	r.Use(s.withStore)
	r.Use(gsmw.Auth)
	r.Use(s.onlyTheChain)
	r.With(gsmw.DisabledChain).Method(http.MethodPost, "/v2/command/",
		controller.Command(s.cache, s.db, s.notify.commit))
	r.Get("/v2/notify", s.handleNotify)
	s.handler = r
	return s, nil
}

// Close closes the store.
func (s *Server) Close() error { return s.db.Close() }

// ServeHTTP serves /v2/... (the caller strips any prefix before /v2).
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) { s.handler.ServeHTTP(w, r) }

// withStore puts the store in the request's context, where go-sync's
// middleware reads it (its server set it as the base context).
func (s *Server) withStore(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := context.WithValue(r.Context(), gsctx.ContextKeyDatastore, datastore.Datastore(s.db))
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

// onlyTheChain refuses every chain but the one set (go-sync would make a new
// chain for any key: on the user's own PC there is exactly one).
func (s *Server) onlyTheChain(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		id, _ := r.Context().Value(gsctx.ContextKeyClientID).(string)
		want := s.chain()
		if want == "" || !strings.EqualFold(id, want) {
			http.Error(w, "not this computer's sync chain", http.StatusForbidden)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// ClearChain deletes everything stored for a chain ("Remove and reset
// encryption": the devices upload again under the new seed).
func (s *Server) ClearChain(ctx context.Context, chainID string) error {
	if chainID == "" {
		return nil
	}
	items, err := s.db.ClearServerData(ctx, chainID)
	if err != nil {
		return fmt.Errorf("clear sync chain: %w", err)
	}
	var keys []string
	for _, it := range items {
		if it.DataType != nil {
			keys = append(keys, s.cache.GetTypeMtimeKey(chainID, *it.DataType))
		}
	}
	if len(keys) > 0 {
		_ = s.cache.Del(ctx, keys...)
	}
	s.notify.commit(chainID, "") // every device fetches again (and finds nothing)
	return nil
}

// Sweep deletes expired history (hourly; DynamoDB's TTL did it upstream).
func (s *Server) Sweep(now time.Time) {
	s.mu.Lock()
	due := now.Sub(s.lastPurge) >= time.Hour
	if due {
		s.lastPurge = now
	}
	s.mu.Unlock()
	if due {
		if _, err := s.db.PurgeExpired(context.Background(), now); err != nil {
			zlog.Warn().Err(err).Msg("purge expired sync items")
		}
	}
}

// handleNotify is the long poll: since is the seq the client last saw, guid
// its own cache GUID (its own commits do not wake it), wait the most seconds
// to hold the request (default 30, at most 55).
func (s *Server) handleNotify(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	chainID, _ := r.Context().Value(gsctx.ContextKeyClientID).(string)
	since, err := strconv.ParseInt(q.Get("since"), 10, 64)
	haveSince := err == nil
	wait := 30 * time.Second
	if v, err := strconv.Atoi(q.Get("wait")); err == nil && v >= 0 {
		wait = min(time.Duration(v)*time.Second, 55*time.Second)
	}
	seq, changed := s.notify.wait(r.Context(), strings.ToLower(chainID), q.Get("guid"), since, haveSince, wait)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprintf(w, `{"seq":%d,"changed":%t}`+"\n", seq, changed)
}

// --- notifier -------------------------------------------------------------

const ringSize = 64

type commitRec struct {
	seq  int64
	guid string
}

type chainState struct {
	seq  int64
	ring []commitRec // the last ringSize commits, oldest first
	wake chan struct{}
}

// notifier counts each chain's commits. Its numbers start at the time the
// process started (ms), so a seq from before a restart is always older and
// reads as "changed".
type notifier struct {
	mu     sync.Mutex
	base   int64
	chains map[string]*chainState
}

func newNotifier() *notifier {
	return &notifier{base: time.Now().UnixMilli(), chains: map[string]*chainState{}}
}

func (n *notifier) get(chainID string) *chainState {
	c := n.chains[chainID]
	if c == nil {
		c = &chainState{seq: n.base, wake: make(chan struct{})}
		n.chains[chainID] = c
	}
	return c
}

func (n *notifier) commit(chainID, guid string) {
	n.mu.Lock()
	defer n.mu.Unlock()
	c := n.get(strings.ToLower(chainID))
	c.seq++
	c.ring = append(c.ring, commitRec{seq: c.seq, guid: guid})
	if len(c.ring) > ringSize {
		c.ring = c.ring[len(c.ring)-ringSize:]
	}
	close(c.wake)
	c.wake = make(chan struct{})
}

// changedSince: has anyone but guid committed after since? Called with mu held.
func (c *chainState) changedSince(since int64, guid string) bool {
	if since >= c.seq {
		return false
	}
	if len(c.ring) == 0 || since < c.ring[0].seq-1 {
		return true // older than what is remembered: refresh to be safe
	}
	for _, rec := range c.ring {
		if rec.seq > since && (guid == "" || rec.guid != guid) {
			return true
		}
	}
	return false
}

func (n *notifier) wait(ctx context.Context, chainID, guid string, since int64, haveSince bool,
	d time.Duration) (int64, bool) {
	timer := time.NewTimer(d)
	defer timer.Stop()
	for {
		n.mu.Lock()
		c := n.get(chainID)
		seq, changed, wake := c.seq, haveSince && c.changedSince(since, guid), c.wake
		n.mu.Unlock()
		if changed || !haveSince {
			return seq, changed
		}
		select {
		case <-wake:
			continue // re-check: it may have been this client's own commit
		case <-timer.C:
			return seq, false
		case <-ctx.Done():
			return seq, false
		}
	}
}
