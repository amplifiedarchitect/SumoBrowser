package controller

import (
	"compress/gzip"
	"io"
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/rs/zerolog/log"
	"google.golang.org/protobuf/proto"

	"sumo/link/third_party/gosync/cache"
	"sumo/link/third_party/gosync/command"
	"sumo/link/third_party/gosync/datastore"
	syncMiddleware "sumo/link/third_party/gosync/middleware"
	"sumo/link/third_party/gosync/schema/protobuf/sync_pb"
	syncContext "sumo/link/third_party/gosync/synccontext"
)

const (
	payloadLimit10MB = 1024 * 1024 * 10
)

// CommitHook is told about each commit that stored at least one item (Sumo:
// /v2/notify wakes the chain's other devices). cacheGUID is the committing
// client's.
type CommitHook func(clientID, cacheGUID string)

// SyncRouter add routers for command and auth endpoint requests. (Sumo: no
// Prometheus instrumentation; onCommit may be nil.)
func SyncRouter(cache *cache.Cache, datastore datastore.Datastore, onCommit CommitHook) chi.Router {
	r := chi.NewRouter()
	r.Use(syncMiddleware.Auth)
	r.Use(syncMiddleware.DisabledChain)
	r.Method("POST", "/command/", Command(cache, datastore, onCommit))
	return r
}

// committed reports whether a commit stored at least one item.
func committed(pb *sync_pb.ClientToServerMessage, rsp *sync_pb.ClientToServerResponse) bool {
	if pb.GetMessageContents() != sync_pb.ClientToServerMessage_COMMIT ||
		rsp.GetErrorCode() != sync_pb.SyncEnums_SUCCESS {
		return false
	}
	for _, e := range rsp.GetCommit().GetEntryresponse() {
		if e.GetResponseType() == sync_pb.CommitResponse_SUCCESS {
			return true
		}
	}
	return false
}

// Command handles GetUpdates and Commit requests from sync clients.
func Command(cache *cache.Cache, db datastore.Datastore, onCommit CommitHook) http.HandlerFunc {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()
		clientID, ok := ctx.Value(syncContext.ContextKeyClientID).(string)
		if !ok {
			http.Error(w, "missing client id", http.StatusUnauthorized)
			return
		}

		reader := r.Body
		// Create a gzip reader if needed.
		if r.Header.Get("Content-Encoding") == "gzip" {
			gr, err := gzip.NewReader(r.Body)
			if err != nil {
				log.Error().Err(err).Msg("Create gzip reader failed")
				http.Error(w, "Create gzip reader failed", http.StatusInternalServerError)
				return
			}
			defer gr.Close()
			reader = gr
		}

		msg, err := io.ReadAll(io.LimitReader(reader, payloadLimit10MB))
		if err != nil {
			log.Error().Err(err).Msg("Read request body failed")
			http.Error(w, "Read request body error", http.StatusInternalServerError)
			return
		}

		// Unmarshal into ClientToServerMessage
		pb := &sync_pb.ClientToServerMessage{}
		err = proto.Unmarshal(msg, pb)
		if err != nil {
			log.Error().Err(err).Msg("Unmarshall ClientToServerMessage failed")
			http.Error(w, "Unmarshal error", http.StatusInternalServerError)
			return
		}

		pbRsp := &sync_pb.ClientToServerResponse{}
		err = command.HandleClientToServerMessage(ctx, cache, pb, pbRsp, db, clientID)
		if err != nil {
			log.Error().Err(err).Msg("Handle command message failed")
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}

		if onCommit != nil && committed(pb, pbRsp) {
			onCommit(clientID, pb.GetCommit().GetCacheGuid())
		}

		out, err := proto.Marshal(pbRsp)
		if err != nil {
			log.Error().Err(err).Msg("Marshall ClientToServerResponse failed")
			http.Error(w, "Marshal Error", http.StatusInternalServerError)
			return
		}

		w.WriteHeader(http.StatusOK)
		_, err = w.Write(out)
		if err != nil {
			log.Error().Err(err).Msg("Write HTTP response body failed")
			return
		}
	})
}
