// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: MPL-2.0

package datastore

// SQLite in place of go-sync's DynamoDB (Sumo, README.md): one table keyed
// (ClientID, ID), as upstream's single DynamoDB table, holding the same four
// kinds of item: sync entities, unique-tag items ("Client#"/"Server#" + tag),
// the disabled-chain marker and the item-count row (ID = ClientID). Each method
// keeps the DynamoDB version's conditions and results, so upstream's tests are
// the spec. One connection: writes are serialised, and a transaction stands in
// for TransactWriteItems.

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"sync"
	"time"

	_ "modernc.org/sqlite" // pure Go, no cgo
)

// Kinds of row (DynamoDB told them apart by which attributes an item had).
const (
	kindEntity = 0
	kindTag    = 1
	kindMarker = 2
	kindCounts = 3
)

// ErrConditionFailed is returned where DynamoDB failed a write condition (an
// item that must not exist does, or the version does not match).
var ErrConditionFailed = errors.New("datastore: write condition failed")

const schema = `
CREATE TABLE IF NOT EXISTS items (
	ClientID TEXT NOT NULL,
	ID TEXT NOT NULL,
	Kind INTEGER NOT NULL,
	ParentID TEXT,
	Version INTEGER,
	Mtime INTEGER,
	Ctime INTEGER,
	Name TEXT,
	NonUniqueName TEXT,
	ServerDefinedUniqueTag TEXT,
	Deleted INTEGER,
	OriginatorCacheGUID TEXT,
	OriginatorClientItemID TEXT,
	Specifics BLOB,
	DataType INTEGER,
	Folder INTEGER,
	ClientDefinedUniqueTag TEXT,
	UniquePosition BLOB,
	DataTypeMtime TEXT,
	ExpirationTime INTEGER,
	Reason TEXT,
	ItemCount INTEGER,
	HistoryItemCountPeriod1 INTEGER,
	HistoryItemCountPeriod2 INTEGER,
	HistoryItemCountPeriod3 INTEGER,
	HistoryItemCountPeriod4 INTEGER,
	LastPeriodChangeTime INTEGER,
	PRIMARY KEY (ClientID, ID)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS items_datatype_mtime ON items (ClientID, DataTypeMtime) WHERE DataTypeMtime IS NOT NULL;
CREATE INDEX IF NOT EXISTS items_expiration ON items (ExpirationTime) WHERE ExpirationTime > 0;
`

// SQLite is the sync store in one SQLite file (or ":memory:" for tests).
type SQLite struct {
	db *sql.DB
	mu sync.Mutex // one writer at a time, as a transaction would on DynamoDB
}

// NewSQLite opens (and creates) the store at path.
func NewSQLite(path string) (*SQLite, error) {
	dsn := "file:" + path + "?_pragma=busy_timeout(5000)"
	if path != ":memory:" {
		dsn += "&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("open sync store: %w", err)
	}
	db.SetMaxOpenConns(1) // ":memory:" is per connection; one writer anyway
	if _, err := db.Exec(schema); err != nil {
		db.Close()
		return nil, fmt.Errorf("create sync store: %w", err)
	}
	var newest sql.NullInt64
	if err := db.QueryRow(`SELECT MAX(Mtime) FROM items`).Scan(&newest); err != nil {
		db.Close()
		return nil, fmt.Errorf("read sync store: %w", err)
	}
	raiseMillisFloor(newest.Int64) // mtime.go
	return &SQLite{db: db}, nil
}

// Close closes the store.
func (s *SQLite) Close() error { return s.db.Close() }

// DB is the underlying database (tests and the expiry sweep).
func (s *SQLite) DB() *sql.DB { return s.db }

// PurgeExpired deletes history items past their expiration time (DynamoDB's
// TTL did this upstream). Returns how many were deleted.
func (s *SQLite) PurgeExpired(ctx context.Context, now time.Time) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	res, err := s.db.ExecContext(ctx,
		`DELETE FROM items WHERE ExpirationTime > 0 AND ExpirationTime < ?`, now.Unix())
	if err != nil {
		return 0, fmt.Errorf("purge expired items: %w", err)
	}
	return res.RowsAffected()
}

