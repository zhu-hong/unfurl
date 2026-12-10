package api

import (
	"errors"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/chat"
)

// maxChatUploadBytes bounds one upload. The store lives in the system temp
// directory and is cleared on exit, so this is a memory/disk guard, not a quota.
const maxChatUploadBytes = 50 << 20

// registerChatFileRoutes mounts upload and download. The file never travels
// over the WebSocket: the client uploads here, the server stores it and then
// broadcasts a file message with the download URL.
func registerChatFileRoutes(engine *gin.Engine, deps Deps) {
	engine.POST("/api/files", uploadChatFile(deps))
	engine.GET("/api/files/:id", downloadChatFile(deps))
}

func uploadChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		if deps.ChatFiles == nil {
			abortWithError(c, http.StatusInternalServerError, CodeInternal, "file storage unavailable")
			return
		}

		id := c.Query("id")
		name := strings.TrimSpace(c.Query("name"))
		fileName := strings.TrimSpace(c.Query("filename"))
		if !chat.ValidID(id) || !chat.ValidName(name) || fileName == "" || utf8.RuneCountInString(fileName) > chatMaxFileName {
			abortWithError(c, http.StatusBadRequest, CodeBadRequest, "id, name and filename are required")
			return
		}

		// 超限由 MaxBytesReader 在读取时中断，不会把整个 body 读进内存。
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, maxChatUploadBytes)

		mimeType := c.GetHeader("Content-Type")
		if mimeType == "" {
			mimeType = "application/octet-stream"
		}

		file, err := deps.ChatFiles.Save(fileName, mimeType, c.Request.Body)
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				abortWithError(c, http.StatusRequestEntityTooLarge, CodeBadRequest, "file too large")
				return
			}
			abortWithError(c, http.StatusInternalServerError, CodeInternal, "failed to store file")
			return
		}

		url := requestBaseURL(c) + "/api/files/" + file.ID
		if deps.Chat != nil {
			payload := encodeFrame(messageFrame{
				Type: "message",
				Kind: "file",
				ID:   newFrameID(),
				From: newMemberDTO(chat.Member{ID: id, Name: name}),
				File: &fileDTO{Name: file.Name, Size: file.Size, Mime: file.Mime, URL: url},
				TS:   time.Now().UnixMilli(),
			})
			if payload != nil {
				deps.Chat.Broadcast(payload)
			}
		}

		c.JSON(http.StatusCreated, fileDTO{
			Name: file.Name,
			Size: file.Size,
			Mime: file.Mime,
			URL:  url,
		})
	}
}

func downloadChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		if deps.ChatFiles == nil {
			abortWithError(c, http.StatusInternalServerError, CodeInternal, "file storage unavailable")
			return
		}

		file, ok := deps.ChatFiles.Get(c.Param("id"))
		if !ok {
			abortWithError(c, http.StatusNotFound, CodeNotFound, "file not found")
			return
		}

		c.Header("Content-Type", file.Mime)
		c.FileAttachment(file.Path, file.Name)
	}
}
