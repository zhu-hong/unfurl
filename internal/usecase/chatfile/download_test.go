package chatfile

import (
	"context"
	"errors"
	"io"
	"strings"
	"sync"
	"testing"
	"time"
)

type fakeRemoteCall struct {
	status  int
	start   int64
	total   int64
	body    string
	bodyErr error
	err     error
}

type failAfterReader struct {
	data string
	err  error
	done bool
}

func (r *failAfterReader) Read(p []byte) (int, error) {
	if r.done {
		return 0, r.err
	}
	r.done = true
	n := copy(p, r.data)
	return n, nil
}

func (r *failAfterReader) Close() error { return nil }

type fakeDownloadSource struct {
	mu        sync.Mutex
	calls     []fakeRemoteCall
	offsets   []int64
	block     bool
	started   chan struct{}
	startOnce sync.Once
}

func (f *fakeDownloadSource) Get(ctx context.Context, rawURL string, offset int64) (RemoteFile, error) {
	if f.block {
		f.startOnce.Do(func() { close(f.started) })
		<-ctx.Done()
		return RemoteFile{}, ctx.Err()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.offsets = append(f.offsets, offset)
	if len(f.calls) == 0 {
		return RemoteFile{}, errors.New("no scripted response")
	}
	call := f.calls[0]
	f.calls = f.calls[1:]
	if call.err != nil {
		return RemoteFile{}, call.err
	}
	var body io.ReadCloser
	if call.bodyErr != nil {
		body = &failAfterReader{data: call.body, err: call.bodyErr}
	} else {
		body = io.NopCloser(strings.NewReader(call.body))
	}
	return RemoteFile{Status: call.status, Start: call.start, Total: call.total, Body: body}, nil
}

type fakeSink struct {
	mu      sync.Mutex
	parts   map[string][]byte
	finals  map[string][]byte
	opened  []bool
	sources map[string]string
}

func newFakeSink() *fakeSink {
	return &fakeSink{
		parts:   make(map[string][]byte),
		finals:  make(map[string][]byte),
		sources: make(map[string]string),
	}
}

// seed 预置一份属于 rawURL 的 .part 内容。
func (s *fakeSink) seed(savePath, rawURL, content string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.parts[savePath] = []byte(content)
	s.sources[savePath] = rawURL
}

func (s *fakeSink) PartSize(savePath, rawURL string) (int64, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.sources[savePath] != rawURL {
		return 0, nil
	}
	return int64(len(s.parts[savePath])), nil
}

func (s *fakeSink) OpenPart(savePath, rawURL string, appendMode bool) (PartFile, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if appendMode && s.sources[savePath] != rawURL {
		return nil, errors.New("part belongs to another source")
	}
	s.opened = append(s.opened, appendMode)
	if !appendMode {
		s.parts[savePath] = nil
	}
	s.sources[savePath] = rawURL
	return &fakePart{sink: s, path: savePath}, nil
}

type fakePart struct {
	sink *fakeSink
	path string
}

func (p *fakePart) Write(data []byte) (int, error) {
	p.sink.mu.Lock()
	defer p.sink.mu.Unlock()
	p.sink.parts[p.path] = append(p.sink.parts[p.path], data...)
	return len(data), nil
}

func (p *fakePart) Close() error { return nil }

func (p *fakePart) Commit() error {
	p.sink.mu.Lock()
	defer p.sink.mu.Unlock()
	p.sink.finals[p.path] = append([]byte(nil), p.sink.parts[p.path]...)
	delete(p.sink.parts, p.path)
	return nil
}

type downloadEvents struct {
	mu     sync.Mutex
	events []Download
	done   chan Download
}

func newDownloadEvents() *downloadEvents {
	return &downloadEvents{done: make(chan Download, 4)}
}

func (e *downloadEvents) listen(download Download) {
	e.mu.Lock()
	e.events = append(e.events, download)
	e.mu.Unlock()
	if download.State != DownloadStateDownloading {
		select {
		case e.done <- download:
		default:
		}
	}
}

func (e *downloadEvents) all() []Download {
	e.mu.Lock()
	defer e.mu.Unlock()
	out := make([]Download, len(e.events))
	copy(out, e.events)
	return out
}

func waitFinal(t *testing.T, events *downloadEvents) Download {
	t.Helper()
	select {
	case download := <-events.done:
		return download
	case <-time.After(3 * time.Second):
		t.Fatal("download did not finish")
		return Download{}
	}
}

func TestDownloaderFreshDownload(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 200, start: 0, total: 5, body: "hello"}}}
	sink := newFakeSink()
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	id, err := downloader.Start("http://192.168.1.10:12138/api/chat/files/abc/content", "/tmp/out.bin")
	if err != nil {
		t.Fatalf("Start: %v", err)
	}
	if !ValidID(id) {
		t.Fatalf("task id = %q", id)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone || final.TaskID != id || final.Path != "/tmp/out.bin" {
		t.Fatalf("final = %+v", final)
	}
	if final.Received != 5 || final.Total != 5 {
		t.Fatalf("progress = %d/%d", final.Received, final.Total)
	}
	if string(sink.finals["/tmp/out.bin"]) != "hello" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(sink.parts) != 0 {
		t.Fatalf("part files left behind: %v", sink.parts)
	}
	if len(source.offsets) != 1 || source.offsets[0] != 0 {
		t.Fatalf("offsets = %v", source.offsets)
	}
	states := map[DownloadState]bool{}
	for _, event := range events.all() {
		states[event.State] = true
	}
	if !states[DownloadStateDownloading] || !states[DownloadStateDone] {
		t.Fatalf("events = %+v", events.all())
	}
}

