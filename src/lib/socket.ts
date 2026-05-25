import { EventEmitter } from 'node:events'

const MAX_RECONNECT_DELAY_MS = 30_000

export type VindralSocketEvents = {
	open: []
	close: []
	message: [data: string]
	error: [message: string]
	debug: [message: string]
}

export interface VindralSocketOptions {
	host: string
	port: number
	autoReconnect: boolean
	reconnectInterval: number
}

export enum VindralSocketStatus {
	CLOSED,
	CONNECTING,
	CONNECTED,
}

/**
 * Managed WebSocket wrapper with optional exponential-backoff reconnection.
 *
 * Emits:
 *   - `open`    — connection established
 *   - `close`   — connection closed (will reconnect if autoReconnect is true)
 *   - `message` — raw JSON string received from Composer
 *   - `error`   — error string
 *   - `debug`   — debug string
 */
export class VindralSocket extends EventEmitter<VindralSocketEvents> {
	private _ws: WebSocket | undefined
	private _status: VindralSocketStatus = VindralSocketStatus.CLOSED
	private _reconnectTimer: ReturnType<typeof setTimeout> | undefined
	private _reconnectDelay: number
	private _destroyed = false

	constructor(private readonly _options: VindralSocketOptions) {
		super()
		this._reconnectDelay = _options.reconnectInterval
	}

	get status(): VindralSocketStatus {
		return this._status
	}

	/** Open the WebSocket connection. Resolves once the socket is connecting (not yet open). */
	connect(): void {
		if (this._destroyed) return
		if (this._status !== VindralSocketStatus.CLOSED) return

		this._clearReconnectTimer()
		this._openSocket()
	}

	/** Send a raw JSON string. Throws if not connected. */
	send(data: string): void {
		if (!this._ws || this._status !== VindralSocketStatus.CONNECTED) {
			throw new Error('Cannot send: not connected')
		}
		this._ws.send(data)
	}

	/** Permanently close the socket and disable reconnection. */
	destroy(): void {
		this._destroyed = true
		this._clearReconnectTimer()
		this._closeSocket()
	}

	/**
	 * Force-close the current connection. If `autoReconnect` is enabled the socket
	 * will reconnect automatically after the next reconnect interval.
	 */
	reconnect(): void {
		if (this._destroyed) return
		this._clearReconnectTimer()
		if (this._ws) {
			// Do NOT clear this._ws before closing — the close event handler needs
			// the reference intact so it can schedule the autoReconnect.
			this._ws.close()
		} else if (this._status === VindralSocketStatus.CLOSED) {
			this._openSocket()
		}
	}

	private _openSocket(): void {
		this._status = VindralSocketStatus.CONNECTING
		const url = `ws://${this._options.host}:${this._options.port}`
		this.emit('debug', `Connecting to ${url}`)

		const ws = new WebSocket(url)
		this._ws = ws

		ws.addEventListener('open', () => {
			if (this._ws !== ws) return
			this._status = VindralSocketStatus.CONNECTED
			this._reconnectDelay = this._options.reconnectInterval
			this.emit('debug', `Connected to ${url}`)
			this.emit('open')
		})

		ws.addEventListener('message', (event) => {
			if (this._ws !== ws) return
			this.emit('message', event.data as string)
		})

		ws.addEventListener('error', () => {
			if (this._ws !== ws) return
			this.emit('error', `WebSocket error on ${url}`)
		})

		ws.addEventListener('close', () => {
			if (this._ws !== ws) return
			this._ws = undefined
			const wasConnected = this._status === VindralSocketStatus.CONNECTED
			this._status = VindralSocketStatus.CLOSED

			if (wasConnected) {
				this.emit('close')
			}

			if (this._options.autoReconnect && !this._destroyed) {
				this._scheduleReconnect()
			}
		})
	}

	private _closeSocket(): void {
		if (this._ws) {
			const ws = this._ws
			this._ws = undefined
			this._status = VindralSocketStatus.CLOSED
			ws.close()
		}
	}

	private _scheduleReconnect(): void {
		const delay = this._reconnectDelay
		this.emit('debug', `Reconnecting in ${delay}ms`)
		this._reconnectTimer = setTimeout(() => {
			if (!this._destroyed) {
				this._openSocket()
			}
		}, delay)

		// Exponential backoff, capped at MAX_RECONNECT_DELAY_MS
		this._reconnectDelay = Math.min(delay * 2, MAX_RECONNECT_DELAY_MS)
	}

	private _clearReconnectTimer(): void {
		if (this._reconnectTimer !== undefined) {
			clearTimeout(this._reconnectTimer)
			this._reconnectTimer = undefined
		}
	}
}
