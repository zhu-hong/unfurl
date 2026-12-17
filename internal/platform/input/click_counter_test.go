package input

import (
	"testing"
	"time"
)

func TestClickCounter(t *testing.T) {
	var counter clickCounter
	start := time.Unix(1_000, 0)

	if got := counter.next("left", 100, 200, start, 500*time.Millisecond); got != 1 {
		t.Fatalf("first click clickState = %d, want 1", got)
	}
	if got := counter.next("left", 102, 198, start.Add(300*time.Millisecond), 500*time.Millisecond); got != 2 {
		t.Fatalf("second click inside interval clickState = %d, want 2", got)
	}
	if got := counter.next("left", 101, 199, start.Add(600*time.Millisecond), 500*time.Millisecond); got != 3 {
		t.Fatalf("third click clickState = %d, want 3", got)
	}
	if got := counter.next("left", 101, 199, start.Add(1_200*time.Millisecond), 500*time.Millisecond); got != 1 {
		t.Fatalf("clickState after interval = %d, want 1", got)
	}
	if got := counter.next("left", 110, 199, start.Add(1_300*time.Millisecond), 500*time.Millisecond); got != 1 {
		t.Fatalf("clickState after position change = %d, want 1", got)
	}
	if got := counter.next("right", 110, 199, start.Add(1_350*time.Millisecond), 500*time.Millisecond); got != 1 {
		t.Fatalf("clickState for a different button = %d, want 1", got)
	}

	counter.reset("left")
	if got := counter.next("left", 110, 199, start.Add(1_400*time.Millisecond), 500*time.Millisecond); got != 1 {
		t.Fatalf("clickState after reset = %d, want 1", got)
	}
}