// --- helpers --------------------------------------------------------------

type execer interface {
	ExecContext(ctx context.Context, query string, args ...any) (sql.Result, error)
	QueryRowContext(ctx context.Context, query string, args ...any) *sql.Row
}

func nullBool(b *bool) any {
	if b == nil {
		return nil
	}
	if *b {
		return 1
	}
	return 0
}

func nullInt(p *int) any {
	if p == nil {
		return nil
	}
	return *p
}

func nullInt64(p *int64) any {
	if p == nil {
		return nil
	}
	return *p
}

func nullString(p *string) any {
	if p == nil {
		return nil
	}
	return *p
}

func nullBytes(b []byte) any {
	if b == nil {
		return nil
	}
	return b
}

const entityColumns = `ClientID, ID, ParentID, Version, Mtime, Ctime, Name, NonUniqueName,
	ServerDefinedUniqueTag, Deleted, OriginatorCacheGUID, OriginatorClientItemID, Specifics, DataType,
	Folder, ClientDefinedUniqueTag, UniquePosition, DataTypeMtime, ExpirationTime`

func entityArgs(e *SyncEntity) []any {
	return []any{e.ClientID, e.ID, nullString(e.ParentID), nullInt64(e.Version), nullInt64(e.Mtime),
		nullInt64(e.Ctime), nullString(e.Name), nullString(e.NonUniqueName),
		nullString(e.ServerDefinedUniqueTag), nullBool(e.Deleted), nullString(e.OriginatorCacheGUID),
		nullString(e.OriginatorClientItemID), nullBytes(e.Specifics), nullInt(e.DataType),
		nullBool(e.Folder), nullString(e.ClientDefinedUniqueTag), nullBytes(e.UniquePosition),
		nullString(e.DataTypeMtime), nullInt64(e.ExpirationTime)}
}

type rowScanner interface{ Scan(dest ...any) error }

func scanEntity(r rowScanner) (SyncEntity, error) {
	var e SyncEntity
	var parentID, name, nonUnique, serverTag, origGUID, origItem, clientTag, dtMtime sql.NullString
	var version, mtime, ctime, expiration sql.NullInt64
	var deleted, folder, dataType sql.NullInt64
	var specifics, uniquePos []byte
	if err := r.Scan(&e.ClientID, &e.ID, &parentID, &version, &mtime, &ctime, &name, &nonUnique,
		&serverTag, &deleted, &origGUID, &origItem, &specifics, &dataType, &folder, &clientTag,
		&uniquePos, &dtMtime, &expiration); err != nil {
		return e, err
	}
	str := func(n sql.NullString) *string {
		if !n.Valid {
			return nil
		}
		v := n.String
		return &v
	}
	i64 := func(n sql.NullInt64) *int64 {
		if !n.Valid {
			return nil
		}
		v := n.Int64
		return &v
	}
	boolean := func(n sql.NullInt64) *bool {
		if !n.Valid {
			return nil
		}
		v := n.Int64 != 0
		return &v
	}
	e.ParentID, e.Name, e.NonUniqueName = str(parentID), str(name), str(nonUnique)
	e.ServerDefinedUniqueTag, e.OriginatorCacheGUID = str(serverTag), str(origGUID)
	e.OriginatorClientItemID, e.ClientDefinedUniqueTag, e.DataTypeMtime = str(origItem), str(clientTag), str(dtMtime)
	e.Version, e.Mtime, e.Ctime, e.ExpirationTime = i64(version), i64(mtime), i64(ctime), i64(expiration)
	e.Deleted, e.Folder = boolean(deleted), boolean(folder)
	if dataType.Valid {
		v := int(dataType.Int64)
		e.DataType = &v
	}
	e.Specifics, e.UniquePosition = specifics, uniquePos
	return e, nil
}

