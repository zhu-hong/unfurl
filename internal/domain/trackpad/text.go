package trackpad

import (
	"unicode/utf16"

	"github.com/rivo/uniseg"
)

// MaxTextChunkUTF16 是单个键盘事件承载的 UTF-16 单元上限。
const MaxTextChunkUTF16 = 16

// UTF16Length 返回文字按 UTF-16 编码后的单元数，和服务端的 2000 上限一致。
func UTF16Length(text string) int {
	return len(utf16.Encode([]rune(text)))
}

// SplitText 把文字按字素簇切成不超过 maxUnits 个 UTF-16 单元的块。
// 换行单独成块，避免一个事件里出现换行后后续内容被部分输入法吞掉；
// 超大簇才会退到按码点边界切分，且不会拆开代理对。
func SplitText(text string, maxUnits int) [][]uint16 {
	if text == "" || maxUnits <= 0 {
		return nil
	}

	chunks := make([][]uint16, 0, len(text)/16+1)
	current := make([]uint16, 0, maxUnits)
	flush := func() {
		if len(current) == 0 {
			return
		}
		chunks = append(chunks, append([]uint16(nil), current...))
		current = current[:0]
	}

	graphemes := uniseg.NewGraphemes(text)
	for graphemes.Next() {
		runes := graphemes.Runes()
		units := utf16.Encode(runes)

		if isLineBreak(runes) {
			flush()
			chunks = append(chunks, append([]uint16(nil), units...))
			continue
		}

		if len(units) > maxUnits {
			flush()
			for _, r := range runes {
				encoded := utf16.Encode([]rune{r})
				if len(current) > 0 && len(current)+len(encoded) > maxUnits {
					flush()
				}
				current = append(current, encoded...)
			}
			continue
		}

		if len(current) > 0 && len(current)+len(units) > maxUnits {
			flush()
		}
		current = append(current, units...)
	}
	flush()
	return chunks
}

func isLineBreak(runes []rune) bool {
	if len(runes) == 0 {
		return false
	}
	for _, r := range runes {
		if r != '\n' && r != '\r' {
			return false
		}
	}
	return true
}
