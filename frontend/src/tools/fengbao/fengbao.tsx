import { Clipboard } from '@wailsio/runtime'
import { Copy, Loader2, Play } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { type AnalyseResult, analyse as analyseSource, openInIINA } from './api'

const isMac =
	typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

function formatDuration(seconds: number): string {
	const total = Math.max(0, Math.round(seconds))
	const minutes = Math.floor(total / 60)
	return `${minutes}:${String(total % 60).padStart(2, '0')}`
}

// Removed time is short and its decimals matter, so it does not use m:ss.
function formatSeconds(seconds: number): string {
	return `${Math.max(0, seconds).toFixed(1)}s`
}

export function FengbaoAdFilter() {
	const [url, setUrl] = useState('')
	const [loading, setLoading] = useState(false)
	const [result, setResult] = useState<AnalyseResult | null>(null)
	const [error, setError] = useState<string | null>(null)

	const analyse = async () => {
		const trimmed = url.trim()
		if (!trimmed || loading) return

		setLoading(true)
		setError(null)
		try {
			const analysed = await analyseSource(trimmed)
			setResult(analysed)
			if (analysed.stats.dropped > 0) {
				toast.add({
					type: 'success',
					title: `已移除 ${analysed.stats.dropped} 段广告`,
				})
			} else {
				toast.add({ type: 'info', title: '没有发现可移除的广告分片' })
			}
		} catch (cause) {
			// The request interceptor already showed the error toast; keep the
			// page's own state so the result area still explains what happened.
			setResult(null)
			setError(cause instanceof Error ? cause.message : '解析失败')
		} finally {
			setLoading(false)
		}
	}

	const copyPlayURL = async () => {
		if (!result) return
		// The packaged window runs on wails://, where the browser clipboard API
		// is unavailable. The runtime clipboard works in both the window and a
		// browser tab, so try it first and keep the browser API as a fallback.
		try {
			await Clipboard.SetText(result.playUrl)
			toast.add({ type: 'success', title: '地址已复制' })
			return
		} catch {
			// No Wails bridge; fall through to the browser clipboard.
		}

		try {
			await navigator.clipboard.writeText(result.playUrl)
			toast.add({ type: 'success', title: '地址已复制' })
		} catch {
			toast.add({ type: 'error', title: '复制失败，请手动选中地址' })
		}
	}

	const play = async () => {
		if (!result) return
		try {
			await openInIINA(result.playUrl)
		} catch {
			// The request interceptor already showed the error toast.
		}
	}

	const ruleMismatch = result?.stats.warnings.includes('rule_mismatch') ?? false

	return (
		<div className="flex flex-col gap-4">
			<form
				className="flex gap-2"
				onSubmit={(event) => {
					event.preventDefault()
					void analyse()
				}}
			>
				<Input
					value={url}
					onChange={(event) => setUrl(event.target.value)}
					placeholder="https://…/index.m3u8"
					disabled={loading}
					spellCheck={false}
					aria-label="m3u8 地址"
				/>
				<Button type="submit" disabled={loading || url.trim() === ''}>
					{loading ? (
						<>
							<Loader2 className="animate-spin" />
							解析中
						</>
					) : (
						'解析'
					)}
				</Button>
			</form>

			{error ? (
				<p className="text-sm text-destructive" role="alert">
					{error}
				</p>
			) : null}

			{result ? (
				<Card>
					<CardHeader className="flex-row items-center justify-between gap-3">
						<CardTitle className="text-sm font-medium">
							共 {result.stats.segments} 段 ·{' '}
							{formatDuration(result.stats.sourceDuration)}
						</CardTitle>
						<Badge variant={result.stats.dropped > 0 ? 'default' : 'secondary'}>
							{result.stats.dropped > 0
								? `移除 ${result.stats.dropped} 段 · ${formatSeconds(
										result.stats.sourceDuration - result.stats.keptDuration,
									)}`
								: '未发现广告'}
						</Badge>
					</CardHeader>
					<CardContent className="flex flex-col gap-3">
						<div className="flex gap-2">
							<Input
								readOnly
								value={result.playUrl}
								className="font-mono text-xs"
								aria-label="播放地址"
								onFocus={(event) => event.currentTarget.select()}
							/>
							<Button
								variant="outline"
								size="icon"
								onClick={() => void copyPlayURL()}
								aria-label="复制播放地址"
							>
								<Copy />
							</Button>
						</div>
						<div className="flex gap-2">
							{isMac ? (
								<Button onClick={() => void play()}>
									<Play />用 IINA 播放
								</Button>
							) : (
								<p className="text-xs text-muted-foreground">
									复制地址后交给播放器打开。
								</p>
							)}
							<Button
								variant="outline"
								onClick={() => void analyse()}
								disabled={loading}
							>
								重新解析
							</Button>
						</div>
						{ruleMismatch ? (
							<p className="text-xs text-muted-foreground">
								这段流的广告规则不匹配，为避免误删，没有移除任何分片。
							</p>
						) : null}
					</CardContent>
				</Card>
			) : null}
		</div>
	)
}
