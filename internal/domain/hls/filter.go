package hls

import (
	"net/url"
	"path"
	"strings"
)

// WarningRuleMismatch reports that the ad rule would have removed most of the
// playlist, which means the rule does not fit this source. Nothing is removed
// in that case: a wrong deletion costs more than a missed ad.
const WarningRuleMismatch = "rule_mismatch"

// FilterOptions tunes the ad rule.
type FilterOptions struct {
	// Keywords match segment URIs case-insensitively.
	Keywords []string
}

// Report summarises what Filter did.
type Report struct {
	Segments       int
	Kept           int
	Dropped        int
	SourceDuration float64
	KeptDuration   float64
	Warnings       []string
}

// Filter removes ad segments from a media playlist and reports what it
// removed. A segment is an ad when its directory differs from the playlist's
// own directory, or when its URI contains one of the configured keywords. When
// the rule would drop more than half the playlist it drops nothing and
// appends WarningRuleMismatch instead.
func Filter(m *Media, opts FilterOptions) (*Media, Report) {
	if m == nil {
		return nil, Report{}
	}

	playlistDir := ""
	if m.Base != nil {
		playlistDir = path.Dir(m.Base.Path)
	}
	keywords := make([]string, 0, len(opts.Keywords))
	for _, keyword := range opts.Keywords {
		if keyword = strings.ToLower(strings.TrimSpace(keyword)); keyword != "" {
			keywords = append(keywords, keyword)
		}
	}

	dropped := make([]bool, len(m.Items))
	var report Report
	for i, item := range m.Items {
		if item.Segment == nil {
			continue
		}
		report.Segments++
		report.SourceDuration += item.Segment.Duration
		if isAdSegment(item.Segment.URI, playlistDir, keywords) {
			dropped[i] = true
			report.Dropped++
		} else {
			report.KeptDuration += item.Segment.Duration
		}
	}
	report.Kept = report.Segments - report.Dropped

	if report.Segments > 0 && report.Dropped*2 > report.Segments {
		kept := &Media{
			Items:   append([]Item(nil), m.Items...),
			EndList: m.EndList,
			Base:    m.Base,
		}
		report.Dropped = 0
		report.Kept = report.Segments
		report.KeptDuration = report.SourceDuration
		report.Warnings = append(report.Warnings, WarningRuleMismatch)
		return kept, report
	}

	items := make([]Item, 0, len(m.Items))
	for i, item := range m.Items {
		switch {
		case item.Segment != nil && !dropped[i]:
			items = append(items, item)
		case item.Segment != nil:
			// Ad segment: drop it together with its EXTINF.
		case item.Tag == "#EXT-X-DISCONTINUITY" && discontinuityTouchesAd(m.Items, dropped, i):
			// The marker only existed to reset timestamps around the ad block.
		default:
			items = append(items, item)
		}
	}

	return &Media{Items: items, EndList: m.EndList, Base: m.Base}, report
}

func isAdSegment(uri, playlistDir string, keywords []string) bool {
	lower := strings.ToLower(uri)
	for _, keyword := range keywords {
		if strings.Contains(lower, keyword) {
			return true
		}
	}
	if playlistDir == "" {
		return false
	}
	parsed, err := url.Parse(uri)
	if err != nil {
		return false
	}
	return path.Dir(parsed.Path) != playlistDir
}

// discontinuityTouchesAd reports whether the nearest segment before or after
// the marker at index was dropped.
func discontinuityTouchesAd(items []Item, dropped []bool, index int) bool {
	for i := index - 1; i >= 0; i-- {
		if items[i].Segment != nil {
			if dropped[i] {
				return true
			}
			break
		}
	}
	for i := index + 1; i < len(items); i++ {
		if items[i].Segment != nil {
			return dropped[i]
		}
	}
	return false
}
