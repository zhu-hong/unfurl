package api

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/domain/hls"
	"local/unfurl/internal/usecase/fengbao"
	"local/unfurl/internal/usecase/subscription"
)

// Deps are the usecases the HTTP routes call. The composition root fills them.
type Deps struct {
	Fengbao       *fengbao.Service
	Subscriptions *subscription.Service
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

// registerFengbaoRoutes mounts the ad-filter API. The player-facing playlist route
// takes the source address as a query parameter, so no session has to be kept
// between analysing a playlist and playing it. CORS is mounted on the engine in
// NewRouter, not here.
func registerFengbaoRoutes(engine *gin.Engine, deps Deps) {
	api := engine.Group("/api")
	api.GET("/fengbao/analyze", analysePlaylist(deps))
	api.GET("/fengbao/playlist", servePlaylist(deps))
	api.POST("/fengbao/open", openInPlayer(deps))
}

// analysePlaylist reports what filtering would remove and the URL to play.
func analysePlaylist(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		result, err := deps.Fengbao.Analyse(c.Request.Context(), c.Query("url"))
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
		body, err := deps.Fengbao.Playlist(c.Request.Context(), c.Query("url"))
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
		if err := c.ShouldBindJSON(&request); err != nil {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "request body must be a JSON object")
			return
		}
		if request.URL == "" {
			abortWithError(c, http.StatusBadRequest, CodeFengbaoBadURL, "request body must be {\"url\": \"http(s)://...\"}")
			return
		}
		if err := deps.Fengbao.Open(request.URL); err != nil {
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
	case errors.Is(err, fengbao.ErrBadURL):
		abortWithError(c, http.StatusBadRequest, CodeFengbaoBadURL, err.Error())
	case errors.Is(err, fengbao.ErrUpstream):
		abortWithError(c, http.StatusBadGateway, CodeFengbaoUpstreamError, err.Error())
	case errors.Is(err, fengbao.ErrInvalidPlaylist):
		abortWithError(c, http.StatusUnprocessableEntity, CodeFengbaoInvalidPlaylist, err.Error())
	case errors.Is(err, fengbao.ErrUnsupported):
		abortWithError(c, http.StatusUnprocessableEntity, CodeFengbaoUnsupported, err.Error())
	case errors.Is(err, fengbao.ErrPlayerUnavailable):
		abortWithError(c, http.StatusNotImplemented, CodeFengbaoPlayerUnavailable, err.Error())
	default:
		abortWithError(c, http.StatusInternalServerError, CodeInternal, "unexpected error")
	}
}
