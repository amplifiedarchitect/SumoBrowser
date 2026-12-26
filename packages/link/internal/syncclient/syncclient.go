// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: AGPL-3.0-or-later

// Package syncclient is a minimal sync client for tests (syncsrv's unit tests
// and linktest over the onion): go-sync's token, a commit, GetUpdates and the
// /v2/notify long poll. Browsers use Chromium's own sync engine instead.
package syncclient

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"google.golang.org/protobuf/proto"

	"sumo/link/third_party/gosync/schema/protobuf/sync_pb"
)

// BookmarkType is the bookmark data type ID (EntitySpecifics field number).
const BookmarkType = 32904

// Client talks to one sync server as one device of one chain.
type Client struct {
	HTTP *http.Client
	Base string // ".../v2" (no trailing slash)
	Key  ed25519.PrivateKey
	GUID string // this device's cache GUID
	// UserAgent as the browser's sync sends it, which names the system; empty: a phone's.
	UserAgent string
}

// ChainID is the chain's client ID: the public key in hex.
func (c *Client) ChainID() string { return hex.EncodeToString(c.Key.Public().(ed25519.PublicKey)) }

// Token is go-sync's access token: the chain's key signs the time.
func (c *Client) Token() string {
	ts := []byte(strconv.FormatInt(time.Now().UnixMilli(), 10))
	sig := ed25519.Sign(c.Key, ts)
	raw := hex.EncodeToString(ts) + "|" + hex.EncodeToString(sig) + "|" + c.ChainID()
	return base64.URLEncoding.EncodeToString([]byte(raw))
}

func (c *Client) do(ctx context.Context, method, path string, body []byte) (int, []byte, error) {
	req, err := http.NewRequestWithContext(ctx, method, c.Base+path, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Authorization", "Bearer "+c.Token())
	ua := c.UserAgent
	if ua == "" {
		ua = "Chrome ANDROID-PHONE 160.0.0.0 (linktest)"
	}
	req.Header.Set("User-Agent", ua)
	if body != nil {
		req.Header.Set("Content-Type", "application/octet-stream")
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	b, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	return resp.StatusCode, b, err
}

// Message sends one ClientToServerMessage to /command/.
func (c *Client) Message(ctx context.Context, msg *sync_pb.ClientToServerMessage) (*sync_pb.ClientToServerResponse, int, error) {
	body, err := proto.Marshal(msg)
	if err != nil {
		return nil, 0, err
	}
	code, b, err := c.do(ctx, http.MethodPost, "/command/", body)
	if err != nil || code != http.StatusOK {
		return nil, code, err
	}
	rsp := &sync_pb.ClientToServerResponse{}
	return rsp, code, proto.Unmarshal(b, rsp)
}

// CommitBookmark commits one new bookmark entity whose specifics carry blob
// (a browser sends them encrypted; the server never reads them).
func (c *Client) CommitBookmark(ctx context.Context, id string, blob []byte) (*sync_pb.ClientToServerResponse, int, error) {
	contents := sync_pb.ClientToServerMessage_COMMIT
	name := id
	ver := int64(0)
	f := false
	spec := &sync_pb.EntitySpecifics{
		SpecificsVariant: &sync_pb.EntitySpecifics_Bookmark{Bookmark: &sync_pb.BookmarkSpecifics{}},
		Encrypted:        &sync_pb.EncryptedData{KeyName: proto.String("sumo-test"), Blob: proto.String(string(blob))},
	}
	return c.Message(ctx, &sync_pb.ClientToServerMessage{
		Share:           proto.String(""),
		MessageContents: &contents,
		Commit: &sync_pb.CommitMessage{
			CacheGuid: proto.String(c.GUID),
			Entries: []*sync_pb.SyncEntity{{
				IdString: &id, Name: &name, Version: &ver, Deleted: &f, Folder: &f, Specifics: spec,
			}},
		},
	})
}

// Bookmarks returns the bookmark entities changed after token (0: all) and
// the new token.
func (c *Client) Bookmarks(ctx context.Context, token int64) ([]*sync_pb.SyncEntity, int64, int, error) {
	contents := sync_pb.ClientToServerMessage_GET_UPDATES
	origin := sync_pb.SyncEnums_GU_TRIGGER
	tok := make([]byte, binary.MaxVarintLen64)
	binary.PutVarint(tok, token)
	typ := int32(BookmarkType)
	t := true
	rsp, code, err := c.Message(ctx, &sync_pb.ClientToServerMessage{
		Share:           proto.String(""),
		MessageContents: &contents,
		GetUpdates: &sync_pb.GetUpdatesMessage{
			FetchFolders:       &t,
			GetUpdatesOrigin:   &origin,
			FromProgressMarker: []*sync_pb.DataTypeProgressMarker{{DataTypeId: &typ, Token: tok}},
		},
	})
	if err != nil || rsp == nil {
		return nil, 0, code, err
	}
	gu := rsp.GetGetUpdates()
	next := token
	for _, m := range gu.GetNewProgressMarker() {
		if m.GetDataTypeId() == typ {
			if v, n := binary.Varint(m.GetToken()); n > 0 {
				next = v
			}
		}
	}
	return gu.GetEntries(), next, code, nil
}

// Notify is one /v2/notify long poll. since < 0 asks for the current seq.
type Notify struct {
	Seq     int64 `json:"seq"`
	Changed bool  `json:"changed"`
}

// Notify waits up to wait for another device's commit after since.
func (c *Client) Notify(ctx context.Context, since int64, wait time.Duration) (Notify, int, error) {
	q := url.Values{"guid": {c.GUID}, "wait": {strconv.Itoa(int(wait / time.Second))}}
	if since >= 0 {
		q.Set("since", strconv.FormatInt(since, 10))
	}
	code, b, err := c.do(ctx, http.MethodGet, "/notify?"+q.Encode(), nil)
	var n Notify
	if err != nil || code != http.StatusOK {
		return n, code, err
	}
	if err := json.Unmarshal(b, &n); err != nil {
		return n, code, fmt.Errorf("notify: %w (%s)", err, b)
	}
	return n, code, nil
}
