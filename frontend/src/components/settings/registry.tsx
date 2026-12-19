import type { LucideIcon } from 'lucide-react'
import { HardDrive, Palette, User } from 'lucide-react'
import type { ComponentType } from 'react'
import { AppearanceSection } from '@/components/settings/sections/appearance-section'
import { CacheSection } from '@/components/settings/sections/cache-section'
import { ProfileSection } from '@/components/settings/sections/profile-section'
import { filterSettingsSections } from './filter-sections'

export type SettingsSection = {
	id: string
	label: string
	icon: LucideIcon
	component: ComponentType
	// wailsOnly 的分类只在 Wails 窗口显示，浏览器页面没有宿主机文件能力。
	wailsOnly?: boolean
}

/**
 * 设置分类的唯一登记处。
 * 新增配置类型：在 sections/ 下写一个分区组件，再往这里加一项，
 * 弹窗外壳不用改。
 */
const allSettingsSections: SettingsSection[] = [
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
	{
		id: 'cache',
		label: '存储',
		icon: HardDrive,
		component: CacheSection,
		wailsOnly: true,
	},
]

// 缓存目录是 Wails 宿主机上的本地路径，浏览器页面看不到这个分类。
export const settingsSections = filterSettingsSections(
	allSettingsSections,
	typeof hasWails !== 'undefined' && hasWails,
)
