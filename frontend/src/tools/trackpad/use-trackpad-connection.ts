import { useEffect, useState } from 'react'
import { toast } from '@/components/ui/toast'
import {
	createTrackpadConnection,
	type TrackpadConnection,
	type TrackpadConnectionSnapshot,
} from './connection'

let sharedConnection: TrackpadConnection | null = null
let sharedURL = ''
let closeTimer: ReturnType<typeof setTimeout> | null = null

function acquire(url: string): TrackpadConnection {
	if (closeTimer !== null) {
		clearTimeout(closeTimer)
		closeTimer = null
	}
	if (sharedConnection !== null && sharedURL === url) {
		return sharedConnection
	}
	if (sharedConnection !== null) {
		sharedConnection.close()
	}
	sharedConnection = createTrackpadConnection(url, {
		onMessageRejected: (error) => {
			toast.add({
				type: 'error',
				title: error.message,
				description: '这条消息已忽略，连接保持。',
			})
		},
	})
	sharedURL = url
	return sharedConnection
}

// StrictMode 会同步执行 setup → cleanup → setup。延后一个宏任务再关，
// 第二次启动会复用同一条连接，避免两个连接互相顶替。
function release(url: string, connection: TrackpadConnection): void {
	if (sharedConnection !== connection || sharedURL !== url) {
		return
	}
	if (closeTimer !== null) {
		clearTimeout(closeTimer)
	}
	closeTimer = setTimeout(() => {
		closeTimer = null
		if (sharedConnection === connection) {
			connection.close()
			sharedConnection = null
			sharedURL = ''
		}
	}, 0)
}

export function useTrackpadConnection(url: string): {
	connection: TrackpadConnection | null
	snapshot: TrackpadConnectionSnapshot
	awakeVersion: number
} {
	const [connection, setConnection] = useState<TrackpadConnection | null>(null)
	const [snapshot, setSnapshot] = useState<TrackpadConnectionSnapshot>({
		state: 'connecting',
	})
	const [awakeVersion, setAwakeVersion] = useState(0)

	useEffect(() => {
		const current = acquire(url)
		setConnection(current)
		const unsubscribeSnapshot = current.subscribe(setSnapshot)
		const unsubscribeAwake = current.subscribeAwake(() => {
			setAwakeVersion((version) => version + 1)
		})
		return () => {
			unsubscribeSnapshot()
			unsubscribeAwake()
			release(url, current)
		}
	}, [url])

	return { connection, snapshot, awakeVersion }
}
