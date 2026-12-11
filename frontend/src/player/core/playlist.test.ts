import { describe, expect, it, vi } from 'vitest'
import {
	classifySource,
	HLS_MIME,
	mediaTypeFor,
	parseEpisodes,
} from './playlist'

const base = new URL('http://example.com/list/playlist.m3u')

describe('parseEpisodes', () => {
	it('按集名和相对地址解析', () => {
		const text = [
			'#EXTM3U',
			'#EXTINF:-1 tvg-id="a",第一集',
			'http://cdn.example.com/1/index.m3u8',
			'#EXTINF:-1,第二集',
			'./2/index.m3u8',
		].join('\n')

		const episodes = parseEpisodes(text, base)
		expect(episodes.map((episode) => episode.name)).toEqual([
			'第一集',
			'第二集',
		])
		expect(episodes[1]?.url).toBe('http://example.com/list/2/index.m3u8')
	})

	it('处理 BOM、空行和注释', () => {
		const text =
			'\uFEFF#EXTM3U\r\n\r\n# 注释\r\n#EXTINF:-1,第一集\r\nhttp://a/1.m3u8\r\n'
		expect(parseEpisodes(text, base)).toEqual([
			{ name: '第一集', url: 'http://a/1.m3u8' },
		])
	})

	it('引号里的逗号不切断集名', () => {
		const text =
			'#EXTINF:-1 tvg-name="第一季,上" group-title="剧集,1",第一集\nhttp://a/1.m3u8'
		expect(parseEpisodes(text, base)[0]?.name).toBe('第一集')
	})

	it('没有集名时按序号补齐', () => {
		const text = 'http://a/1.m3u8\nhttp://a/2.m3u8'
		expect(parseEpisodes(text, base).map((episode) => episode.name)).toEqual([
			'第 1 集',
			'第 2 集',
		])
	})

	it('跳过解析不了的地址', () => {
		// 这条用例本来就会走到 console.warn，别让它污染测试输出。
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
		const text =
			'#EXTINF:-1,坏地址\nhttp://[::1\n#EXTINF:-1,好地址\nhttp://a/1.m3u8'
		expect(parseEpisodes(text, base).map((episode) => episode.name)).toEqual([
			'好地址',
		])
		warn.mockRestore()
	})

	it('空内容返回空数组', () => {
		expect(parseEpisodes('', base)).toEqual([])
	})
})

describe('classifySource', () => {
	it('.m3u 是扩展列表', () => {
		expect(classifySource(new URL('http://example.com/list.m3u?x=1'))).toBe(
			'playlist',
		)
	})

	it('本机 /api/ 地址直接交给播放器', () => {
		expect(
			classifySource(
				new URL('http://127.0.0.1:12138/api/bf/adblock/playlist?url=x'),
			),
		).toBe('media')
	})

	it('订阅导出地址仍然按列表解析', () => {
		expect(
			classifySource(
				new URL(
					'http://127.0.0.1:12138/api/bf/subscriptions/a/playlist.m3u?inline=1',
				),
			),
		).toBe('playlist')
	})

	it('已知媒体扩展名直接播', () => {
		expect(
			classifySource(new URL('https://cdn.example.com/a/index.m3u8')),
		).toBe('media')
		expect(classifySource(new URL('https://cdn.example.com/a.mp4'))).toBe(
			'media',
		)
	})

	it('认不出后缀的地址交给嗅探', () => {
		expect(
			classifySource(new URL('http://example.com/get.php?type=m3u_plus')),
		).toBe('playlist')
	})

	it('分片地址不当作可直接播放', () => {
		expect(classifySource(new URL('https://cdn.example.com/a.ts'))).toBe(
			'playlist',
		)
	})
})

describe('mediaTypeFor', () => {
	it('原生视频给对应 MIME', () => {
		expect(mediaTypeFor(new URL('https://cdn.example.com/a.mp4'))).toEqual({
			type: 'video/mp4',
			hls: false,
		})
		expect(mediaTypeFor(new URL('https://cdn.example.com/a.webm'))).toEqual({
			type: 'video/webm',
			hls: false,
		})
	})

	it('HLS 清单和认不出后缀的地址都按 HLS', () => {
		expect(
			mediaTypeFor(new URL('https://cdn.example.com/a/index.m3u8')),
		).toEqual({ type: HLS_MIME, hls: true })
		expect(mediaTypeFor(new URL('https://cdn.example.com/live'))).toEqual({
			type: HLS_MIME,
			hls: true,
		})
	})
})
