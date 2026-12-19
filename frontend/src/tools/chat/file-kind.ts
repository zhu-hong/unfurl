export type FileKind = 'pdf' | 'image' | 'archive' | 'doc' | 'other'

const EXTENSION_KIND: Record<string, FileKind> = {
	pdf: 'pdf',
	png: 'image',
	jpg: 'image',
	jpeg: 'image',
	gif: 'image',
	webp: 'image',
	svg: 'image',
	heic: 'image',
	bmp: 'image',
	zip: 'archive',
	rar: 'archive',
	'7z': 'archive',
	tar: 'archive',
	gz: 'archive',
	doc: 'doc',
	docx: 'doc',
	txt: 'doc',
	md: 'doc',
	rtf: 'doc',
	pages: 'doc',
	xls: 'doc',
	xlsx: 'doc',
	csv: 'doc',
	ppt: 'doc',
	pptx: 'doc',
	key: 'doc',
	numbers: 'doc',
}

function fileExtension(name: string): string {
	const base = name.split(/[\\/]/).pop() ?? name
	const dot = base.lastIndexOf('.')
	if (dot <= 0 || dot === base.length - 1) {
		return ''
	}
	return base.slice(dot + 1)
}

export function fileExtensionTag(name: string): string {
	const extension = fileExtension(name)
	if (extension.length === 0 || extension.length > 4) {
		return 'FILE'
	}
	return extension.toUpperCase()
}

export function fileKind(name: string, mime: string): FileKind {
	const byExtension = EXTENSION_KIND[fileExtension(name).toLowerCase()]
	if (byExtension) {
		return byExtension
	}
	const normalizedMime = mime.toLowerCase()
	if (normalizedMime.startsWith('image/')) {
		return 'image'
	}
	if (normalizedMime === 'application/pdf') {
		return 'pdf'
	}
	return 'other'
}
