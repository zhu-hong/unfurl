package chatfile

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"
)

// DownloadState is the lifecycle state of one receive task.
type DownloadState string

const (
	DownloadStateDownloading DownloadState = "downloading"
	DownloadStateDone        DownloadState = "done"
	DownloadStateFailed      DownloadState = "failed"
)

// downloadProgressInterval throttles progress notifications. State changes
// (done and failed) are always emitted.
const downloadProgressInterval = 100 * time.Millisecond

// Download is a snapshot of one receive task, delivered to the listener.
type Download struct {
	URL      string
	TaskID   string
	State    DownloadState
	Received int64
	Total    int64
	Path     string
	Message  string
}

// RemoteFile is the response head from the download source. Start is the
// first byte offset of a 206 response; Total is -1 when the peer did not say.
type RemoteFile struct {
	Status int
	Start  int64
	Total  int64
	Body   io.ReadCloser
}

// DownloadSource issues ranged GET requests (implemented by repo).
type DownloadSource interface {
	Get(ctx context.Context, rawURL string, offset int64) (RemoteFile, error)
}

// PartFile is an open .part file. Close abandons it (keeping the bytes for a
// later resume); Commit syncs it and moves it to the final path.
type PartFile interface {
	io.Writer
	Close() error
	Commit() error
}

// DownloadSink manages .part files on disk (implemented by repo).
type DownloadSink interface {
	// PartSize returns the size of the .part file only when it belongs to
	// rawURL; a part from another source must not be resumed.
	PartSize(savePath, rawURL string) (int64, error)
	OpenPart(savePath, rawURL string, appendMode bool) (PartFile, error)
}

// Downloader runs receive tasks in the background and reports their progress.
type Downloader struct {
	source   DownloadSource
	sink     DownloadSink
	ctx      context.Context
	cancel   context.CancelFunc
	wg       sync.WaitGroup
	mu       sync.Mutex
	listener func(Download)
	active   map[string]struct{}
}

// NewDownloader builds a Downloader. Close must be called on shutdown.
func NewDownloader(source DownloadSource, sink DownloadSink) *Downloader {
	ctx, cancel := context.WithCancel(context.Background())
	return &Downloader{
		source: source,
		sink:   sink,
		ctx:    ctx,
		cancel: cancel,
		active: make(map[string]struct{}),
	}
}

// SetListener registers the progress callback. Call it before Start.
func (d *Downloader) SetListener(listener func(Download)) {
	d.mu.Lock()
	d.listener = listener
	d.mu.Unlock()
}

func (d *Downloader) emit(download Download) {
	d.mu.Lock()
	listener := d.listener
	d.mu.Unlock()
	if listener != nil {
		listener(download)
	}
}

// ValidateDownloadURL reports whether raw is an absolute http(s) URL.
func ValidateDownloadURL(raw string) error {
	parsed, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return ErrBadURL
	}
	return nil
}

// Start validates the URL, creates a task id and begins downloading in the
// background. Progress arrives through the listener.
func (d *Downloader) Start(rawURL, savePath string) (string, error) {
	if err := ValidateDownloadURL(rawURL); err != nil {
		return "", err
	}
	if strings.TrimSpace(savePath) == "" {
		return "", ErrBadRequest
	}
	id, err := newID()
	if err != nil {
		return "", err
	}
	// 同一保存路径同时只能有一个写入者，否则两个任务的 .part 会互相写坏。
	d.mu.Lock()
	if _, busy := d.active[savePath]; busy {
		d.mu.Unlock()
		return "", ErrPathBusy
	}
	d.active[savePath] = struct{}{}
	d.mu.Unlock()
	d.wg.Add(1)
	go func() {
		defer func() {
			d.mu.Lock()
			delete(d.active, savePath)
			d.mu.Unlock()
			d.wg.Done()
		}()
		d.run(id, rawURL, savePath)
	}()
	return id, nil
}

// Close cancels every running task and waits for their goroutines to stop.
// Partial downloads stay in their .part files for a later resume.
func (d *Downloader) Close() {
	d.cancel()
	d.wg.Wait()
}