func exists(ctx context.Context, q execer, clientID, id string) (bool, error) {
	var one int
	err := q.QueryRowContext(ctx, `SELECT 1 FROM items WHERE ClientID = ? AND ID = ?`, clientID, id).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// insertNew writes an entity row; the row must not exist (DynamoDB's
// attribute_not_exists condition).
func insertEntity(ctx context.Context, q execer, e *SyncEntity) error {
	found, err := exists(ctx, q, e.ClientID, e.ID)
	if err != nil {
		return err
	}
	if found {
		return ErrConditionFailed
	}
	_, err = q.ExecContext(ctx, `INSERT INTO items (Kind, `+entityColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		append([]any{kindEntity}, entityArgs(e)...)...)
	return err
}

func insertTag(ctx context.Context, q execer, item *ServerClientUniqueTagItem) error {
	found, err := exists(ctx, q, item.ClientID, item.ID)
	if err != nil {
		return err
	}
	if found {
		return ErrConditionFailed
	}
	_, err = q.ExecContext(ctx, `INSERT INTO items (Kind, ClientID, ID, Mtime, Ctime) VALUES (?, ?, ?, ?, ?)`,
		kindTag, item.ClientID, item.ID, nullInt64(item.Mtime), nullInt64(item.Ctime))
	return err
}

// GetEntity reads one item as a sync entity (tests).
func (s *SQLite) GetEntity(ctx context.Context, clientID, id string) (SyncEntity, error) {
	return scanEntity(s.db.QueryRowContext(ctx, `SELECT `+entityColumns+` FROM items WHERE ClientID = ? AND ID = ?`,
		clientID, id))
}

// --- Datastore ------------------------------------------------------------

// InsertSyncEntity inserts a new sync entity. With a client-defined unique tag
// (any type but history) a tag item is written in the same transaction, so
// the tag stays unique; conflict is true when the tag or the item exists.
func (s *SQLite) InsertSyncEntity(ctx context.Context, entity *SyncEntity) (bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if entity.ClientDefinedUniqueTag != nil && *entity.DataType != HistoryTypeID {
		tx, err := s.db.BeginTx(ctx, nil)
		if err != nil {
			return false, err
		}
		defer tx.Rollback() //nolint:errcheck // no-op after Commit
		item := NewServerClientUniqueTagItem(entity.ClientID, *entity.ClientDefinedUniqueTag, false)
		if err := insertTag(ctx, tx, item); err != nil {
			return errors.Is(err, ErrConditionFailed), fmt.Errorf("error inserting sync item with client tag: %w", err)
		}
		if err := insertEntity(ctx, tx, entity); err != nil {
			return errors.Is(err, ErrConditionFailed), fmt.Errorf("error inserting sync item with client tag: %w", err)
		}
		return false, tx.Commit()
	}
	if err := insertEntity(ctx, s.db, entity); err != nil {
		return false, fmt.Errorf("error inserting sync item: %w", err)
	}
	return false, nil
}

// InsertSyncEntitiesWithServerTags inserts entities with server-defined unique
// tags, a tag item for each, all in one transaction.
func (s *SQLite) InsertSyncEntitiesWithServerTags(ctx context.Context, entities []*SyncEntity) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit
	for _, entity := range entities {
		item := NewServerClientUniqueTagItem(entity.ClientID, *entity.ServerDefinedUniqueTag, true)
		if err := insertTag(ctx, tx, item); err != nil {
			return fmt.Errorf("error writing sync entities with server tags in a transaction: %w", err)
		}
		if err := insertEntity(ctx, tx, entity); err != nil {
			return fmt.Errorf("error writing sync entities with server tags in a transaction: %w", err)
		}
	}
	return tx.Commit()
}

