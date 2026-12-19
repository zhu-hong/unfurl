package api

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/domain/hls"
	"local/unfurl/internal/usecase/adblock"
	"local/unfurl/internal/usecase/chat"
	"local/unfurl/internal/usecase/chatfile"
	"local/unfurl/internal/usecase/subscription"
	"local/unfurl/internal/usecase/trackpad"
)

// Deps are the usecases the HTTP routes call. The composition root fills them.
type Deps struct {
	AdBlock       *adblock.Service
	Subscriptions *subscription.Service
	Chat          *chat.Hub
	ChatFiles     *chatfile.Service
	Trackpad      *trackpad.Service
	// LANHost returns the IPv4 other devices on the LAN can reach; when it is
	// absent or fails, file URLs fall back to the request host.
	LANHost func() (string, bool)
}

type statsDTO struct {
	Segments       int      `json:"segments"`
	Kept           int      `json:"kept"`
	Dropped        int      `json:"dropped"`
	SourceDuration float64  `json:"sourceDuration"`
	KeptDuration   float64  `json:"keptDuration"`
	Warnings       []string `json:"warnings"`
}

type analyseResponse struct {
	PlayURL string   `json:"playUrl"`
	Stats   statsDTO `json:"stats"`
}

// registerAdBlockRoutes mounts the ad-filter API. The player-facing playlist route
// takes the source address as a query parameter, so no session has to be kept
// between analysing a playlist and playing it. CORS is mounted on the engine in
// NewRouter, not here.
func registerAdBlockRoutes(engine *gin.Engine, deps Deps) {
	api := engine.Group("/api")
	api.GET("/bf/adblock/analyze", analysePlaylist(deps))
	api.GET("/bf/adblock/playlist", servePlaylist(deps))
}

// analysePlaylist reports what filtering would remove and the URL to play.
func analysePlaylist(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		result, err := deps.AdBlock.Analyse(c.Request.Context(), c.Query("url"), requestBaseURL(c))
		if err != nil {
			abortWithUsecaseError(c, err)
			return
		}
		c.JSON(http.StatusOK, analyseResponse{
			PlayURL: result.PlayURL,
			Stats:   newStatsDTO(result.Stats),
		})
	}
}

// servePlaylist answers the URL handed to the player: the filtered playlist.
func servePlaylist(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		body, err := deps.AdBlock.Playlist(c.Request.Context(), c.Query("url"))
		if err != nil {
			abortWithUsecaseError(c, err)
			return
		}
		c.Data(http.StatusOK, "application/vnd.apple.mpegurl", body)
	}
}

func newStatsDTO(report hls.Report) statsDTO {
	warnings := report.Warnings
	if warnings == nil {
		warnings = []string{}
	}
	return statsDTO{
		Segments:       report.Segments,
		Kept:           report.Kept,
		Dropped:        report.Dropped,
		SourceDuration: report.SourceDuration,
		KeptDuration:   report.KeptDuration,
		Warnings:       warnings,
	}
}

// abortWithUsecaseError maps a usecase error to a status and a stable code so
// the frontend can branch on it, without leaking internals for unknown errors.
func abortWithUsecaseError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, adblock.ErrBadURL):
		abortWithError(c, http.StatusBadRequest, CodeAdBlockBadURL, err.Error())
	case errors.Is(err, adblock.ErrUpstream):
		abortWithError(c, http.StatusBadGateway, CodeAdBlockUpstreamError, err.Error())
	case errors.Is(err, adblock.ErrInvalidPlaylist):
		abortWithError(c, http.StatusUnprocessableEntity, CodeAdBlockInvalidPlaylist, err.Error())
	case errors.Is(err, adblock.ErrUnsupported):
		abortWithError(c, http.StatusUnprocessableEntity, CodeAdBlockUnsupported, err.Error())
	default:
		abortWithError(c, http.StatusInternalServerError, CodeInternal, "unexpected error")
	}
}
