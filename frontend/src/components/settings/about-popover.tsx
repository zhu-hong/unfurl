import { Info } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
	Popover,
	PopoverContent,
	PopoverDescription,
	PopoverHeader,
	PopoverTitle,
	PopoverTrigger,
} from '@/components/ui/popover'
import { APP_NAME, APP_VERSION } from '@/config/app'

export function AboutPopover() {
	return (
		<Popover>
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
			</PopoverContent>
		</Popover>
	)
}