// UpdateSyncEntity updates an existing entity whose version is oldVersion (any
// version for history). conflict: the item is missing or the version moved on.
// deleted: this update soft-deleted the item.
func (s *SQLite) UpdateSyncEntity(ctx context.Context, entity *SyncEntity, oldVersion int64) (bool, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, false, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit

	var curVersion sql.NullInt64
	var curDeleted sql.NullInt64
	err = tx.QueryRowContext(ctx, `SELECT Version, Deleted FROM items WHERE ClientID = ? AND ID = ?`,
		entity.ClientID, entity.ID).Scan(&curVersion, &curDeleted)
	if errors.Is(err, sql.ErrNoRows) {
		return true, false, nil
	}
	if err != nil {
		return false, false, fmt.Errorf("error reading sync entity to update: %w", err)
	}
	if *entity.DataType != HistoryTypeID && (!curVersion.Valid || curVersion.Int64 != oldVersion) {
		return true, false, nil
	}

	set := `Version = ?, Mtime = ?, Specifics = ?, DataTypeMtime = ?`
	args := []any{nullInt64(entity.Version), nullInt64(entity.Mtime), nullBytes(entity.Specifics),
		nullString(entity.DataTypeMtime)}
	// Optional fields are written only when set, as upstream.
	if entity.UniquePosition != nil {
		set += `, UniquePosition = ?`
		args = append(args, entity.UniquePosition)
	}
	if entity.ParentID != nil {
		set += `, ParentID = ?`
		args = append(args, *entity.ParentID)
	}
	if entity.Name != nil {
		set += `, Name = ?`
		args = append(args, *entity.Name)
	}
	if entity.NonUniqueName != nil {
		set += `, NonUniqueName = ?`
		args = append(args, *entity.NonUniqueName)
	}
	if entity.Deleted != nil {
		set += `, Deleted = ?`
		args = append(args, nullBool(entity.Deleted))
	}
	if entity.Folder != nil {
		set += `, Folder = ?`
		args = append(args, nullBool(entity.Folder))
	}
	args = append(args, entity.ClientID, entity.ID)
	if _, err := tx.ExecContext(ctx, `UPDATE items SET `+set+` WHERE ClientID = ? AND ID = ?`, args...); err != nil {
		return false, false, fmt.Errorf("error updating sync entity: %w", err)
	}

	// Soft-deleting an item with a client tag also deletes its tag item.
	if entity.Deleted != nil && entity.ClientDefinedUniqueTag != nil && *entity.Deleted &&
		*entity.DataType != HistoryTypeID {
		if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE ClientID = ? AND ID = ?`,
			entity.ClientID, clientTagItemPrefix+*entity.ClientDefinedUniqueTag); err != nil {
			return false, false, fmt.Errorf("error deleting sync item and tag item in a transaction: %w", err)
		}
		if err := tx.Commit(); err != nil {
			return false, false, err
		}
		return false, true, nil
	}
	if err := tx.Commit(); err != nil {
		return false, false, err
	}

	var deleted bool
	switch {
	case entity.Deleted == nil: // No updates on Deleted this time.
		deleted = false
	case !curDeleted.Valid: // Consider it as Deleted = false.
		deleted = *entity.Deleted
	default:
		deleted = curDeleted.Int64 == 0 && *entity.Deleted
	}
	return false, deleted, nil
}

// GetUpdatesForType returns the entities of one data type changed after the
// client's token, oldest first, at most maxSize looked at; hasChangesRemaining
// is true when the limit was reached (DynamoDB's LastEvaluatedKey). Upstream
// queries its (ClientID, DataTypeMtime) index between "<type>#<token+1>" and
// "<type+1>#0"; the same range is read here, also requiring the data type
// (upstream's string range alone could match another type with a longer
// number). Expired history is left out.
func (s *SQLite) GetUpdatesForType(
	ctx context.Context,
	dataType int,
	clientToken int64,
	fetchFolders bool,
	clientID string,
	maxSize int,
) (bool, []SyncEntity, error) {
	syncEntities := []SyncEntity{}
	lower := strconv.Itoa(dataType) + "#" + strconv.FormatInt(clientToken+1, 10)
	upper := strconv.Itoa(dataType+1) + "#0"
	rows, err := s.db.QueryContext(ctx, `SELECT `+entityColumns+` FROM items
		WHERE ClientID = ? AND DataTypeMtime BETWEEN ? AND ? AND DataType = ?
		ORDER BY DataTypeMtime, ID LIMIT ?`, clientID, lower, upper, dataType, maxSize)
	if err != nil {
		return false, syncEntities, fmt.Errorf("error doing query to get updates: %w", err)
	}
	defer rows.Close()
	evaluated := 0
	nowUnix := time.Now().Unix()
	for rows.Next() {
		e, err := scanEntity(rows)
		if err != nil {
			return false, syncEntities, fmt.Errorf("error reading updated sync entities: %w", err)
		}
		evaluated++
		// DynamoDB applied the folder filter after the limit.
		if !fetchFolders && (e.Folder == nil || *e.Folder) {
			continue
		}
		if e.ExpirationTime != nil && *e.ExpirationTime > 0 && *e.ExpirationTime < nowUnix {
			continue
		}
		syncEntities = append(syncEntities, e)
	}
	if err := rows.Err(); err != nil {
		return false, syncEntities, fmt.Errorf("error doing query to get updates: %w", err)
	}
	sort.SliceStable(syncEntities, func(i, j int) bool { return *syncEntities[i].Mtime < *syncEntities[j].Mtime })
	if len(syncEntities) == 0 {
		syncEntities = []SyncEntity{}
	}
	return evaluated == maxSize, syncEntities, nil
}

// HasServerDefinedUniqueTag reports whether the server tag's item exists.
func (s *SQLite) HasServerDefinedUniqueTag(ctx context.Context, clientID string, tag string) (bool, error) {
	q := NewServerClientUniqueTagItemQuery(clientID, tag, true)
	ok, err := exists(ctx, s.db, q.ClientID, q.ID)
	if err != nil {
		return false, fmt.Errorf("error checking if server tag existed: %w", err)
	}
	return ok, nil
}

// HasItem reports whether any item (ClientID, ID) exists.
func (s *SQLite) HasItem(ctx context.Context, clientID string, id string) (bool, error) {
	ok, err := exists(ctx, s.db, clientID, id)
	if err != nil {
		return false, fmt.Errorf("error checking if item existed: %w", err)
	}
	return ok, nil
}

// GetClientItemCount returns the chain's item counts (ID = ClientID).
func (s *SQLite) GetClientItemCount(ctx context.Context, clientID string) (*ClientItemCounts, error) {
	counts := &ClientItemCounts{}
	var itemCount, p1, p2, p3, p4, last, version sql.NullInt64
	err := s.db.QueryRowContext(ctx, `SELECT ItemCount, HistoryItemCountPeriod1, HistoryItemCountPeriod2,
		HistoryItemCountPeriod3, HistoryItemCountPeriod4, LastPeriodChangeTime, Version
		FROM items WHERE ClientID = ? AND ID = ?`, clientID, clientID).
		Scan(&itemCount, &p1, &p2, &p3, &p4, &last, &version)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return nil, fmt.Errorf("error getting an item-count item: %w", err)
	default:
		counts.ItemCount, counts.Version = int(itemCount.Int64), int(version.Int64)
		counts.HistoryItemCountPeriod1, counts.HistoryItemCountPeriod2 = int(p1.Int64), int(p2.Int64)
		counts.HistoryItemCountPeriod3, counts.HistoryItemCountPeriod4 = int(p3.Int64), int(p4.Int64)
		counts.LastPeriodChangeTime = last.Int64
	}
	counts.ClientID, counts.ID = clientID, clientID

	now := time.Now().Unix()
	if counts.Version < CurrentCountVersion {
		if counts.ItemCount > 0 {
			if err := s.refreshItemCountsFromTable(ctx, counts); err != nil {
				return nil, err
			}
		}
		counts.LastPeriodChangeTime = now
		counts.Version = CurrentCountVersion
	} else {
		rotateHistoryCountPeriods(counts, now)
	}
	return counts, nil
}

// refreshItemCountsFromTable counts the live items (legacy counts, upstream).
func (s *SQLite) refreshItemCountsFromTable(ctx context.Context, counts *ClientItemCounts) error {
	var history, normal int
	err := s.db.QueryRowContext(ctx, `SELECT
		COUNT(CASE WHEN DataType IN (?, ?) THEN 1 END),
		COUNT(CASE WHEN DataType NOT IN (?, ?) THEN 1 END)
		FROM items WHERE ClientID = ? AND DataType IS NOT NULL AND Deleted = 0`,
		HistoryTypeID, HistoryDeleteDirectiveTypeID, HistoryTypeID, HistoryDeleteDirectiveTypeID,
		counts.ClientID).Scan(&history, &normal)
	if err != nil {
		return fmt.Errorf("error querying item counts: %w", err)
	}
	counts.HistoryItemCountPeriod1, counts.HistoryItemCountPeriod2, counts.HistoryItemCountPeriod3 = 0, 0, 0
	counts.HistoryItemCountPeriod4 = history
	counts.ItemCount = normal
	return nil
}

// UpdateClientItemCount adds the new items to the counts and writes them.
func (s *SQLite) UpdateClientItemCount(
	ctx context.Context,
	counts *ClientItemCounts,
	newNormalItemCount int,
	newHistoryItemCount int,
) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	counts.HistoryItemCountPeriod4 += newHistoryItemCount
	counts.ItemCount += newNormalItemCount
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO items (Kind, ClientID, ID, ItemCount,
		HistoryItemCountPeriod1, HistoryItemCountPeriod2, HistoryItemCountPeriod3, HistoryItemCountPeriod4,
		LastPeriodChangeTime, Version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		kindCounts, counts.ClientID, counts.ID, counts.ItemCount, counts.HistoryItemCountPeriod1,
		counts.HistoryItemCountPeriod2, counts.HistoryItemCountPeriod3, counts.HistoryItemCountPeriod4,
		counts.LastPeriodChangeTime, counts.Version)
	if err != nil {
		return fmt.Errorf("error updating item-count item: %w", err)
	}
	return nil
}

// ClearServerData deletes every item of the chain but the disabled marker, and
// returns them all (key, Mtime, Version, DataType), as upstream.
func (s *SQLite) ClearServerData(ctx context.Context, clientID string) ([]SyncEntity, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	syncEntities := []SyncEntity{}
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return syncEntities, err
	}
	defer tx.Rollback() //nolint:errcheck // no-op after Commit
	rows, err := tx.QueryContext(ctx,
		`SELECT ClientID, ID, Mtime, Version, DataType FROM items WHERE ClientID = ? ORDER BY ID`, clientID)
	if err != nil {
		return syncEntities, fmt.Errorf("error querying sync entities to clear: %w", err)
	}
	for rows.Next() {
		var e SyncEntity
		var mtime, version, dataType sql.NullInt64
		if err := rows.Scan(&e.ClientID, &e.ID, &mtime, &version, &dataType); err != nil {
			rows.Close()
			return syncEntities, fmt.Errorf("error reading sync entities to clear: %w", err)
		}
		if mtime.Valid {
			e.Mtime = &mtime.Int64
		}
		if version.Valid {
			e.Version = &version.Int64
		}
		if dataType.Valid {
			v := int(dataType.Int64)
			e.DataType = &v
		}
		syncEntities = append(syncEntities, e)
	}
	rows.Close()
	if _, err := tx.ExecContext(ctx, `DELETE FROM items WHERE ClientID = ? AND ID <> ?`,
		clientID, disabledChainID); err != nil {
		return syncEntities, fmt.Errorf("error deleting sync entities for client %s: %w", clientID, err)
	}
	return syncEntities, tx.Commit()
}

// DisableSyncChain writes the disabled marker: no further updates or commits.
func (s *SQLite) DisableSyncChain(ctx context.Context, clientID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := time.Now().UnixMilli()
	_, err := s.db.ExecContext(ctx, `INSERT OR REPLACE INTO items (Kind, ClientID, ID, Reason, Mtime, Ctime)
		VALUES (?, ?, ?, ?, ?, ?)`, kindMarker, clientID, disabledChainID, reasonDeleted, now, now)
	if err != nil {
		return fmt.Errorf("error writing the disabled marker: %w", err)
	}
	return nil
}

// IsSyncChainDisabled reports whether the chain has the disabled marker.
func (s *SQLite) IsSyncChainDisabled(ctx context.Context, clientID string) (bool, error) {
	ok, err := exists(ctx, s.db, clientID, disabledChainID)
	if err != nil {
		return false, fmt.Errorf("error checking if sync chain disabled: %w", err)
	}
	return ok, nil
}

var _ Datastore = (*SQLite)(nil)
