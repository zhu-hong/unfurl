import { describe, expect, it } from 'vitest'
import { fileExtensionTag, fileKind } from './file-kind'

describe('fileKind', () => {
	it('按扩展名判断常见文件类型', () => {
		expect(fileKind('report.pdf', '')).toBe('pdf')
		expect(fileKind('photo.JPG', '')).toBe('image')
		expect(fileKind('archive.tar.gz', '')).toBe('archive')
		expect(fileKind('notes.md', '')).toBe('doc')
		expect(fileKind('doc.docx', '')).toBe('doc')
		expect(fileKind('unknown.bin', '')).toBe('other')
		expect(fileKind('noext', '')).toBe('other')
	})
	it('扩展名无法判断时用 MIME 兜底', () => {
		expect(fileKind('noext', 'image/png')).toBe('image')
		expect(fileKind('noext', 'application/pdf')).toBe('pdf')
	})
	it('页面文件和文档扩展名', () => {
		expect(fileKind('slides.pages', '')).toBe('doc')
		expect(fileKind('表格.xlsx', '')).toBe('doc')
		expect(fileKind('plan.KEY', '')).toBe('doc')
	})
})

describe('fileExtensionTag', () => {
	it('取最后一个扩展名并转大写', () => {
		expect(fileExtensionTag('report.pdf')).toBe('PDF')
		expect(fileExtensionTag('archive.tar.gz')).toBe('GZ')
		expect(fileExtensionTag('photo.JPG')).toBe('JPG')
	})
	it('无扩展名、点开头和超长扩展名显示 FILE', () => {
		expect(fileExtensionTag('README')).toBe('FILE')
		expect(fileExtensionTag('.env')).toBe('FILE')
		expect(fileExtensionTag('slides.pages')).toBe('FILE')
		expect(fileExtensionTag('trailing.')).toBe('FILE')
	})
})
