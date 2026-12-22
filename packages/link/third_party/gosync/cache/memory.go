// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: MPL-2.0

package cache

// In-memory in place of go-sync's Redis (Sumo, README.md): one user's chain on
// the user's own PC needs no shared cache. Same semantics as the Redis client:
// a missing key reads "", Incr/Decr start from 0, ttl 0 means no expiry.

import (
	"context"
	"strconv"
	"sync"
	"time"
)

// RedisClient is the cache's store (upstream's interface over Redis, kept).
type RedisClient interface {
	Set(ctx context.Context, key string, val string, ttl time.Duration) error
	Incr(ctx context.Context, key string, subtract bool) (int, error)
	Get(ctx context.Context, key string, deleteAfterGet bool) (string, error)
	Del(ctx context.Context, keys ...string) error
	FlushAll(ctx context.Context) error
}

type memoryItem struct {
	val     string
	expires time.Time // zero: never
}

type memoryClient struct {
	mu    sync.Mutex
	items map[string]memoryItem
	now   func() time.Time
}

// NewMemoryClient returns an in-memory RedisClient.
func NewMemoryClient() RedisClient {
	return &memoryClient{items: map[string]memoryItem{}, now: time.Now}
}

// get returns a live item; expired ones are dropped. Called with mu held.
func (m *memoryClient) get(key string) (memoryItem, bool) {
	it, ok := m.items[key]
	if ok && !it.expires.IsZero() && !m.now().Before(it.expires) {
		delete(m.items, key)
		return memoryItem{}, false
	}
	return it, ok
}

func (m *memoryClient) Set(_ context.Context, key string, val string, ttl time.Duration) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	it := memoryItem{val: val}
	if ttl > 0 {
		it.expires = m.now().Add(ttl)
	}
	m.items[key] = it
	if len(m.items) > 4096 { // a handful of keys per data type: sweep the expired now and then
		for k := range m.items {
			m.get(k)
		}
	}
	return nil
}

func (m *memoryClient) Incr(_ context.Context, key string, subtract bool) (int, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	it, _ := m.get(key)
	n := 0
	if it.val != "" {
		v, err := strconv.Atoi(it.val)
		if err != nil {
			return 0, err
		}
		n = v
	}
	if subtract {
		n--
	} else {
		n++
	}
	it.val = strconv.Itoa(n) // Redis INCR keeps the key's TTL
	m.items[key] = it
	return n, nil
}

func (m *memoryClient) Get(_ context.Context, key string, deleteAfterGet bool) (string, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	it, ok := m.get(key)
	if !ok {
		return "", nil
	}
	if deleteAfterGet {
		delete(m.items, key)
	}
	return it.val, nil
}

func (m *memoryClient) Del(_ context.Context, keys ...string) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	for _, k := range keys {
		delete(m.items, k)
	}
	return nil
}

func (m *memoryClient) FlushAll(_ context.Context) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.items = map[string]memoryItem{}
	return nil
}
