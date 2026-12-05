package api

import (
	"strings"

	"github.com/gin-gonic/gin"
)

// Error codes. The value is a stable contract with the frontend: it may be
// added to, never renamed. The message is for humans and may change freely.
const (
	CodeNotFound                 = "not_found"
	CodeMethodNotAllowed         = "method_not_allowed"
	CodeBadRequest               = "bad_request"
	CodeFengbaoBadURL            = "fengbao_bad_url"
	CodeFengbaoInvalidPlaylist   = "fengbao_invalid_playlist"
	CodeFengbaoUnsupported       = "fengbao_unsupported"
	CodeFengbaoPlayerUnavailable = "fengbao_player_unavailable"
	CodeFengbaoUpstreamError     = "fengbao_upstream_error"
	CodeInternal                 = "internal_error"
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
	c.AbortWithStatusJSON(status, errorResponse{Error: errorBody{Code: code, Message: message}})
}

// isAPIPath reports a path the API owns, including the bare /api prefix.
func isAPIPath(path string) bool {
	return path == "/api" || strings.HasPrefix(path, "/api/")
}
