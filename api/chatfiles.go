package api

import (
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/gin-gonic/gin"

	"local/unfurl/internal/usecase/chatfile"
)

// registerChatFileRoutes mounts the chunked upload and download endpoints
// under the chat prefix.
func registerChatFileRoutes(engine *gin.Engine, deps Deps) {
	api := engine.Group("/api/chat")
	api.POST("/files", createChatFile(deps))
	api.GET("/files/:id", chatFileStatus(deps))
	api.PUT("/files/:id/chunks/:index", writeChatFileChunk(deps))
	api.POST("/files/:id/complete", completeChatFile(deps))
	api.DELETE("/files/:id", deleteChatFile(deps))
	api.GET("/files/:id/content", serveChatFile(deps))
	api.HEAD("/files/:id/content", serveChatFile(deps))
}

type createFileRequest struct {
	Name string `json:"name"`
	Size int64  `json:"size"`
	Mime string `json:"mime"`
	Hash string `json:"hash"`
}

type chatFileStatusDTO struct {
	ID             string  `json:"id"`
	Name           string  `json:"name"`
	Size           int64   `json:"size"`
	Mime           string  `json:"mime"`
	Hash           string  `json:"hash"`
	State          string  `json:"state"`
	Chunks         int64   `json:"chunks"`
	ChunkSize      int64   `json:"chunkSize"`
	ReceivedChunks []int64 `json:"receivedChunks"`
}

type chatFileMetaDTO struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Size int64  `json:"size"`
	Mime string `json:"mime"`
}

func newChatFileStatusDTO(status chatfile.UploadStatus) chatFileStatusDTO {
	received := status.ReceivedChunks
	if received == nil {
		received = []int64{}
	}
	return chatFileStatusDTO{
		ID:             status.ID,
		Name:           status.Name,
		Size:           status.Size,
		Mime:           status.Mime,
		Hash:           status.Hash,
		State:          string(status.State),
		Chunks:         status.Chunks,
		ChunkSize:      status.ChunkSize,
		ReceivedChunks: received,
	}
}

func newChatFileMetaDTO(file chatfile.File) chatFileMetaDTO {
	return chatFileMetaDTO{ID: file.ID, Name: file.Name, Size: file.Size, Mime: file.Mime}
}

func createChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		var input createFileRequest
		if err := c.ShouldBindJSON(&input); err != nil {
			abortWithError(c, http.StatusBadRequest, CodeFileBadRequest, "请求格式不正确")
			return
		}
		status, err := deps.ChatFiles.Create(input.Name, input.Size, input.Mime, input.Hash)
		if err != nil {
			abortWithChatFileError(c, err)
			return
		}
		c.JSON(http.StatusCreated, newChatFileStatusDTO(status))
	}
}

func chatFileStatus(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		status, err := deps.ChatFiles.Status(c.Param("id"))
		if err != nil {
			abortWithChatFileError(c, err)
			return
		}
		c.JSON(http.StatusOK, newChatFileStatusDTO(status))
	}
}

func writeChatFileChunk(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		index, err := strconv.ParseInt(c.Param("index"), 10, 64)
		if err != nil || index < 0 {
			abortWithError(c, http.StatusBadRequest, CodeFileBadRequest, "分片序号不合法")
			return
		}
		// Read at most one byte past a whole chunk so an oversized body is
		// detected without buffering it all.
		data, err := io.ReadAll(io.LimitReader(c.Request.Body, chatfile.ChunkSize+1))
		if err != nil {
			abortWithError(c, http.StatusBadRequest, CodeFileBadRequest, "读取分片失败")
			return
		}
		if int64(len(data)) > chatfile.ChunkSize {
			abortWithChatFileError(c, chatfile.ErrChunkSize)
			return
		}
		if _, err := deps.ChatFiles.WriteChunk(c.Param("id"), index, data); err != nil {
			abortWithChatFileError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func completeChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		file, err := deps.ChatFiles.Complete(c.Param("id"))
		if err != nil {
			abortWithChatFileError(c, err)
			return
		}
		c.JSON(http.StatusOK, newChatFileMetaDTO(file))
	}
}

func deleteChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		if err := deps.ChatFiles.Cancel(c.Param("id")); err != nil {
			abortWithChatFileError(c, err)
			return
		}
		c.Status(http.StatusNoContent)
	}
}

