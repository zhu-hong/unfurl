import { describe, expect, it } from 'vitest'
import { composeTitle, describeSourceURL } from './title'

describe('describeSourceURL', () => {
	it('IPTV 用固定名称', () => {
		expect(
			describeSourceURL(new URL('http://192.168.2.100:1905/interface.m3u')),
		).toEqual({ label: 'IPTV', subscriptionID: null })
	})

	it('订阅列表先留空并给出订阅 id', () => {
		const url = new URL(
			'http://127.0.0.1:12138/api/bf/subscriptions/abc%20123/playlist.m3u?inline=1',
		)
		expect(describeSourceURL(url)).toEqual({
			label: '',
			subscriptionID: 'abc 123',
		})
	})

	it('去广告地址用源地址的主机路径', () => {
		const source = 'http://hls.example.com/live/index.m3u8'
		const url = new URL(
			`http://127.0.0.1:12138/api/bf/adblock/playlist?url=${encodeURIComponent(source)}`,
		)
		expect(describeSourceURL(url)).toEqual({
			label: 'hls.example.com/live/index.m3u8',
			subscriptionID: null,
		})
	})

	it('普通媒体地址用主机加路径', () => {
		const url = new URL('https://cdn.example.com/a/index.m3u8')
		expect(describeSourceURL(url).label).toBe('cdn.example.com/a/index.m3u8')
	})

	it('太长的地址截断', () => {
		const label = describeSourceURL(
			new URL(`https://cdn.example.com/${'a'.repeat(100)}.m3u8`),
		).label
		expect(label).toHaveLength(60)
		expect(label.endsWith('…')).toBe(true)
	})
})

describe('composeTitle', () => {
	it('拼来源和当前项', () => {
		expect(composeTitle('IPTV', 'CCTV1综合')).toBe('IPTV · CCTV1综合')
	})

	it('缺来源时只显示当前项', () => {
		expect(composeTitle('', '第 3 集')).toBe('第 3 集')
	})

	it('两边都为空时回退到播放器', () => {
		expect(composeTitle('', '')).toBe('播放器')
	})
})
