import { ExternalLink, Info } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from '@/components/ui/popover'
import { APP_NAME, APP_VERSION, LOOPBACK_BASE } from '@/config/app'
import { openExternal } from '@/lib/open-external'

export function AboutPopover() {
	const [open, setOpen] = useState(false)

	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				render={<Button variant="ghost" size="icon-sm" />}
				aria-label="关于"
			>
				<Info />
			</PopoverTrigger>
			<PopoverContent side="top" align="end" className="w-56">
				<PopoverHeader>
					<PopoverTitle>{APP_NAME}</PopoverTitle>
					<PopoverDescription>版本 {APP_VERSION}</PopoverDescription>
				</PopoverHeader>
				{hasWails && (
					<Button
						variant="link"
						size="xs"
						className="justify-start px-0"
						onClick={() => {
							setOpen(false)
							void openExternal(LOOPBACK_BASE, '网页应用')
						}}
					>
						<ExternalLink />
						打开网页应用
					</Button>
				)}
			</PopoverContent>
		</Popover>
	)
}