func (d *Downloader) run(taskID, rawURL, savePath string) {
	download := Download{
		URL:    rawURL,
		TaskID: taskID,
		State:  DownloadStateDownloading,
		Total:  -1,
	}
	var lastEmit time.Time
	emit := func(force bool) {
		now := time.Now()
		if !force && now.Sub(lastEmit) < downloadProgressInterval {
			return
		}
		lastEmit = now
		d.emit(download)
	}
	fail := func(message string) {
		download.State = DownloadStateFailed
		download.Message = message
		download.Path = ""
		// A failure event must reach the UI even if it is the first event.
		lastEmit = time.Time{}
		emit(true)
	}

	partSize, err := d.sink.PartSize(savePath, rawURL)
	if err != nil {
		fail("无法读取临时文件：" + err.Error())
		return
	}
	offset := partSize
	ctx := d.ctx

	var resp RemoteFile
	restarted := false
resolve:
	for {
		if ctx.Err() != nil {
			fail("下载已取消")
			return
		}
		current, err := d.source.Get(ctx, rawURL, offset)
		if err != nil {
			if ctx.Err() != nil {
				fail("下载已取消")
				return
			}
			fail("无法连接发送方：" + err.Error())
			return
		}
		switch current.Status {
		case http.StatusOK:
			// The peer ignored Range (or none was sent): rewrite from zero.
			resp = current
			offset = 0
			break resolve
		case http.StatusPartialContent:
			if current.Start != offset || current.Total < 0 {
				closeRemote(current.Body)
				fail("发送方返回的范围不正确")
				return
			}
			resp = current
			break resolve
		case http.StatusRequestedRangeNotSatisfiable:
			closeRemote(current.Body)
			if offset > 0 && current.Total >= 0 && offset == current.Total {
				// Every byte was already in the .part file; finish it.
				download.Received = offset
				download.Total = offset
				part, err := d.sink.OpenPart(savePath, rawURL, true)
				if err != nil {
					fail("无法保存文件：" + err.Error())
					return
				}
				if err := part.Commit(); err != nil {
					fail("保存文件失败：" + err.Error())
					return
				}
				download.State = DownloadStateDone
				download.Path = savePath
				lastEmit = time.Time{}
				emit(true)
				return
			}
			if offset > 0 && !restarted {
				// The stale .part is longer than the remote file: start over.
				offset = 0
				restarted = true
				continue resolve
			}
			fail("下载失败（HTTP 416）")
			return
		default:
			closeRemote(current.Body)
			fail(downloadStatusMessage(current.Status))
			return
		}
	}

	download.Received = offset
	download.Total = resp.Total
	lastEmit = time.Time{}
	emit(true)

	part, err := d.sink.OpenPart(savePath, rawURL, resp.Status == http.StatusPartialContent)
	if err != nil {
		closeRemote(resp.Body)
		fail("无法写入临时文件：" + err.Error())
		return
	}

	buf := make([]byte, 32*1024)
	var copyErr error
	for {
		n, readErr := resp.Body.Read(buf)
		if n > 0 {
			if _, err := part.Write(buf[:n]); err != nil {
				copyErr = fmt.Errorf("写入临时文件失败：%w", err)
				break
			}
			download.Received += int64(n)
			if download.Total >= 0 && download.Received > download.Total {
				copyErr = errors.New("下载内容超出声明大小")
				break
			}
			emit(false)
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			if ctx.Err() != nil {
				copyErr = errors.New("下载已取消")
			} else {
				copyErr = fmt.Errorf("下载中断：%w", readErr)
			}
			break
		}
	}
	closeRemote(resp.Body)
	if copyErr != nil {
		closePart(part)
		fail(copyErr.Error())
		return
	}
	if download.Total >= 0 && download.Received != download.Total {
		closePart(part)
		fail("下载不完整")
		return
	}
	if err := part.Commit(); err != nil {
		fail("保存文件失败：" + err.Error())
		return
	}
	download.State = DownloadStateDone
	download.Path = savePath
	download.Message = ""
	lastEmit = time.Time{}
	emit(true)
}

func downloadStatusMessage(status int) string {
	switch status {
	case http.StatusNotFound:
		return "文件已不存在"
	case http.StatusGone:
		return "发送方文件已失效"
	default:
		return fmt.Sprintf("下载失败（HTTP %d）", status)
	}
}

func closeRemote(body io.ReadCloser) {
	if body == nil {
		return
	}
	if err := body.Close(); err != nil {
		slog.Warn("chatfile download: close response body", "err", err)
	}
}

func closePart(part PartFile) {
	if part == nil {
		return
	}
	if err := part.Close(); err != nil {
		slog.Warn("chatfile download: close part file", "err", err)
	}
}
