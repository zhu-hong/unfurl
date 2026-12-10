import { customAlphabet } from 'nanoid'
import { create } from 'zustand'

const ID_KEY = 'user:id'
const NAME_KEY = 'user:name'
// 身份最早存在聊天模块的键里；迁移到 user:* 但保留旧键，已连过网的设备不换 id。
const LEGACY_ID_KEY = 'chat:id'
const LEGACY_NAME_KEY = 'chat:name'

export const USER_NAME_LIMIT = 24

// 12 位小写字母数字，对上服务端 [A-Za-z0-9-]、8..64 位的规则。
// 不用 crypto.randomUUID：局域网用 http 打开时不是安全上下文，那个 API 不存在。
const newUserID = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 12)

export type UserIdentity = {
	id: string
	name: string
}

export type RenameResult =
	| { ok: true; name: string }
	| { ok: false; error: string }

function readStored(key: string, legacyKey: string): string | null {
	try {
		const stored = localStorage.getItem(key)
		if (stored) {
			return stored
		}
		const legacy = localStorage.getItem(legacyKey)
		if (legacy) {
			localStorage.setItem(key, legacy)
			return legacy
		}
	} catch (cause) {
		console.warn('user: 读取本地身份失败', cause)
	}
	return null
}

function writeStored(key: string, value: string): void {
	try {
		localStorage.setItem(key, value)
	} catch (cause) {
		console.warn('user: 保存本地身份失败，本次会话仍生效', cause)
	}
}

function defaultName(id: string): string {
	return `设备-${id.slice(0, 4)}`
}

function loadIdentity(): UserIdentity {
	let id = readStored(ID_KEY, LEGACY_ID_KEY)
	if (!id) {
		id = newUserID()
		writeStored(ID_KEY, id)
	}
	let name = readStored(NAME_KEY, LEGACY_NAME_KEY)
	if (!name) {
		name = defaultName(id)
		writeStored(NAME_KEY, name)
	}
	return { id, name }
}

// 用户身份是全局唯一来源：头像、聊天、设置都读这一份，不要各自生成。
export const useUserStore = create<UserIdentity>(() => loadIdentity())

export function getUser(): UserIdentity {
	return useUserStore.getState()
}

// renameUser 只改显示名，id 不动。头像按 id + name 生成，所以改完头像会换。
export function renameUser(input: string): RenameResult {
	const name = input.trim()
	const length = [...name].length
	if (length === 0) {
		return { ok: false, error: '昵称不能为空' }
	}
	if (length > USER_NAME_LIMIT) {
		return { ok: false, error: `昵称最多 ${USER_NAME_LIMIT} 个字` }
	}
	writeStored(NAME_KEY, name)
	useUserStore.setState({ name })
	return { ok: true, name }
}
