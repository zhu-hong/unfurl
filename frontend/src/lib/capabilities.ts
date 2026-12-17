export type CapabilityKey = 'trackpad'

export type Capabilities = Partial<Record<CapabilityKey, boolean>>

// 服务端能力未知时隐藏依赖它的工具，避免在 Windows 上先出现再消失。
export function capabilityAllows(
	capabilities: Capabilities | undefined,
	key?: CapabilityKey,
): boolean {
	if (!key) {
		return true
	}
	return capabilities?.[key] === true
}