func TestDownloaderResumesFromPart(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 206, start: 3, total: 5, body: "lo"}}}
	sink := newFakeSink()
	sink.seed("/tmp/out.bin", "http://example.test/file", "hel")
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone || final.Received != 5 {
		t.Fatalf("final = %+v", final)
	}
	if string(sink.finals["/tmp/out.bin"]) != "hello" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(source.offsets) != 1 || source.offsets[0] != 3 {
		t.Fatalf("offsets = %v", source.offsets)
	}
	if len(sink.opened) != 1 || !sink.opened[0] {
		t.Fatalf("opened append flags = %v", sink.opened)
	}
}

func TestDownloaderRewritesWhenRangeIgnored(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 200, start: 0, total: 5, body: "hello"}}}
	sink := newFakeSink()
	sink.seed("/tmp/out.bin", "http://example.test/file", "hel")
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	waitFinal(t, events)
	if string(sink.finals["/tmp/out.bin"]) != "hello" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(sink.opened) != 1 || sink.opened[0] {
		t.Fatalf("opened append flags = %v", sink.opened)
	}
}

func TestDownloaderFinishesWhenPartAlreadyComplete(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 416, start: -1, total: 3, body: "{}"}}}
	sink := newFakeSink()
	sink.seed("/tmp/out.bin", "http://example.test/file", "hel")
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone || final.Received != 3 {
		t.Fatalf("final = %+v", final)
	}
	if string(sink.finals["/tmp/out.bin"]) != "hel" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(source.offsets) != 1 || source.offsets[0] != 3 {
		t.Fatalf("offsets = %v", source.offsets)
	}
}

func TestDownloaderRestartsWhenPartIsLongerThanRemote(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{
		{status: 416, start: -1, total: 5, body: "{}"},
		{status: 200, start: 0, total: 5, body: "hello"},
	}}
	sink := newFakeSink()
	sink.seed("/tmp/out.bin", "http://example.test/file", "hello!!")
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone {
		t.Fatalf("final = %+v", final)
	}
	if string(sink.finals["/tmp/out.bin"]) != "hello" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(source.offsets) != 2 || source.offsets[0] != 7 || source.offsets[1] != 0 {
		t.Fatalf("offsets = %v", source.offsets)
	}
}

func TestDownloaderFailureKeepsPart(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 200, start: 0, total: 5, body: "he", bodyErr: errors.New("boom")}}}
	sink := newFakeSink()
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateFailed || final.Path != "" {
		t.Fatalf("final = %+v", final)
	}
	if !strings.Contains(final.Message, "下载中断") {
		t.Fatalf("message = %q", final.Message)
	}
	if string(sink.parts["/tmp/out.bin"]) != "he" {
		t.Fatalf("part content = %q", sink.parts["/tmp/out.bin"])
	}
	if len(sink.finals) != 0 {
		t.Fatalf("failed download wrote final files: %v", sink.finals)
	}
}

func TestDownloaderStatusErrors(t *testing.T) {
	cases := []struct {
		status int
		want   string
	}{
		{404, "文件已不存在"},
		{410, "发送方文件已失效"},
		{500, "HTTP 500"},
	}
	for _, tc := range cases {
		source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: tc.status}}}
		sink := newFakeSink()
		downloader := NewDownloader(source, sink)
		events := newDownloadEvents()
		downloader.SetListener(events.listen)
		if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
			t.Fatalf("Start: %v", err)
		}
		final := waitFinal(t, events)
		downloader.Close()
		if final.State != DownloadStateFailed || !strings.Contains(final.Message, tc.want) {
			t.Errorf("status %d final = %+v, want message containing %q", tc.status, final, tc.want)
		}
	}
}

