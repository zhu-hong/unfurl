package api

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/domain/hls"
	"local/unfurl/internal/usecase/hlsfilter"
)

// Deps are the usecases the HTTP routes call. The composition root fills them.
type Deps struct {
	HLS *hlsfilter.Service
}

type openRequest struct {
	URL string `json:"url"`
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

type errorBody struct {
	Code    string `json:"code"`
	Message string `json:"message"`
}

type errorResponse struct {
	Error errorBody `json:"error"`
}

// registerHLSRoutes mounts the ad-filter API. The player-facing playlist route
// takes the source address as a query parameter, so no session has to be kept
// between analysing a playlist and playing it. The CORS middleware only covers
// the /api group: players are not browsers and send no preflights.
func registerHLSRoutes(engine *gin.Engine, deps Deps) {
	api := engine.Group("/api")
	api.Use(corsMiddleware())
	api.GET("/hls/analyze", analysePlaylist(deps))
	api.GET("/hls/playlist", servePlaylist(deps))
	api.POST("/hls/open", openInPlayer(deps))
}

// analysePlaylist reports what filtering would remove and the URL to play.
func analysePlaylist(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		result, err := deps.HLS.Analyse(c.Request.Context(), c.Query("url"))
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
		body, err := deps.HLS.Playlist(c.Request.Context(), c.Query("url"))
		if err != nil {
			abortWithUsecaseError(c, err)
			return
		}
		c.Data(http.StatusOK, "application/vnd.apple.mpegurl", body)
	}
}

func openInPlayer(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var request openRequest
		if err := c.ShouldBindJSON(&request); err != nil || request.URL == "" {
			abortWithError(c, http.StatusBadRequest, "bad_url", "request body must be {\"url\": \"http(s)://...\"}")
			return
		}
		if err := deps.HLS.Open(request.URL); err != nil {
			abortWithUsecaseError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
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
	case errors.Is(err, hlsfilter.ErrBadURL):
		abortWithError(c, http.StatusBadRequest, "bad_url", err.Error())
	case errors.Is(err, hlsfilter.ErrUpstream):
		abortWithError(c, http.StatusBadGateway, "upstream_error", err.Error())
	case errors.Is(err, hlsfilter.ErrInvalidPlaylist):
		abortWithError(c, http.StatusUnprocessableEntity, "invalid_playlist", err.Error())
	case errors.Is(err, hlsfilter.ErrUnsupported):
		abortWithError(c, http.StatusUnprocessableEntity, "unsupported", err.Error())
	case errors.Is(err, hlsfilter.ErrPlayerUnavailable):
		abortWithError(c, http.StatusNotImplemented, "player_unavailable", err.Error())
	default:
		abortWithError(c, http.StatusInternalServerError, "internal_error", "unexpected error")
	}
}

func abortWithError(c *gin.Context, status int, code, message string) {
	c.AbortWithStatusJSON(status, errorResponse{Error: errorBody{Code: code, Message: message}})
}
