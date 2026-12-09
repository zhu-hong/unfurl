package api

import (
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"time"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/subscription"
)

type createSubscriptionRequest struct {
	URL string `json:"url"`
}

type reorderSubscriptionsRequest struct {
	IDs []string `json:"ids"`
}

type subscriptionDTO struct {
	ID           string    `json:"id"`
	Name         string    `json:"name"`
	URL          string    `json:"url"`
	EpisodeCount int       `json:"episodeCount"`
	CreatedAt    time.Time `json:"createdAt"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

type saveResponse struct {
	Path string `json:"path"`
}

// registerSubscriptionRoutes mounts the detail-page subscriptions. The routes
// are under /api/bf because they feed the same ad-filtered playlist.
func registerSubscriptionRoutes(engine *gin.Engine, deps Deps) {
	api := engine.Group("/api")
	api.GET("/bf/subscriptions", listSubscriptions(deps))
	api.POST("/bf/subscriptions", createSubscription(deps))
	api.PUT("/bf/subscriptions/order", reorderSubscriptions(deps))
	api.DELETE("/bf/subscriptions/:id", deleteSubscription(deps))
	api.POST("/bf/subscriptions/:id/refresh", refreshSubscription(deps))
	api.POST("/bf/subscriptions/:id/save", saveSubscription(deps))
	api.GET("/bf/subscriptions/:id/playlist.m3u", serveSubscriptionPlaylist(deps))
}

func listSubscriptions(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		subs, err := deps.Subscriptions.List()
		if err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		out := make([]subscriptionDTO, 0, len(subs))
		for _, sub := range subs {
			out = append(out, newSubscriptionDTO(sub))
		}
		c.JSON(http.StatusOK, out)
	}
}

func createSubscription(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var request createSubscriptionRequest
		if err := c.ShouldBindJSON(&request); err != nil {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "request body must be a JSON object")
			return
		}
		sub, err := deps.Subscriptions.Add(c.Request.Context(), request.URL)
		if err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.JSON(http.StatusCreated, newSubscriptionDTO(sub))
	}
}

func reorderSubscriptions(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var request reorderSubscriptionsRequest
		if err := c.ShouldBindJSON(&request); err != nil {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "request body must be a JSON object")
			return
		}
		if err := deps.Subscriptions.Reorder(request.IDs); err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func deleteSubscription(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		if err := deps.Subscriptions.Delete(c.Param("id")); err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func refreshSubscription(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		sub, err := deps.Subscriptions.Refresh(c.Request.Context(), c.Param("id"))
		if err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.JSON(http.StatusOK, newSubscriptionDTO(sub))
	}
}

func saveSubscription(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		path, _, err := deps.Subscriptions.Download(c.Param("id"), requestBaseURL(c))
		if err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		c.JSON(http.StatusOK, saveResponse{Path: path})
	}
}

func serveSubscriptionPlaylist(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		content, filename, err := deps.Subscriptions.Export(c.Param("id"), requestBaseURL(c))
		if err != nil {
			abortWithSubscriptionError(c, err)
			return
		}
		// inline=1 给播放器用：同一份 m3u，不带 attachment，避免被当成下载文件。
		if c.Query("inline") != "1" {
			c.Header("Content-Disposition", fmt.Sprintf(
				`attachment; filename="subscription.m3u"; filename*=UTF-8''%s`,
				url.PathEscape(filename),
			))
		}
		c.Data(http.StatusOK, "audio/x-mpegurl", content)
	}
}

func newSubscriptionDTO(sub subscription.Subscription) subscriptionDTO {
	return subscriptionDTO{
		ID:           sub.ID,
		Name:         sub.Name,
		URL:          sub.URL,
		EpisodeCount: len(sub.Episodes),
		CreatedAt:    sub.CreatedAt,
		UpdatedAt:    sub.UpdatedAt,
	}
}

// abortWithSubscriptionError maps usecase errors to the protocol's stable
// codes, without leaking storage or filesystem details.
func abortWithSubscriptionError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, subscription.ErrBadURL):
		abortWithError(c, http.StatusBadRequest, CodeSubscriptionBadURL, "链接必须是 http(s) 地址")
	case errors.Is(err, subscription.ErrDuplicate):
		abortWithError(c, http.StatusConflict, CodeSubscriptionDuplicate, "这个页面已经订阅过了")
	case errors.Is(err, subscription.ErrNotFound):
		abortWithError(c, http.StatusNotFound, CodeSubscriptionNotFound, "订阅不存在")
	case errors.Is(err, subscription.ErrUpstream):
		abortWithError(c, http.StatusBadGateway, CodeSubscriptionUpstream, "打开页面失败，请检查链接或稍后重试")
	case errors.Is(err, subscription.ErrInvalidPage):
		abortWithError(c, http.StatusUnprocessableEntity, CodeSubscriptionInvalidPage, "页面里没有找到暴风资源的播放列表")
	case errors.Is(err, subscription.ErrSaveFailed):
		abortWithError(c, http.StatusInternalServerError, CodeSubscriptionSaveFailed, "保存文件失败")
	case errors.Is(err, subscription.ErrBadOrder):
		abortWithError(c, http.StatusBadRequest, CodeBadRequest, "订阅顺序已变化，请刷新后重试")
	default:
		abortWithError(c, http.StatusInternalServerError, CodeInternal, "订阅数据读写失败，请检查本机订阅文件后重启")
	}
}