func TestDownloaderValidatesInput(t *testing.T) {
	downloader := NewDownloader(&fakeDownloadSource{}, newFakeSink())
	defer downloader.Close()
	if _, err := downloader.Start("ftp://example.test/file", "/tmp/out.bin"); !errors.Is(err, ErrBadURL) {
		t.Fatalf("ftp url = %v, want ErrBadURL", err)
	}
	if _, err := downloader.Start("/relative", "/tmp/out.bin"); !errors.Is(err, ErrBadURL) {
		t.Fatalf("relative url = %v, want ErrBadURL", err)
	}
	if _, err := downloader.Start("http://example.test/file", "  "); !errors.Is(err, ErrBadRequest) {
		t.Fatalf("empty path = %v, want ErrBadRequest", err)
	}
}

func TestDownloaderCloseCancels(t *testing.T) {
	source := &fakeDownloadSource{block: true, started: make(chan struct{})}
	sink := newFakeSink()
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	if _, err := downloader.Start("http://example.test/file", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	select {
	case <-source.started:
	case <-time.After(3 * time.Second):
		t.Fatal("source Get was not called")
	}
	closed := make(chan struct{})
	go func() {
		downloader.Close()
		close(closed)
	}()
	select {
	case <-closed:
	case <-time.After(3 * time.Second):
		t.Fatal("Close did not wait for the task")
	}
	all := events.all()
	found := false
	for _, event := range all {
		if event.State == DownloadStateFailed && strings.Contains(event.Message, "取消") {
			found = true
		}
	}
	if !found {
		t.Fatalf("events = %+v, want a cancelled failure", all)
	}
}

func TestDownloaderIgnoresPartFromAnotherSource(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{{status: 200, start: 0, total: 4, body: "BBBB"}}}
	sink := newFakeSink()
	sink.seed("/tmp/out.bin", "http://example.test/old", "AAAA")
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/new", "/tmp/out.bin"); err != nil {
		t.Fatalf("Start: %v", err)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone {
		t.Fatalf("final = %+v", final)
	}
	if string(sink.finals["/tmp/out.bin"]) != "BBBB" {
		t.Fatalf("final content = %q", sink.finals["/tmp/out.bin"])
	}
	if len(source.offsets) != 1 || source.offsets[0] != 0 {
		t.Fatalf("offsets = %v, want a fresh request from 0", source.offsets)
	}
}

func TestDownloaderRejectsBusyPath(t *testing.T) {
	source := &fakeDownloadSource{block: true, started: make(chan struct{})}
	downloader := NewDownloader(source, newFakeSink())
	if _, err := downloader.Start("http://example.test/a", "/tmp/out.bin"); err != nil {
		t.Fatalf("first Start: %v", err)
	}
	select {
	case <-source.started:
	case <-time.After(3 * time.Second):
		t.Fatal("first download did not reach the source")
	}
	if _, err := downloader.Start("http://example.test/b", "/tmp/out.bin"); !errors.Is(err, ErrPathBusy) {
		t.Fatalf("second Start on same path = %v, want ErrPathBusy", err)
	}
	downloader.Close()
}

func TestDownloaderReleasesPathAfterFinish(t *testing.T) {
	source := &fakeDownloadSource{calls: []fakeRemoteCall{
		{status: 200, start: 0, total: 2, body: "aa"},
		{status: 200, start: 0, total: 2, body: "bb"},
	}}
	sink := newFakeSink()
	downloader := NewDownloader(source, sink)
	events := newDownloadEvents()
	downloader.SetListener(events.listen)
	defer downloader.Close()

	if _, err := downloader.Start("http://example.test/a", "/tmp/out.bin"); err != nil {
		t.Fatalf("first Start: %v", err)
	}
	waitFinal(t, events)

	var secondErr error
	deadline := time.Now().Add(2 * time.Second)
	for {
		_, secondErr = downloader.Start("http://example.test/a", "/tmp/out.bin")
		if !errors.Is(secondErr, ErrPathBusy) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("save path was never released")
		}
		time.Sleep(5 * time.Millisecond)
	}
	if secondErr != nil {
		t.Fatalf("second Start: %v", secondErr)
	}
	final := waitFinal(t, events)
	if final.State != DownloadStateDone || string(sink.finals["/tmp/out.bin"]) != "bb" {
		t.Fatalf("second final = %+v, content %q", final, sink.finals["/tmp/out.bin"])
	}
}
