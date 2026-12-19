package chatfile

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"
)

func TestHashModeThreshold(t *testing.T) {
	cases := []struct {
		size    int64
		sampled bool
	}{
		{0, false},
		{ChunkSize, false},
		{SampledHashThreshold, false},
		{SampledHashThreshold + 1, true},
		{8 << 30, true},
	}
	for _, tc := range cases {
		if got := UsesSampledHash(tc.size); got != tc.sampled {
			t.Errorf("UsesSampledHash(%d) = %v, want %v", tc.size, got, tc.sampled)
		}
		if tc.sampled && SampleHashRanges(tc.size) == nil {
			t.Errorf("SampleHashRanges(%d) = nil", tc.size)
		}
		if !tc.sampled && SampleHashRanges(tc.size) != nil {
			t.Errorf("SampleHashRanges(%d) should be nil for full hash", tc.size)
		}
	}
}

func TestSampleHashRangesAreOrderedAndInsideFile(t *testing.T) {
	for _, size := range []int64{SampledHashThreshold + 1, 36 << 20, 40<<20 + 12345} {
		ranges := SampleHashRanges(size)
		blocks := (size + HashSampleBlockSize - 1) / HashSampleBlockSize
		wantCount := int(1 + (blocks-2)*3 + 1)
		if len(ranges) != wantCount {
			t.Fatalf("size %d: %d ranges, want %d", size, len(ranges), wantCount)
		}
		if ranges[0].Offset != 0 || ranges[0].Length != HashSampleBlockSize {
			t.Errorf("size %d: first range = %+v", size, ranges[0])
		}
		last := ranges[len(ranges)-1]
		lastStart := (blocks - 1) * HashSampleBlockSize
		if last.Offset != lastStart || last.Length != size-lastStart {
			t.Errorf("size %d: last range = %+v, want offset %d length %d", size, last, lastStart, size-lastStart)
		}
		var priorEnd int64
		for _, span := range ranges {
			if span.Offset < priorEnd {
				t.Errorf("size %d: range %+v overlaps previous end %d", size, span, priorEnd)
			}
			if span.Length <= 0 || span.Offset+span.Length > size {
				t.Errorf("size %d: range %+v outside file", size, span)
			}
			priorEnd = span.Offset + span.Length
		}
		if len(ranges) > 4 {
			head := ranges[1]
			if head.Offset != HashSampleBlockSize || head.Length != HashSampleSize {
				t.Errorf("size %d: middle head = %+v", size, head)
			}
			mid := ranges[2]
			wantMid := HashSampleBlockSize + HashSampleBlockSize/2 - HashSampleSize/2
			if mid.Offset != wantMid || mid.Length != HashSampleSize {
				t.Errorf("size %d: middle center = %+v, want offset %d", size, mid, wantMid)
			}
			tail := ranges[3]
			wantTail := 2*HashSampleBlockSize - HashSampleSize
			if tail.Offset != wantTail || tail.Length != HashSampleSize {
				t.Errorf("size %d: middle tail = %+v, want offset %d", size, tail, wantTail)
			}
		}
	}
	// 以 8 GiB 为例：4 MiB first + 4 MiB last + 2046 middle sampling windows * 12 KiB.
	var total int64
	for _, span := range SampleHashRanges(8 << 30) {
		total += span.Length
	}
	if total != 33_529_856 {
		t.Errorf("8 GiB sampled bytes = %d, want 33529856", total)
	}
}

func TestSampledHashPreamble(t *testing.T) {
	const size = int64(33_554_433)
	header := SampledHashPreamble(size)
	if len(header) != len("unfurl-sampled-sha256-v1\n")+8 {
		t.Fatalf("preamble length = %d", len(header))
	}
	if string(header[:len(header)-8]) != "unfurl-sampled-sha256-v1\n" {
		t.Fatalf("preamble prefix = %q", header[:len(header)-8])
	}
	want := []byte{0, 0, 0, 0, 2, 0, 0, 1}
	if string(header[len(header)-8:]) != string(want) {
		t.Fatalf("preamble size bytes = %v, want %v", header[len(header)-8:], want)
	}
}

// TestSampledHashVector fixes one cross-language vector. The same pattern
// content and expected digest are asserted by frontend/src/lib/chat-hash-plan.test.ts.
func TestSampledHashVector(t *testing.T) {
	const want = "4eebd7dc4c98d7b739d62720674a4a40205ce09d5b4e9e7c3dad9d073b0466bd"
	size := SampledHashThreshold + 1
	data := make([]byte, size)
	for i := range data {
		data[i] = byte(i % 251)
	}
	hasher := sha256.New()
	hasher.Write(SampledHashPreamble(size))
	for _, span := range SampleHashRanges(size) {
		hasher.Write(data[span.Offset : span.Offset+span.Length])
	}
	if got := hex.EncodeToString(hasher.Sum(nil)); got != want {
		t.Fatalf("sampled vector = %s, want %s", got, want)
	}
}
