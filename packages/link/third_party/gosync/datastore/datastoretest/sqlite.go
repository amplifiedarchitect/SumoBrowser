// Copyright 2026 Amplified Architect
// SPDX-License-Identifier: MPL-2.0

// Package datastoretest: upstream's DynamoDB table helpers, for the SQLite
// store (Sumo, README.md). The scans pick rows as upstream's filters picked
// items: sync entities are the items with a Version (entities and the count
// row), tag items those without (tags and the disabled marker).
package datastoretest

import (
	"context"
	"fmt"

	"sumo/link/third_party/gosync/datastore"
)

// ResetTable deletes every item.
func ResetTable(db *datastore.SQLite) error {
	_, err := db.DB().Exec(`DELETE FROM items`)
	return err
}

// DeleteTable empties the store (the table itself stays, as in a fresh file).
func DeleteTable(db *datastore.SQLite) error { return ResetTable(db) }

// ScanSyncEntities returns all sync items.
func ScanSyncEntities(db *datastore.SQLite) ([]datastore.SyncEntity, error) {
	var out []datastore.SyncEntity
	rows, err := db.DB().QueryContext(context.Background(), `SELECT ClientID, ID FROM items WHERE Kind IN (0, 3)`)
	if err != nil {
		return nil, fmt.Errorf("error doing scan for sync entities: %w", err)
	}
	var keys [][2]string
	for rows.Next() {
		var k [2]string
		if err := rows.Scan(&k[0], &k[1]); err != nil {
			rows.Close()
			return nil, err
		}
		keys = append(keys, k)
	}
	rows.Close()
	for _, k := range keys {
		e, err := db.GetEntity(context.Background(), k[0], k[1])
		if err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	return out, nil
}

// ScanTagItems returns all tag items.
func ScanTagItems(db *datastore.SQLite) ([]datastore.ServerClientUniqueTagItem, error) {
	rows, err := db.DB().QueryContext(context.Background(),
		`SELECT ClientID, ID, Mtime, Ctime FROM items WHERE Kind IN (1, 2)`)
	if err != nil {
		return nil, fmt.Errorf("error doing scan for tag items: %w", err)
	}
	defer rows.Close()
	var out []datastore.ServerClientUniqueTagItem
	for rows.Next() {
		var t datastore.ServerClientUniqueTagItem
		var mtime, ctime *int64
		if err := rows.Scan(&t.ClientID, &t.ID, &mtime, &ctime); err != nil {
			return nil, err
		}
		t.Mtime, t.Ctime = mtime, ctime
		out = append(out, t)
	}
	return out, rows.Err()
}

// ScanClientItemCounts returns all client item counts.
func ScanClientItemCounts(db *datastore.SQLite) ([]datastore.ClientItemCounts, error) {
	rows, err := db.DB().QueryContext(context.Background(), `SELECT ClientID, ID, ItemCount,
		HistoryItemCountPeriod1, HistoryItemCountPeriod2, HistoryItemCountPeriod3, HistoryItemCountPeriod4,
		LastPeriodChangeTime, Version FROM items WHERE Kind = 3`)
	if err != nil {
		return nil, fmt.Errorf("error doing scan for item counts: %w", err)
	}
	defer rows.Close()
	var out []datastore.ClientItemCounts
	for rows.Next() {
		var c datastore.ClientItemCounts
		if err := rows.Scan(&c.ClientID, &c.ID, &c.ItemCount, &c.HistoryItemCountPeriod1,
			&c.HistoryItemCountPeriod2, &c.HistoryItemCountPeriod3, &c.HistoryItemCountPeriod4,
			&c.LastPeriodChangeTime, &c.Version); err != nil {
			return nil, err
		}
		out = append(out, c)
	}
	return out, rows.Err()
}
