// Package remotehttp fetches remote documents (playlists and HTML pages) over
// HTTP with the headers a browser would send, so sources that check them still
// answer.
package remotehttp

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"time"
)

// userAgent is a current desktop Chrome string. Some sources reject empty or
// bot-looking agents.
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

// maxRedirects bounds a redirect chain, matching the design's five.
const maxRedirects = 5

// maxPlaylistSize caps the body. A real playlist is a few hundred kilobytes;
// anything past this is an error page or a runaway response.
const maxPlaylistSize = 4 << 20

// Fetcher downloads playlists.
type Fetcher struct {
	client *http.Client
}

// New builds a fetcher around client.
func New(client *http.Client) *Fetcher {
	return &Fetcher{client: client}
}

// NewClient builds the HTTP client the app uses for playlists: a bounded
// timeout and a bounded redirect chain.
func NewClient(timeout time.Duration) *http.Client {
	return &http.Client{
		Timeout: timeout,
		CheckRedirect: func(_ *http.Request, via []*http.Request) error {
			if len(via) >= maxRedirects {
				return fmt.Errorf("stopped after %d redirects", maxRedirects)
			}
			return nil
		},
	}
}

// Fetch returns the body and the URL it was finally served from, which is what
// relative segment URIs resolve against.
func (f *Fetcher) Fetch(ctx context.Context, rawURL string) ([]byte, *url.URL, error) {
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, nil, fmt.Errorf("build request: %w", err)
	}
	request.Header.Set("User-Agent", userAgent)
	request.Header.Set("Referer", origin(rawURL))

	response, err := f.client.Do(request)
	if err != nil {
		return nil, nil, fmt.Errorf("get playlist: %w", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusOK {
		return nil, nil, fmt.Errorf("get playlist: unexpected status %d", response.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(response.Body, maxPlaylistSize+1))
	if err != nil {
		return nil, nil, fmt.Errorf("read playlist: %w", err)
	}
	if len(body) > maxPlaylistSize {
		return nil, nil, fmt.Errorf("read playlist: body exceeds %d bytes", maxPlaylistSize)
	}

	return body, response.Request.URL, nil
}

// origin returns scheme://host/ for the referer header, or the raw URL when it
// cannot be parsed.
func origin(rawURL string) string {
	parsed, err := url.Parse(rawURL)
	if err != nil || parsed.Host == "" {
		return rawURL
	}
	return parsed.Scheme + "://" + parsed.Host + "/"
}
