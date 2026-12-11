import { describe, expect, it } from 'vitest'
import { subscriptionIDFromPlaylistURL } from './subscription-url'

describe('subscriptionIDFromPlaylistURL', () => {
	it('取出并解码订阅 id', () => {
		const url = new URL(
			'http://127.0.0.1:12138/api/bf/subscriptions/abc%20123/playlist.m3u?inline=1',
		)
		expect(subscriptionIDFromPlaylistURL(url)).toBe('abc 123')
	})

	it('不是订阅地址返回 null', () => {
		expect(
			subscriptionIDFromPlaylistURL(new URL('http://example.com/list.m3u')),
		).toBeNull()
		expect(
			subscriptionIDFromPlaylistURL(
				new URL('http://127.0.0.1:12138/api/bf/subscriptions'),
			),
		).toBeNull()
	})
})
