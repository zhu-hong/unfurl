// Package bfzy parses a 暴风资源 detail page into its title and episode list.
// It is pure: the caller fetches the page and passes the bytes in.
package bfzy

import (
	"bytes"
	"errors"
	"fmt"
	"net/url"
	"strings"

	"golang.org/x/net/html"
)

// ErrNoPlaylist reports a page without a usable bfzym3u8 playlist section.
var ErrNoPlaylist = errors.New("no bfzym3u8 playlist")

// Episode is one entry of the bfzym3u8 playlist.
type Episode struct {
	Name string
	URL  string
}

// Page is what the tool needs from a detail page.
type Page struct {
	Title    string
	Episodes []Episode
}

// Parse extracts the title and episodes from a detail page. pageURL is the
// address the body was finally served from, used to resolve relative links.
func Parse(body []byte, pageURL *url.URL) (Page, error) {
	body = bytes.TrimPrefix(body, []byte("\xef\xbb\xbf"))
	doc, err := html.Parse(bytes.NewReader(body))
	if err != nil {
		return Page{}, fmt.Errorf("parse html: %w", err)
	}

	section := findSection(doc)
	if section == nil {
		return Page{}, ErrNoPlaylist
	}

	var episodes []Episode
	walk(section, func(node *html.Node) {
		if node.Type != html.ElementNode || node.Data != "input" {
			return
		}
		if attr(node, "name") != "copy_bfzym3u8[]" {
			return
		}
		name, rawURL, ok := strings.Cut(attr(node, "value"), "$")
		if !ok {
			return
		}
		name = strings.TrimSpace(name)
		rawURL = strings.TrimSpace(rawURL)
		if rawURL == "" {
			return
		}
		episodeURL, err := parseEpisodeURL(rawURL, pageURL)
		if err != nil {
			return
		}
		if name == "" {
			name = fmt.Sprintf("第%d集", len(episodes)+1)
		}
		episodes = append(episodes, Episode{Name: name, URL: episodeURL})
	})
	if len(episodes) == 0 {
		return Page{}, ErrNoPlaylist
	}

	return Page{Title: pageTitle(doc), Episodes: episodes}, nil
}

// findSection returns the first div whose classes include playlist, wbox and
// bfzym3u8, in document order.
func findSection(root *html.Node) *html.Node {
	var found *html.Node
	walk(root, func(node *html.Node) {
		if found != nil || node.Type != html.ElementNode || node.Data != "div" {
			return
		}
		classes := strings.Fields(attr(node, "class"))
		if contains(classes, "playlist") && contains(classes, "wbox") && contains(classes, "bfzym3u8") {
			found = node
		}
	})
	return found
}

// pageTitle reads <title> and cuts the site's suffixes off it.
func pageTitle(doc *html.Node) string {
	var raw string
	walk(doc, func(node *html.Node) {
		if raw == "" && node.Type == html.ElementNode && node.Data == "title" {
			raw = textContent(node)
		}
	})
	title := strings.TrimSpace(raw)
	for _, suffix := range []string{"详情介绍", "在线观看"} {
		if index := strings.Index(title, suffix); index > 0 {
			return strings.TrimSpace(title[:index])
		}
	}
	if index := strings.LastIndex(title, " - "); index > 0 {
		return strings.TrimSpace(title[:index])
	}
	return title
}

// parseEpisodeURL resolves raw against the page and keeps only http(s).
func parseEpisodeURL(rawURL string, pageURL *url.URL) (string, error) {
	parsed, err := url.Parse(rawURL)
	if err != nil {
		return "", err
	}
	if pageURL != nil {
		parsed = pageURL.ResolveReference(parsed)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("unsupported scheme %q", parsed.Scheme)
	}
	if parsed.Host == "" {
		return "", errors.New("missing host")
	}
	return parsed.String(), nil
}

func walk(node *html.Node, fn func(*html.Node)) {
	fn(node)
	for child := node.FirstChild; child != nil; child = child.NextSibling {
		walk(child, fn)
	}
}

func textContent(node *html.Node) string {
	var builder strings.Builder
	walk(node, func(current *html.Node) {
		if current.Type == html.TextNode {
			builder.WriteString(current.Data)
		}
	})
	return builder.String()
}

func attr(node *html.Node, key string) string {
	for _, attribute := range node.Attr {
		if attribute.Key == key {
			return attribute.Val
		}
	}
	return ""
}

func contains(values []string, target string) bool {
	for _, value := range values {
		if value == target {
			return true
		}
	}
	return false
}