func serveChatFile(deps Deps) gin.HandlerFunc {
	return func(c *gin.Context) {
		opened, err := deps.ChatFiles.Open(c.Param("id"))
		if err != nil {
			abortWithChatFileError(c, err)
			return
		}
		defer func() {
			if err := opened.Reader.Close(); err != nil {
				slog.Warn("close chat file failed", "err", err)
			}
		}()

		c.Header("Content-Type", opened.Mime)
		c.Header("Content-Disposition", attachmentDisposition(opened.Name))
		c.Header("X-Content-Type-Options", "nosniff")
		c.Header("Accept-Ranges", "bytes")

		if !checkChatFileRange(c, opened.Size) {
			return
		}
		http.ServeContent(c.Writer, c.Request, opened.Name, opened.ModTime, opened.Reader)
	}
}

// checkChatFileRange validates a single-range request before handing it to
// ServeContent, which would otherwise answer 416 with a plain-text body. A
// malformed or unsatisfiable single range gets the protocol's JSON envelope;
// a multi-range request is ignored and serves the whole file.
func checkChatFileRange(c *gin.Context, size int64) bool {
	header := c.Request.Header.Get("Range")
	if header == "" {
		return true
	}
	if strings.Contains(header, ",") {
		c.Request.Header.Del("Range")
		return true
	}
	if rangeSatisfiable(header, size) {
		return true
	}
	c.Header("Content-Range", fmt.Sprintf("bytes */%d", size))
	// The error body must render, not download as an attachment.
	c.Writer.Header().Del("Content-Disposition")
	abortWithError(c, http.StatusRequestedRangeNotSatisfiable, CodeFileRangeNotSatisfiable, "请求的范围无法满足")
	return false
}

func rangeSatisfiable(header string, size int64) bool {
	if !strings.HasPrefix(header, "bytes=") {
		return false
	}
	spec := strings.TrimSpace(strings.TrimPrefix(header, "bytes="))
	if spec == "" || strings.Contains(spec, ",") {
		return false
	}
	startPart, endPart, ok := strings.Cut(spec, "-")
	if !ok {
		return false
	}
	if startPart == "" {
		// Suffix range: the last N bytes.
		n, err := strconv.ParseInt(endPart, 10, 64)
		if err != nil || n <= 0 {
			return false
		}
		return size > 0
	}
	start, err := strconv.ParseInt(startPart, 10, 64)
	if err != nil || start < 0 {
		return false
	}
	if endPart != "" {
		end, err := strconv.ParseInt(endPart, 10, 64)
		if err != nil || end < start {
			return false
		}
	}
	return start < size
}

// attachmentDisposition builds a header that always downloads the file. The
// ASCII fallback keeps old clients happy; filename* carries the real name.
func attachmentDisposition(name string) string {
	var fallback strings.Builder
	for _, r := range name {
		if r >= 0x20 && r < 0x7f && r != '"' && r != '\\' {
			fallback.WriteRune(r)
		} else {
			fallback.WriteByte('_')
		}
	}
	ascii := strings.TrimSpace(fallback.String())
	if ascii == "" {
		ascii = "download"
	}
	return fmt.Sprintf(`attachment; filename="%s"; filename*=UTF-8''%s`, ascii, url.PathEscape(name))
}

func abortWithChatFileError(c *gin.Context, err error) {
	switch {
	case errors.Is(err, chatfile.ErrBadRequest):
		abortWithError(c, http.StatusBadRequest, CodeFileBadRequest, "文件参数不合法")
	case errors.Is(err, chatfile.ErrDiskFull):
		abortWithError(c, http.StatusInsufficientStorage, CodeFileDiskFull, "磁盘空间不足")
	case errors.Is(err, chatfile.ErrUploadNotFound):
		abortWithError(c, http.StatusNotFound, CodeFileUploadNotFound, "上传会话不存在")
	case errors.Is(err, chatfile.ErrChunkSize):
		abortWithError(c, http.StatusBadRequest, CodeFileChunkSizeMismatch, "分片大小不对")
	case errors.Is(err, chatfile.ErrIncomplete):
		abortWithError(c, http.StatusConflict, CodeFileIncomplete, "文件还没有传完")
	case errors.Is(err, chatfile.ErrHashMismatch):
		abortWithError(c, http.StatusUnprocessableEntity, CodeFileHashMismatch, "文件校验失败，请重试")
	case errors.Is(err, chatfile.ErrStorage):
		abortWithError(c, http.StatusInternalServerError, CodeFileStorageFailed, "文件读写失败")
	case errors.Is(err, chatfile.ErrNotFound):
		abortWithError(c, http.StatusNotFound, CodeFileNotFound, "文件不存在或还未就绪")
	case errors.Is(err, chatfile.ErrGone):
		abortWithError(c, http.StatusGone, CodeFileGone, "发送方的文件已失效")
	default:
		abortWithError(c, http.StatusInternalServerError, CodeInternal, "文件服务出错")
	}
}
