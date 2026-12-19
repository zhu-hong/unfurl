package chatfile

import "encoding/binary"

const (
	// SampledHashThreshold is the largest file hashed in full. Larger files use
	// the sampled digest below, trading exactness for much less reading.
	SampledHashThreshold int64 = 32 << 20
	// HashSampleBlockSize is the fixed sampling window for large-file hashes. It
	// is independent of the 16 MiB upload chunk size.
	HashSampleBlockSize int64 = 4 << 20
	// HashSampleSize is the head/middle/tail block sampled from each middle window.
	HashSampleSize int64 = 4 << 10

	sampledHashDomain = "unfurl-sampled-sha256-v1\n"
)

// HashRange is one byte range of a file that contributes to its sampled digest.
type HashRange struct {
	Offset int64
	Length int64
}

// UsesSampledHash reports whether size uses the large-file sampled digest.
func UsesSampledHash(size int64) bool {
	return size > SampledHashThreshold
}

// SampledHashPreamble returns the domain-separated size header for the sampled
// digest. Small files keep the plain SHA-256 of their bytes.
func SampledHashPreamble(size int64) []byte {
	prefix := []byte(sampledHashDomain)
	out := make([]byte, len(prefix)+8)
	copy(out, prefix)
	binary.BigEndian.PutUint64(out[len(prefix):], uint64(size))
	return out
}

// SampleHashRanges returns the byte ranges hashed for a large file, in file
// order: the full first sampling window, then head/middle/tail blocks of every
// middle window, then the full last window. It returns nil for sizes that use
// the full hash. Sampling windows are fixed 4 MiB and unrelated to upload chunks.
func SampleHashRanges(size int64) []HashRange {
	if !UsesSampledHash(size) {
		return nil
	}
	blocks := (size + HashSampleBlockSize - 1) / HashSampleBlockSize
	ranges := make([]HashRange, 0, int(2+(blocks-2)*3))
	ranges = append(ranges, HashRange{Offset: 0, Length: HashSampleBlockSize})
	for index := int64(1); index < blocks-1; index++ {
		start := index * HashSampleBlockSize
		ranges = append(ranges,
			HashRange{Offset: start, Length: HashSampleSize},
			HashRange{Offset: start + HashSampleBlockSize/2 - HashSampleSize/2, Length: HashSampleSize},
			HashRange{Offset: start + HashSampleBlockSize - HashSampleSize, Length: HashSampleSize},
		)
	}
	lastStart := (blocks - 1) * HashSampleBlockSize
	ranges = append(ranges, HashRange{Offset: lastStart, Length: size - lastStart})
	return ranges
}
