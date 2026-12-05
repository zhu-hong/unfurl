import {
	CircleCheckIcon,
	InfoIcon,
	Loader2Icon,
	OctagonXIcon,
	TriangleAlertIcon,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Toaster as Sonner, type ToasterProps } from 'sonner'

// The app switches themes by toggling the `dark` class on <html>, so the
// toaster follows that class instead of a theme provider.
function useDocumentTheme(): ToasterProps['theme'] {
	const [theme, setTheme] = useState<ToasterProps['theme']>(() =>
		document.documentElement.classList.contains('dark') ? 'dark' : 'light',
	)

	useEffect(() => {
		const observer = new MutationObserver(() => {
			setTheme(
				document.documentElement.classList.contains('dark') ? 'dark' : 'light',
			)
		})
		observer.observe(document.documentElement, {
			attributes: true,
			attributeFilter: ['class'],
		})
		return () => observer.disconnect()
	}, [])

	return theme
}

const Toaster = ({ ...props }: ToasterProps) => {
	const theme = useDocumentTheme()

	return (
		<Sonner
			theme={theme}
			className="toaster group"
			icons={{
				success: <CircleCheckIcon className="size-4" />,
				info: <InfoIcon className="size-4" />,
				warning: <TriangleAlertIcon className="size-4" />,
				error: <OctagonXIcon className="size-4" />,
				loading: <Loader2Icon className="size-4 animate-spin" />,
			}}
			style={
				{
					'--normal-bg': 'var(--popover)',
					'--normal-text': 'var(--popover-foreground)',
					'--normal-border': 'var(--border)',
					'--border-radius': 'var(--radius)',
				} as React.CSSProperties
			}
			toastOptions={{
				classNames: {
					toast: 'cn-toast',
				},
			}}
			{...props}
		/>
	)
}

export { Toaster }
