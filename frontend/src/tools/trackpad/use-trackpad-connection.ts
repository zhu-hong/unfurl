import { useEffect, useState } from 'react'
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
	sharedConnection = createTrackpadConnection(url)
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
} {
	const [connection, setConnection] = useState<TrackpadConnection | null>(null)
	const [snapshot, setSnapshot] = useState<TrackpadConnectionSnapshot>({
		state: 'connecting',
	})

	useEffect(() => {
		const current = acquire(url)
		setConnection(current)
		const unsubscribe = current.subscribe(setSnapshot)
		return () => {
			unsubscribe()
			release(url, current)
		}
	}, [url])

	return { connection, snapshot }
}
