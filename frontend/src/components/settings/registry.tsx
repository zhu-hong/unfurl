import type { LucideIcon } from 'lucide-react'
import { Palette, User } from 'lucide-react'
import type { ComponentType } from 'react'
import { AppearanceSection } from '@/components/settings/sections/appearance-section'
import { ProfileSection } from '@/components/settings/sections/profile-section'

export type SettingsSection = {
	id: string
	label: string
	icon: LucideIcon
	component: ComponentType
}

/**
 * 设置分类的唯一登记处。
 * 新增配置类型：在 sections/ 下写一个分区组件，再往这里加一项，
 * 弹窗外壳不用改。
 */
export const settingsSections: SettingsSection[] = [
	{
		id: 'appearance',
		label: '外观',
		icon: Palette,
		component: AppearanceSection,
	},
	{
		id: 'profile',
		label: '资料',
		icon: User,
		component: ProfileSection,
	},
]
