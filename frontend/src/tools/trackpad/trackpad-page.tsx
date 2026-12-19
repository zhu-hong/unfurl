import {
	ArrowRight,
	Ban,
	CircleAlert,
	CircleCheck,
	Loader2,
	ShieldAlert,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Button } from '@/components/ui/button'
import {
	Empty,
	EmptyContent,
	EmptyDescription,
	EmptyHeader,
	EmptyMedia,
	EmptyTitle,
} from '@/components/ui/empty'
import { isWailsMac } from '@/lib/platform'
import {
	checkTrackpadPermission,
	openAccessibilitySettings,
	type TrackpadStatus,
} from './api'
import { Touchpad } from './touchpad'

type Phase =
	| 'checking'
	| 'unsupported'
	| 'denied'
	| 'authorized'
	| 'pad'
	| 'error'

type Busy = 'check' | 'settings' | null

function entryPhase(status: TrackpadStatus): {
	phase: Phase
	error?: string
} {
	if (!status.supported) {
		return { phase: 'unsupported' }
	}
	if (!status.trusted) {
		return { phase: 'denied' }
	}
	if (!status.running) {
		return { phase: 'error', error: '控制服务没有启动' }
	}
	return { phase: 'pad' }
}

export function TrackpadPage() {
	const [phase, setPhase] = useState<Phase>('checking')
	const [busy, setBusy] = useState<Busy>(null)
	const [error, setError] = useState<string>()

	const {
		data: checkStatus,
		error: checkError,
		isValidating,
	} = useSWR<TrackpadStatus>(
		'/api/trackpad/check',
		() => checkTrackpadPermission(),
		{
			// 工具切走时会卸载，回来必须重新查；默认的 2 秒去重窗口
			// 会吞掉短时间内再次进入的检查。StrictMode 的同一次挂载
			// 仍会共享同一个在途请求，不会重复发 POST。
			dedupingInterval: 0,
			// 只在进入页面和手动点「我已授权」时检查，网络恢复不算入口。
			revalidateOnReconnect: false,
		},
	)

	useEffect(() => {
		if (isValidating) {
			return
		}
		if (checkError) {
			console.error('检查触摸板权限失败', checkError)
			setError(
				checkError instanceof Error ? checkError.message : '检查权限失败',
			)
			setPhase('error')
			return
		}
		if (!checkStatus) {
			return
		}
		const next = entryPhase(checkStatus)
		setPhase(next.phase)
		setError(next.error)
	}, [checkError, checkStatus, isValidating])

	const retry = async () => {
		setPhase('checking')
		setError(undefined)
		try {
			const status = await checkTrackpadPermission()
			const next = entryPhase(status)
			setPhase(next.phase)
			setError(next.error)
		} catch (cause) {
			console.error('检查触摸板权限失败', cause)
			setError(cause instanceof Error ? cause.message : '检查权限失败')
			setPhase('error')
		}
	}

	const checkAuthorized = async () => {
		if (busy) {
			return
		}
		setBusy('check')
		setError(undefined)
		try {
			const status = await checkTrackpadPermission()
			if (!status.supported) {
				setPhase('unsupported')
				return
			}
			if (!status.trusted) {
				setError('还没有检测到权限')
				return
			}
			if (!status.running) {
				setError('控制服务没有启动')
				return
			}
			setPhase('authorized')
		} catch (cause) {
			console.error('检查触摸板权限失败', cause)
			setError(cause instanceof Error ? cause.message : '检查权限失败')
		} finally {
			setBusy(null)
		}
	}

	const openSettings = async () => {
		if (busy || !isWailsMac) {
			return
		}
		setBusy('settings')
		setError(undefined)
		try {
			await openAccessibilitySettings()
		} catch (cause) {
			console.error('打开辅助功能设置失败', cause)
			setError(cause instanceof Error ? cause.message : '无法打开系统设置')
		} finally {
			setBusy(null)
		}
	}

	if (phase === 'pad') {
		return (
			<Touchpad
				onPermissionLost={() => {
					setError('授权已失效，请重新授权')
					setPhase('denied')
				}}
				onUnsupported={() => {
					setError(undefined)
					setPhase('unsupported')
				}}
			/>
		)
	}

	if (phase === 'checking') {
		return (
			<Empty className="h-full">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<Loader2 className="animate-spin motion-reduce:animate-none" />
					</EmptyMedia>
					<EmptyTitle>检查权限中…</EmptyTitle>
				</EmptyHeader>
			</Empty>
		)
	}

	if (phase === 'unsupported') {
		return (
			<Empty className="h-full">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<Ban />
					</EmptyMedia>
					<EmptyTitle>当前平台不支持</EmptyTitle>
					<EmptyDescription>触摸板只支持 macOS</EmptyDescription>
				</EmptyHeader>
			</Empty>
		)
	}

	if (phase === 'authorized') {
		return (
			<Empty className="h-full">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<CircleCheck />
					</EmptyMedia>
					<EmptyTitle>授权成功</EmptyTitle>
				</EmptyHeader>
				<EmptyContent>
					<Button
						type="button"
						variant="link"
						size="sm"
						onClick={() => {
							setError(undefined)
							setPhase('pad')
						}}
					>
						前往触摸板
						<ArrowRight data-icon="inline-end" />
					</Button>
				</EmptyContent>
			</Empty>
		)
	}

	if (phase === 'error') {
		return (
			<Empty className="h-full">
				<EmptyHeader>
					<EmptyMedia variant="icon">
						<CircleAlert />
					</EmptyMedia>
					<EmptyTitle>无法检查权限</EmptyTitle>
					<EmptyDescription>{error ?? '请稍后再试'}</EmptyDescription>
				</EmptyHeader>
				<EmptyContent>
					<Button type="button" variant="outline" size="sm" onClick={retry}>
						重试
					</Button>
				</EmptyContent>
			</Empty>
		)
	}

	return (
		<Empty className="h-full">
			<EmptyHeader>
				<EmptyMedia variant="icon">
					<ShieldAlert />
				</EmptyMedia>
				<EmptyTitle>需要辅助功能权限</EmptyTitle>
				<EmptyDescription>
					在“系统设置 → 隐私与安全性 → 辅助功能”（macOS 27
					为“设备控制和数据访问”）中允许 Unfurl。
				</EmptyDescription>
			</EmptyHeader>
			<EmptyContent>
				<div className="flex flex-wrap items-center justify-center gap-2">
					{isWailsMac && (
						<Button
							type="button"
							size="sm"
							disabled={busy !== null}
							onClick={() => void openSettings()}
						>
							{busy === 'settings' ? '正在打开…' : '前往授权'}
						</Button>
					)}
					<Button
						type="button"
						variant={isWailsMac ? 'outline' : 'default'}
						size="sm"
						disabled={busy !== null}
						onClick={() => void checkAuthorized()}
					>
						{busy === 'check' ? '检查中…' : '我已授权'}
					</Button>
				</div>
				{error && (
					<p role="alert" className="text-xs text-destructive">
						{error}
					</p>
				)}
			</EmptyContent>
		</Empty>
	)
}
