package trackpad

import (
	"errors"
	"testing"
	"time"

	domaintrackpad "local/unfurl/internal/domain/trackpad"
)

func noWarn(string, ...any) {}

func TestDisplaySleepGateSuppressesWakingBurst(t *testing.T) {
	now := time.Unix(1_000, 0)
	asleep := true
	wakeCalls := 0
	gate := &displaySleepGate{
		allAsleep: func() (bool, error) { return asleep, nil },
		declareUserActivity: func() error {
			wakeCalls++
			asleep = false
			return nil
		},
		now:  func() time.Time { return now },
		warn: noWarn,
	}

	if !gate.shouldSuppressInput() {
		t.Fatal("input that wakes the display must be suppressed")
	}
	if wakeCalls != 1 {
		t.Fatalf("wake calls = %d, want 1", wakeCalls)
	}
	now = now.Add(100 * time.Millisecond)
	if !gate.shouldSuppressInput() {
		t.Fatal("the rest of the waking burst must stay suppressed")
	}
	if wakeCalls != 1 {
		t.Fatalf("wake calls inside the same burst = %d, want 1", wakeCalls)
	}
	now = now.Add(displayInputBurstGap)
	if gate.shouldSuppressInput() {
		t.Fatal("a new burst after the display wakes must be accepted")
	}
}

func TestDisplaySleepGateChecksStateOncePerAwakeBurst(t *testing.T) {
	now := time.Unix(2_000, 0)
	checks := 0
	gate := &displaySleepGate{
		allAsleep: func() (bool, error) {
			checks++
			return false, nil
		},
		declareUserActivity: func() error {
			t.Fatal("user activity must not be declared while displays are awake")
			return nil
		},
		now:  func() time.Time { return now },
		warn: noWarn,
	}

	if gate.shouldSuppressInput() {
		t.Fatal("awake displays must not suppress input")
	}
	for range 4 {
		now = now.Add(50 * time.Millisecond)
		if gate.shouldSuppressInput() {
			t.Fatal("input in the same awake burst must not be suppressed")
		}
	}
	if checks != 1 {
		t.Fatalf("display state checks in one burst = %d, want 1", checks)
	}
	now = now.Add(displayInputBurstGap)
	if gate.shouldSuppressInput() {
		t.Fatal("a later awake burst must also be accepted")
	}
	if checks != 2 {
		t.Fatalf("display state checks after a gap = %d, want 2", checks)
	}
}

func TestDisplaySleepGateRetriesWakeAtMostOncePerSecond(t *testing.T) {
	now := time.Unix(3_000, 0)
	wakeCalls := 0
	gate := &displaySleepGate{
		allAsleep: func() (bool, error) { return true, nil },
		declareUserActivity: func() error {
			wakeCalls++
			return nil
		},
		now:  func() time.Time { return now },
		warn: noWarn,
	}

	if !gate.shouldSuppressInput() || wakeCalls != 1 {
		t.Fatalf("first asleep input: suppress should be true, wakeCalls = %d, want 1", wakeCalls)
	}
	now = now.Add(displayInputBurstGap)
	if !gate.shouldSuppressInput() || wakeCalls != 1 {
		t.Fatalf("retry within one second must not call wake again; wakeCalls = %d", wakeCalls)
	}
	now = now.Add(displayInputBurstGap)
	if !gate.shouldSuppressInput() || wakeCalls != 1 {
		t.Fatalf("retry at 600ms must not call wake again; wakeCalls = %d", wakeCalls)
	}
	now = now.Add(displayWakeRetryInterval)
	if !gate.shouldSuppressInput() || wakeCalls != 2 {
		t.Fatalf("retry after one second must call wake again; wakeCalls = %d", wakeCalls)
	}
}

func TestDisplaySleepGateRearmsAfterAnotherSleep(t *testing.T) {
	now := time.Unix(4_000, 0)
	asleep := true
	wakeCalls := 0
	gate := &displaySleepGate{
		allAsleep: func() (bool, error) { return asleep, nil },
		declareUserActivity: func() error {
			wakeCalls++
			asleep = false
			return nil
		},
		now:  func() time.Time { return now },
		warn: noWarn,
	}

	if !gate.shouldSuppressInput() {
		t.Fatal("asleep display should suppress the waking burst")
	}
	now = now.Add(displayInputBurstGap)
	if gate.shouldSuppressInput() {
		t.Fatal("awake display should accept a new burst")
	}
	asleep = true
	now = now.Add(displayInputBurstGap)
	if !gate.shouldSuppressInput() {
		t.Fatal("a later sleep episode should suppress input again")
	}
	if wakeCalls != 2 {
		t.Fatalf("wake calls after rearming = %d, want 2", wakeCalls)
	}
}

func TestDisplaySleepGateHandlesDisplayErrors(t *testing.T) {
	now := time.Unix(5_000, 0)
	warnings := 0
	gate := &displaySleepGate{
		allAsleep: func() (bool, error) { return false, errors.New("display query failed") },
		declareUserActivity: func() error {
			t.Fatal("wake must not be called when display state is unknown")
			return nil
		},
		now: func() time.Time { return now },
		warn: func(string, ...any) {
			warnings++
		},
	}
	if gate.shouldSuppressInput() {
		t.Fatal("a display state error must fall back to normal input")
	}
	if warnings != 1 {
		t.Fatalf("display state warnings = %d, want 1", warnings)
	}

	gate.allAsleep = func() (bool, error) { return true, nil }
	gate.declareUserActivity = func() error { return errors.New("wake failed") }
	now = now.Add(displayInputBurstGap)
	if !gate.shouldSuppressInput() {
		t.Fatal("input must stay suppressed when waking the display fails")
	}
	if warnings != 2 {
		t.Fatalf("wake warnings = %d, want 2", warnings)
	}
}

func TestHandleSuppressesInputForDisplayWake(t *testing.T) {
	input := &fakeInput{supported: true, trusted: true, displaysAsleep: true}
	svc := startService(t, input)
	now := time.Unix(6_000, 0)
	svc.displaySleep.now = func() time.Time { return now }
	svc.displaySleep.warn = noWarn
	id := joinSession(t, svc, &fakeConn{})

	ack, err := svc.Handle(id, domaintrackpad.Command{
		Type: domaintrackpad.CommandText,
		Text: "唤醒后重发",
	})
	if err != nil {
		t.Fatalf("text while display asleep: %v", err)
	}
	if !ack.Awake || ack.TextChars != 0 {
		t.Fatalf("awake ack = %+v, want Awake only", ack)
	}
	if len(input.chunks) != 0 || len(input.clicks) != 0 {
		t.Fatalf("input injected while waking display: chunks=%d clicks=%v",
			len(input.chunks), input.clicks)
	}
	if input.wakeCalls != 1 {
		t.Fatalf("wake calls = %d, want 1", input.wakeCalls)
	}

	now = now.Add(displayInputBurstGap)
	if _, err := svc.Handle(id, domaintrackpad.Command{
		Type:   domaintrackpad.CommandClick,
		Button: domaintrackpad.ButtonLeft,
	}); err != nil {
		t.Fatalf("click after wake: %v", err)
	}
	if len(input.clicks) != 1 || input.clicks[0] != "left" {
		t.Fatalf("clicks after wake = %v, want [left]", input.clicks)
	}
}
