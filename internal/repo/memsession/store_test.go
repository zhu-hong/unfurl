package memsession_test

import (
	"testing"
	"time"

	"local/unfurl/internal/repo/memsession"
	"local/unfurl/internal/usecase/hlsfilter"
)

func TestStoreExpiresSessions(t *testing.T) {
	now := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	store := memsession.New(time.Minute, func() time.Time { return now })
	store.Save(hlsfilter.Session{
		ID:        "a",
		SourceURL: "https://example.com/i.m3u8",
		Playlist:  []byte("x"),
		CreatedAt: now,
	})

	if _, ok := store.Get("a"); !ok {
		t.Fatal("fresh session missing")
	}

	now = now.Add(time.Minute)
	if _, ok := store.Get("a"); ok {
		t.Fatal("expired session returned")
	}
}
