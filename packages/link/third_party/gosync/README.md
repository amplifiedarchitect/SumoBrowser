# go-sync, for one user on the user's own PC

Brave's sync server (https://github.com/brave/go-sync, MPL-2.0, `LICENSE` here), taken at commit `76745a6`
(2026-12) and changed for Sumo Link (`research/mobile-plan.md` Feature 3 A). The files keep the MPL-2.0; Sumo's own
files around them are AGPL-3.0 (MPL §3.3).

Changed from upstream:

- DynamoDB → SQLite (`datastore/sqlite.go`, `modernc.org/sqlite`, pure Go): one table keyed (ClientID, ID), as
  upstream's single DynamoDB table, so upstream's tests are the spec. The DynamoDB code, its `dynamodbav` tags and
  the AWS SDK are gone.
- Redis → memory (`cache/memory.go`).
- No Sentry, Prometheus or bat-go (nothing phones home); the HTTP server is Sumo's (`internal/sync`).
- Imports read `sumo/link/third_party/gosync/...`.

Not taken: `server/`, `main.go`, the Docker and DynamoDB Local files.
