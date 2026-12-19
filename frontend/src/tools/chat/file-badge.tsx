import { cn } from 'cn'
import type { ReactElement } from 'react'
import type { FileKind } from './file-kind'

const FILE_KIND_STYLE: Record<FileKind, string> = {
	pdf: 'bg-primary text-primary-foreground',
	image: 'bg-file-image text-file-tag-ink',
	archive: 'bg-file-archive text-file-archive-ink',
	doc: 'bg-file-doc text-file-tag-ink',
	other: 'bg-file-other text-file-tag-ink',
}

type FileTagProps = {
	kind: FileKind
	label: string
	className?: string
}

export function FileTag({
	kind,
	label,
	className,
}: FileTagProps): ReactElement {
	return (
		<span
			className={cn(
				'chat-file-tag flex size-11 shrink-0 items-center justify-center rounded-sm font-mono text-xs font-semibold uppercase tracking-wide',
				FILE_KIND_STYLE[kind],
				className,
			)}
		>
			{label}
		</span>
	)
}
