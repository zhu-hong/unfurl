import { useEffect, useState } from 'react'

export type GlowPalette = {
	color: string
	theme: 'dark' | 'light'
}

function readGlowPalette(): GlowPalette {
	const root = document.documentElement
	return {
		color: getComputedStyle(root).getPropertyValue('--primary').trim(),
		theme: root.classList.contains('dark') ? 'dark' : 'light',
	}
}

export function useGlowPalette(): GlowPalette {
	const [palette, setPalette] = useState(readGlowPalette)

	useEffect(() => {
		const root = document.documentElement
		const update = () => {
			const next = readGlowPalette()
			setPalette((current) =>
				current.color === next.color && current.theme === next.theme
					? current
					: next,
			)
		}
		const observer = new MutationObserver(update)
		observer.observe(root, {
			attributes: true,
			attributeFilter: ['class', 'data-accent'],
		})
		update()
		return () => observer.disconnect()
	}, [])

	return palette
}
