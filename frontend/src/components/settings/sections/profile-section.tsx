import { useEffect, useState } from 'react'
import { SettingsGroup } from '@/components/settings/settings-group'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { UserAvatar } from '@/components/user'
import { renameUser, USER_NAME_LIMIT, useUserStore } from '@/lib/user'

export function ProfileSection() {
	const id = useUserStore((s) => s.id)
	const name = useUserStore((s) => s.name)
	const [draft, setDraft] = useState(name)
	const [confirming, setConfirming] = useState(false)

	const trimmed = draft.trim()
	const length = [...trimmed].length
	const invalid = length === 0 || length > USER_NAME_LIMIT
	const unchanged = trimmed === name

	// 改名成功后 store 里是新昵称，草稿跟着对齐。
	useEffect(() => {
		setDraft(name)
	}, [name])

	const applyRename = () => {
		const result = renameUser(trimmed)
		if (!result.ok) {
			console.error('修改昵称失败', result.error)
			return
		}
		setConfirming(false)
	}

	return (
		<div className="space-y-6">
			<SettingsGroup title="头像">
				<UserAvatar
					id={id}
					name={name}
					size={56}
					className="rounded-xl"
					decorative
				/>
			</SettingsGroup>

			<SettingsGroup title="昵称">
				{confirming ? (
					<div className="space-y-3 rounded-lg border border-border p-3">
						<div className="flex items-center gap-3">
							<UserAvatar
								id={id}
								name={trimmed}
								size={40}
								className="rounded-lg"
								decorative
							/>
							<div className="min-w-0 text-sm">
								<div className="truncate">改为「{trimmed}」</div>
								<div className="text-xs text-muted-foreground">
									头像会重新生成，其他设备会看到新昵称。
								</div>
							</div>
						</div>
						<div className="flex justify-end gap-2">
							<Button
								variant="outline"
								size="sm"
								onClick={() => setConfirming(false)}
							>
								取消
							</Button>
							<Button size="sm" onClick={applyRename}>
								确认修改
							</Button>
						</div>
					</div>
				) : (
					<div className="space-y-1.5">
						<div className="flex items-center gap-2">
							<Input
								value={draft}
								aria-label="昵称"
								aria-invalid={invalid || undefined}
								onChange={(event) => setDraft(event.target.value)}
								onKeyDown={(event) => {
									if (event.key === 'Enter' && !unchanged && !invalid) {
										setConfirming(true)
									}
								}}
							/>
							<Button
								size="sm"
								disabled={unchanged || invalid}
								onClick={() => setConfirming(true)}
							>
								保存
							</Button>
						</div>
						{invalid ? (
							<p className="text-xs text-destructive">
								{length === 0
									? '昵称不能为空'
									: `昵称最多 ${USER_NAME_LIMIT} 个字`}
							</p>
						) : (
							<p className="text-xs text-muted-foreground tabular-nums">
								{length}/{USER_NAME_LIMIT}
							</p>
						)}
					</div>
				)}
			</SettingsGroup>
		</div>
	)
}
