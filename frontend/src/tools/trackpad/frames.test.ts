import { describe, expect, it } from 'vitest'
import { parseTrackpadFrame } from './frames'

describe('parseTrackpadFrame', () => {
	it('解析确认和 pong 帧', () => {
		expect(parseTrackpadFrame('{"type":"typed","chars":5}')).toEqual({
			type: 'typed',
			chars: 5,
		})
		expect(parseTrackpadFrame('{"type":"keyed","key":"enter"}')).toEqual({
			type: 'keyed',
			key: 'enter',
		})
		expect(parseTrackpadFrame('{"type":"pong"}')).toEqual({ type: 'pong' })
		expect(parseTrackpadFrame('{"type":"awake"}')).toEqual({ type: 'awake' })
	})

	it('解析错误帧', () => {
		expect(
			parseTrackpadFrame(
				'{"type":"error","code":"trackpad_input_failed","message":"失败"}',
			),
		).toEqual({
			type: 'error',
			code: 'trackpad_input_failed',
			message: '失败',
		})
	})

	it('拒绝坏 JSON、非对象和未知类型', () => {
		for (const raw of [
			'not json',
			'null',
			'[]',
			'{"type":"unknown"}',
			'{"type":"typed","chars":"5"}',
			'{"type":"keyed","key":1}',
			'{"type":"error","code":"x"}',
		]) {
			expect(parseTrackpadFrame(raw)).toBeNull()
		}
	})
})
