package datastore

const (
	// Each period is roughly 3.5 days
	periodDurationSecs  int64 = HistoryExpirationIntervalSecs / 4
	CurrentCountVersion int   = 2
)

// ClientItemCounts is used to marshal and unmarshal ClientItemCounts items in
// dynamoDB.
type ClientItemCounts struct {
	ClientID                string
	ID                      string
	ItemCount               int
	HistoryItemCountPeriod1 int
	HistoryItemCountPeriod2 int
	HistoryItemCountPeriod3 int
	HistoryItemCountPeriod4 int
	LastPeriodChangeTime    int64
	Version                 int
}

// ClientItemCountByClientID  implements sort.Interface for []ClientItemCount
// based on ClientID.
type ClientItemCountByClientID []ClientItemCounts

func (a ClientItemCountByClientID) Len() int      { return len(a) }
func (a ClientItemCountByClientID) Swap(i, j int) { a[i], a[j] = a[j], a[i] }
func (a ClientItemCountByClientID) Less(i, j int) bool {
	return a[i].ClientID < a[j].ClientID
}

func (counts *ClientItemCounts) SumHistoryCounts() int {
	return counts.HistoryItemCountPeriod1 +
		counts.HistoryItemCountPeriod2 +
		counts.HistoryItemCountPeriod3 +
		counts.HistoryItemCountPeriod4
}

func rotateHistoryCountPeriods(counts *ClientItemCounts, now int64) {
	timeSinceLastChange := now - counts.LastPeriodChangeTime
	if timeSinceLastChange < periodDurationSecs {
		return
	}
	changeCount := int(timeSinceLastChange / periodDurationSecs)
	for range changeCount {
		// The records from "period 1"/the earliest period
		// will be purged from the count, since they will be deleted via DDB TTL
		counts.HistoryItemCountPeriod1 = counts.HistoryItemCountPeriod2
		counts.HistoryItemCountPeriod2 = counts.HistoryItemCountPeriod3
		counts.HistoryItemCountPeriod3 = counts.HistoryItemCountPeriod4
		counts.HistoryItemCountPeriod4 = 0
	}
	counts.LastPeriodChangeTime += periodDurationSecs * int64(changeCount)
}

// GetClientItemCount and UpdateClientItemCount (DynamoDB upstream) are in sqlite.go (Sumo).
