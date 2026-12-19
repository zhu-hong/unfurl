export type WailsOptionalSection = {
	wailsOnly?: boolean
}

// filterSettingsSections 隐藏只该在 Wails 窗口出现的设置分类。
export function filterSettingsSections<T extends WailsOptionalSection>(
	sections: T[],
	inWails: boolean,
): T[] {
	return sections.filter((section) => !section.wailsOnly || inWails)
}
