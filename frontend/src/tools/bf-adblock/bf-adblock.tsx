import { cn } from 'cn'
import { Check, Copy, Loader2, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { toast } from '@/components/ui/toast'
import { openInIINA } from '@/lib/player'
import { type AnalyseResult, analyse as analyseSource } from './api'

const isMac =
	typeof navigator !== 'undefined' && navigator.userAgent.includes('Mac')

function formatDuration(seconds: number): string {
	const total = Math.max(0, Math.round(seconds))
	const minutes = Math.floor(total / 60)
	return `${minutes}:${String(total % 60).padStart(2, '0')}`
}

// 移除时长通常很短，小数有意义，所以不用 m:ss 格式。
function formatSeconds(seconds: number): string {
	return `${Math.max(0, seconds).toFixed(1)}s`
}

export function BfAdBlock() {
	const [url, setUrl] = useState('')
	const [loading, setLoading] = useState(false)
	const [result, setResult] = useState<AnalyseResult | null>(null)
	const [error, setError] = useState<string | null>(null)
	const [copying, setCopying] = useState(false)
	const [copied, setCopied] = useState(false)
	const [playing, setPlaying] = useState(false)
	const copiedTimer = useRef<number | null>(null)

	useEffect(() => {
		return () => {
			if (copiedTimer.current !== null) {
				window.clearTimeout(copiedTimer.current)
			}
		}
	}, [])

	// 复制成功的反馈放在按钮图标上，不用 toast。
	const markCopied = () => {
		setCopied(true)
		if (copiedTimer.current !== null) {
			window.clearTimeout(copiedTimer.current)
		}
		copiedTimer.current = window.setTimeout(() => setCopied(false), 1500)
	}

	const analyse = async () => {
		const trimmed = url.trim()
		if (!trimmed || loading) return

		setLoading(true)
		setError(null)
		try {
			const analysed = await analyseSource(trimmed)
			setResult(analysed)
		} catch (cause) {
			// analyse 请求是 silent 的，错误只在页面里就地展示，不再弹 toast。
			console.error('解析播放列表失败', cause)
			setResult(null)
			setError(cause instanceof Error ? cause.message : '解析失败')
		} finally {
			setLoading(false)
		}
	}

	const copyPlayURL = async () => {
		if (!result || copying) return
		setCopying(true)
		try {
			// 打包后的窗口跑在 wails:// 上，浏览器剪贴板不可用。先走运行时，
			// 再用浏览器 API 兜底，窗口和普通浏览器标签页都能用。
			let copied = false
			if (hasWails) {
				try {
					const { Clipboard } = await import('@wailsio/runtime')
					await Clipboard.SetText(result.playUrl)
					copied = true
				} catch (cause) {
					// 运行时复制失败，下面用浏览器 API 再试一次。
					console.warn('Wails 剪贴板写入失败，改用浏览器剪贴板', cause)
				}
			}
			if (!copied) {
				try {
					await navigator.clipboard.writeText(result.playUrl)
				} catch (cause) {
					console.error('复制播放地址失败', cause)
					toast.add({ type: 'error', title: '复制失败，请手动选中地址' })
					return
				}
			}
			markCopied()
		} finally {
			setCopying(false)
		}
	}

	const play = async () => {
		if (!result || playing) return
		setPlaying(true)
		try {
			await openInIINA(result.playUrl)
		} catch (cause) {
			// request 已经弹过错误 toast，这里只补控制台痕迹。
			console.error('打开 IINA 失败', cause)
		} finally {
			setPlaying(false)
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
				<Card
					className={cn(
						'transition-opacity duration-200',
						loading && 'opacity-60',
					)}
					aria-busy={loading}
				>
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
								disabled={loading || copying}
								aria-label={copied ? '已复制' : '复制播放地址'}
							>
								{copying ? (
									<Loader2 className="animate-spin" />
								) : copied ? (
									<Check />
								) : (
									<Copy />
								)}
							</Button>
						</div>
						<div className="flex gap-2">
							{isMac ? (
								<Button
									onClick={() => void play()}
									disabled={loading || playing}
								>
									{playing ? <Loader2 className="animate-spin" /> : <Play />}
									{playing ? '正在打开' : '用 IINA 播放'}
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
