package api

import (
	"io"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// Error codes. The value is a stable contract with the frontend: it may be
// added to, never renamed. The message is for humans and may change freely.
const (
	CodeNotFound                   = "not_found"
	CodeMethodNotAllowed           = "method_not_allowed"
	CodeBadRequest                 = "bad_request"
	CodeAdBlockBadURL              = "adblock_bad_url"
	CodeAdBlockInvalidPlaylist     = "adblock_invalid_playlist"
	CodeAdBlockUnsupported         = "adblock_unsupported"
	CodeAdBlockUpstreamError       = "adblock_upstream_error"
	CodeSubscriptionBadURL         = "subscription_bad_url"
	CodeSubscriptionDuplicate      = "subscription_duplicate"
	CodeSubscriptionNotFound       = "subscription_not_found"
	CodeSubscriptionUpstream       = "subscription_upstream_error"
	CodeSubscriptionInvalidPage    = "subscription_invalid_page"
	CodeSubscriptionSaveFailed     = "subscription_save_failed"
	CodeTrackpadPermissionRequired = "trackpad_permission_required"
	CodeFileBadRequest             = "file_bad_request"
	CodeFileDiskFull               = "file_disk_full"
	CodeFileUploadNotFound         = "file_upload_not_found"
	CodeFileChunkSizeMismatch      = "file_chunk_size_mismatch"
	CodeFileIncomplete             = "file_incomplete"
	CodeFileHashMismatch           = "file_hash_mismatch"
	CodeFileStorageFailed          = "file_storage_failed"
	CodeFileNotFound               = "file_not_found"
	CodeFileGone                   = "file_gone"
	CodeFileRangeNotSatisfiable    = "file_range_not_satisfiable"
	CodeInternal                   = "internal_error"
)

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type errorResponse struct {
	Error errorBody `json:"error"`
}

// abortWithError writes the protocol error envelope and stops the chain.
func abortWithError(c *gin.Context, status int, code, message string) {
	// Download handlers set a file Content-Type before failing; errors always
	// speak JSON, so overwrite it instead of letting gin keep the old value.
	c.Header("Content-Type", "application/json; charset=utf-8")
	c.AbortWithStatusJSON(status, errorResponse{Error: errorBody{Code: code, Message: message}})
}

// isAPIPath reports a path the API owns, including the bare /api prefix.
func isAPIPath(path string) bool {
	return path == "/api" || strings.HasPrefix(path, "/api/")
}

// recoveryMiddleware answers a panicking handler with the protocol's 500
// envelope. Gin's default recovery writes an empty body, so the caller would
// lose the code exactly when it needs one.
func recoveryMiddleware(out io.Writer) gin.HandlerFunc {
	return gin.CustomRecoveryWithWriter(out, func(c *gin.Context, _ any) {
		abortWithError(c, http.StatusInternalServerError, CodeInternal, "unexpected error")
	})
}
