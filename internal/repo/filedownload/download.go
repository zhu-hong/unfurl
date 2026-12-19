// Package filedownload implements the chatfile download ports: ranged HTTP
// GET requests and .part files with an atomic final rename.
package filedownload

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"local/unfurl/internal/usecase/chatfile"
)

// Source performs ranged GET requests with a client that has no total
// timeout. Large files may take longer than any fixed deadline.
type Source struct {
	client *http.Client
}

// NewSource builds the download HTTP client. The playlist client's 15-second
// timeout must not be reused here.
func NewSource() *Source {
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.ResponseHeaderTimeout = 30 * time.Second
	transport.IdleConnTimeout = 90 * time.Second
	return &Source{client: &http.Client{Transport: transport}}
}

// Get issues a GET for rawURL, adding a Range header when offset is positive.
func (s *Source) Get(ctx context.Context, rawURL string, offset int64) (chatfile.RemoteFile, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return chatfile.RemoteFile{}, err
	}
	if offset > 0 {
		req.Header.Set("Range", fmt.Sprintf("bytes=%d-", offset))
	}
	resp, err := s.client.Do(req)
	if err != nil {
		return chatfile.RemoteFile{}, err
	}

	out := chatfile.RemoteFile{
		Status: resp.StatusCode,
		Start:  -1,
		Total:  -1,
		Body:   resp.Body,
	}
	switch resp.StatusCode {
	case http.StatusOK:
		out.Start = 0
		if resp.ContentLength >= 0 {
			out.Total = resp.ContentLength
		}
	case http.StatusPartialContent:
		start, total, err := parseContentRange(resp.Header.Get("Content-Range"))
		if err != nil {
			if closeErr := resp.Body.Close(); closeErr != nil {
				return chatfile.RemoteFile{}, errors.Join(err, closeErr)
			}
			return chatfile.RemoteFile{}, err
		}
		if total < 0 && resp.ContentLength >= 0 && start <= math.MaxInt64-resp.ContentLength {
			total = start + resp.ContentLength
		}
		out.Start = start
		out.Total = total
	case http.StatusRequestedRangeNotSatisfiable:
		_, total, err := parseContentRange(resp.Header.Get("Content-Range"))
		if err != nil {
			if closeErr := resp.Body.Close(); closeErr != nil {
				return chatfile.RemoteFile{}, errors.Join(err, closeErr)
			}
			return chatfile.RemoteFile{}, err
		}
		out.Total = total
	}
	return out, nil
}

// parseContentRange reads "bytes start-end/total" or "bytes */total".
func parseContentRange(value string) (int64, int64, error) {
	rest, ok := strings.CutPrefix(value, "bytes ")
	if !ok {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	rangePart, totalPart, ok := strings.Cut(rest, "/")
	if !ok {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	total := int64(-1)
	if totalPart != "*" {
		parsed, err := strconv.ParseInt(totalPart, 10, 64)
		if err != nil || parsed < 0 {
			return 0, 0, fmt.Errorf("invalid Content-Range total %q", value)
		}
		total = parsed
	}
	if rangePart == "*" {
		return -1, total, nil
	}
	startPart, _, ok := strings.Cut(rangePart, "-")
	if !ok {
		return 0, 0, fmt.Errorf("invalid Content-Range %q", value)
	}
	start, err := strconv.ParseInt(startPart, 10, 64)
	if err != nil || start < 0 {
		return 0, 0, fmt.Errorf("invalid Content-Range start %q", value)
	}
	return start, total, nil
}

// Sink writes downloads next to their final path as "<path>.part".
type Sink struct{}

// NewSink builds a Sink.
func NewSink() *Sink {
	return &Sink{}
}

func partPath(savePath string) string {
	return savePath + ".part"
}

func metaPath(savePath string) string {
	return savePath + ".part.meta"
}

// PartSize returns the size of an existing .part file, or 0 when there is none
// or when the part belongs to a different source URL.
func (s *Sink) PartSize(savePath, rawURL string) (int64, error) {
	meta, err := os.ReadFile(metaPath(savePath))
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	if string(meta) != rawURL {
		slog.Debug("filedownload: discard part from another source", "path", savePath)
		return 0, nil
	}
	info, err := os.Stat(partPath(savePath))
	if errors.Is(err, os.ErrNotExist) {
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return info.Size(), nil
}

// OpenPart opens the .part file for appending, or truncates it when appendMode
// is false. Appending is only allowed when the part was written for rawURL.
func (s *Sink) OpenPart(savePath, rawURL string, appendMode bool) (chatfile.PartFile, error) {
	if appendMode {
		meta, err := os.ReadFile(metaPath(savePath))
		if err != nil {
			return nil, err
		}
		if string(meta) != rawURL {
			return nil, fmt.Errorf("part file %s belongs to another source", partPath(savePath))
		}
		file, err := os.OpenFile(partPath(savePath), os.O_WRONLY|os.O_APPEND, 0)
		if err != nil {
			return nil, err
		}
		return &part{file: file, savePath: savePath}, nil
	}
	file, err := os.OpenFile(partPath(savePath), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(metaPath(savePath), []byte(rawURL), 0o600); err != nil {
		return nil, errors.Join(err, file.Close())
	}
	return &part{file: file, savePath: savePath}, nil
}

type part struct {
	file     *os.File
	savePath string
}

func (p *part) Write(data []byte) (int, error) {
	return p.file.Write(data)
}

// Close abandons the part file but keeps its bytes so a later download resumes.
func (p *part) Close() error {
	return p.file.Close()
}

// Commit syncs the part file and moves it over the final path. On Windows an
// existing destination cannot be replaced atomically, so it is removed first.
func (p *part) Commit() error {
	if err := p.file.Sync(); err != nil {
		return errors.Join(err, p.file.Close())
	}
	if err := p.file.Close(); err != nil {
		return err
	}
	if err := os.Remove(p.savePath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.Rename(partPath(p.savePath), p.savePath); err != nil {
		return err
	}
	if err := os.Remove(metaPath(p.savePath)); err != nil && !errors.Is(err, os.ErrNotExist) {
		// 最终文件已经落盘，遗留的元数据不影响内容，只记录。
		slog.Warn("filedownload: remove part metadata", "path", p.savePath, "err", err)
	}
	return nil
}

var (
	_ chatfile.DownloadSource = (*Source)(nil)
	_ chatfile.DownloadSink   = (*Sink)(nil)
	_ chatfile.PartFile       = (*part)(nil)
)
