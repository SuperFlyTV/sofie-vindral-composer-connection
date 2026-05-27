import { EventEmitter } from 'node:events'

import { parseAudioMixerSummary, parseWelcome } from './lib/parsers.js'
import { VindralSocket } from './lib/socket.js'
import type { AudioMixerSummaryContent, OutgoingMessage, SetPropertyValueContent } from './types/messages.js'
import type { VindralConnector } from './types/http.js'
import type { VindralState } from './types/state.js'

export interface VindralComposerOptions {
	/** Hostname or IP address of the Composer instance. Defaults to `'localhost'`. */
	host?: string
	/** WebSocket port. Defaults to `8081`. Set to `0` to disable the WebSocket API entirely. */
	wsPort?: number
	/** HTTP Web API port. Defaults to `44433`. Set to `0` to disable the HTTP API entirely. */
	httpPort?: number
	/** Whether to reconnect automatically on disconnect. Defaults to `true`. */
	autoReconnect?: boolean
	/** Initial reconnect delay in ms. Doubles on each attempt, capped at 30s. Defaults to `1000`. */
	reconnectInterval?: number
	/** Interval in ms between HTTP keepalive polls to `/api/getstatistics`. Defaults to `10000`. */
	pollInterval?: number
	/** Timeout in ms for each keepalive poll request. Defaults to `5000`. */
	pollTimeout?: number
	/** Timeout in ms for HTTP requests to the Composer API. Defaults to `10000`. */
	requestTimeout?: number
}

export type VindralComposerEvents = {
	/** Connected and ready to use. */
	connected: []
	/** Connection closed. */
	disconnected: []
	/** Error message. */
	error: [message: string]
	/** Informational message. */
	info: [message: string]
	/** Debug message. */
	debug: [message: string]
	/**
	 * State changed. `paths` is a list of dot-separated paths that changed,
	 * e.g. `['info.composerVersion', 'audioMixer.strips.0.properties.1.value']`.
	 */
	stateChanged: [state: VindralState, paths: string[]]
}

export enum VindralConnectionStatus {
	CLOSED,
	CONNECTING,
	CONNECTED,
}

const DEFAULT_OPTIONS: Required<VindralComposerOptions> = {
	host: 'localhost',
	wsPort: 8081,
	httpPort: 44433,
	autoReconnect: true,
	reconnectInterval: 1000,
	pollInterval: 10_000,
	pollTimeout: 5_000,
	requestTimeout: 10_000,
}

/** Content string sent by Composer when an AudioMixer unsubscribe completes. */
const AUDIO_MIXER_UNSUBSCRIBED_CONTENT = 'unsubscribed from audio mixer'

const INITIAL_STATE: VindralState = {
	info: {
		composerVersion: '',
		projectName: '',
		composerOS: '',
	},
	audioMixer: undefined,
}

/**
 * Connection manager for Vindral Composer's WebSocket API.
 *
 * @example
 * ```typescript
 * const composer = new VindralComposer({ host: '192.168.1.100' })
 * composer.on('connected', () => composer.subscribeAudioMixer())
 * composer.on('stateChanged', (state) => console.log(state.audioMixer?.strips))
 * await composer.connect()
 * ```
 */
export class VindralComposer extends EventEmitter<VindralComposerEvents> {
	private readonly _options: Required<VindralComposerOptions>
	private readonly _socket: VindralSocket | undefined
	private _state: VindralState = structuredClone(INITIAL_STATE)
	private _connectionStatus: VindralConnectionStatus = VindralConnectionStatus.CLOSED
	private _pollTimer: ReturnType<typeof setInterval> | undefined
	private _httpReconnectTimer: ReturnType<typeof setTimeout> | undefined
	private _isPolling = false
	private _httpHealthy = false

	constructor(options: VindralComposerOptions = {}) {
		super()
		this._options = { ...DEFAULT_OPTIONS, ...options }

		if (this._options.wsPort !== 0) {
			this._socket = new VindralSocket({
				host: this._options.host,
				port: this._options.wsPort,
				autoReconnect: this._options.autoReconnect,
				reconnectInterval: this._options.reconnectInterval,
			})

			this._socket.on('open', () => {
				this._connectionStatus = VindralConnectionStatus.CONNECTING
			})

			this._socket.on('close', () => {
				this._stopPolling()
				const wasConnected = this._connectionStatus === VindralConnectionStatus.CONNECTED
				this._connectionStatus = VindralConnectionStatus.CLOSED
				this._httpHealthy = false
				this._state = structuredClone(INITIAL_STATE)
				if (wasConnected) this.emit('disconnected')
			})

			this._socket.on('error', (msg) => {
				this.emit('error', msg)
			})

			this._socket.on('debug', (msg) => {
				this.emit('debug', msg)
			})

			this._socket.on('message', (raw) => {
				this._handleMessage(raw)
			})
		}
	}

	/** Current connection status. */
	get status(): VindralConnectionStatus {
		return this._connectionStatus
	}

	/** Read-only snapshot of the current state. */
	get state(): Readonly<VindralState> {
		return this._state
	}

	/** Open the connection. For WS mode connects the socket; for HTTP-only mode (wsPort 0) starts HTTP polling. */
	async connect(): Promise<void> {
		if (this._socket) {
			this._socket.connect()
		} else if (this._options.httpPort !== 0) {
			if (this._connectionStatus !== VindralConnectionStatus.CLOSED) return
			this._connectionStatus = VindralConnectionStatus.CONNECTING
			this._startPolling()
		}
	}

	/** Permanently close the connection and disable reconnection. */
	disconnect(): void {
		this._stopPolling()
		this._clearHttpReconnectTimer()
		this._httpHealthy = false
		this._connectionStatus = VindralConnectionStatus.CLOSED
		this._state = structuredClone(INITIAL_STATE)
		if (this._socket) this._socket.destroy()
	}

	/** Subscribe to the AudioMixer channel. */
	async subscribeAudioMixer(): Promise<void> {
		if (this._options.wsPort === 0) throw new Error('WebSocket API is disabled (wsPort is 0)')
		this._sendMessage({ Type: 'Subscribe', Content: 'AudioMixer' })
	}

	/** Unsubscribe from the AudioMixer channel. */
	async unsubscribeAudioMixer(): Promise<void> {
		if (this._options.wsPort === 0) throw new Error('WebSocket API is disabled (wsPort is 0)')
		this._sendMessage({ Type: 'Unsubscribe', Content: 'AudioMixer' })
	}

	/**
	 * Set a writable property value on a Composer object by its ID.
	 *
	 * @param objectId     The Composer object ID (e.g. an AudioMixerStrip `id`)
	 * @param propertyName The property name (e.g. `"Volume"`, `"Mute"`)
	 * @param value        The new value
	 */
	async setPropertyValue(objectId: string, propertyName: string, value: string | number | boolean): Promise<void> {
		if (this._options.wsPort === 0) throw new Error('WebSocket API is disabled (wsPort is 0)')
		const content: SetPropertyValueContent = { ObjectId: objectId, PropertyName: propertyName, Value: value }
		this._sendMessage({ Type: 'SetPropertyValueByObjectId', Content: JSON.stringify(content) })
	}

	/**
	 * Trigger a Connector by name via the HTTP API.
	 *
	 * @param name   The Connector name as configured in Composer.
	 * @param params Optional key/value pairs passed to the Connector, accessible
	 *               via `@@paramname` in Connector commands.
	 * @throws if not connected or the HTTP request fails.
	 */
	async triggerConnector(name: string, params?: Record<string, string>): Promise<void> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot trigger connector: not connected')
		}
		const url = new URL(this._httpUrl('/api/connector/trigger'))
		url.searchParams.set('name', name)
		if (params) {
			for (const [key, val] of Object.entries<string>(params)) url.searchParams.set(key, val)
		}
		await this._httpFetch(url, 'Connector trigger')
	}

	/**
	 * Trigger a Connector by value via the HTTP API.
	 *
	 * @param value  The Connector value as configured in Composer.
	 * @param params Optional key/value pairs passed to the Connector, accessible
	 *               via `@@paramname` in Connector commands.
	 * @throws if not connected or the HTTP request fails.
	 */
	async triggerConnectorByValue(value: string, params?: Record<string, string>): Promise<void> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot trigger connector: not connected')
		}
		const url = new URL(this._httpUrl('/api/connector/trigger'))
		url.searchParams.set('value', value)
		if (params) {
			for (const [key, val] of Object.entries<string>(params)) url.searchParams.set(key, val)
		}
		await this._httpFetch(url, 'Connector trigger')
	}

	/**
	 * Execute a Script Engine function by name via the HTTP API.
	 *
	 * @param functionName The name of the script function to execute.
	 * @param parameter    Optional JSON-serializable object passed as the `parameter` query argument.
	 * @param signal       Optional `AbortSignal` to cancel the request.
	 * @throws if not connected or the HTTP request fails.
	 */
	async executeScriptFunction(
		functionName: string,
		parameter?: Record<string, unknown>,
		signal?: AbortSignal
	): Promise<void> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot execute script function: not connected')
		}
		const url = new URL(this._httpUrl('/api/scriptengine/execute'))
		url.searchParams.set('function', functionName)
		if (parameter !== undefined) {
			url.searchParams.set('parameter', JSON.stringify(parameter))
		}
		await this._httpFetch(url, 'Script engine execute', signal)
	}

	/**
	 * List all Connectors configured in Composer.
	 *
	 * @throws if not connected or the HTTP request fails.
	 */
	async listConnectors(signal?: AbortSignal): Promise<VindralConnector[]> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot list connectors: not connected')
		}
		const response = await this._httpFetch(this._httpUrl('/api/connector/list'), 'Connector list', signal)
		return response.json() as Promise<VindralConnector[]>
	}

	/**
	 * Change the input source of a scene layer.
	 *
	 * The source must already exist in the Composer Inputs list — URLs are not valid.
	 *
	 * @param scene  Scene name as configured in Composer.
	 * @param layer  Layer name within that scene.
	 * @param source Name of the input to assign as the new source.
	 * @param signal Optional `AbortSignal` to cancel the request.
	 * @throws if not connected or the HTTP request fails.
	 */
	async setLayerSource(scene: string, layer: string, source: string, signal?: AbortSignal): Promise<void> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot set layer source: not connected')
		}
		const url = new URL(this._httpUrl('/api/layer/setsource'))
		url.searchParams.set('scene', scene)
		url.searchParams.set('layer', layer)
		url.searchParams.set('source', source)
		await this._httpFetch(url, 'Layer set source', signal)
	}

	/**
	 * Load and play a video file in a named Video File Input.
	 *
	 * Playback starts automatically once the file is parsed. The path can be
	 * absolute or relative to the Composer media root.
	 *
	 * @param inputName Name of the Video File Input as configured in Composer.
	 * @param sourceUri Absolute or relative path to the video file on the Composer machine.
	 * @param signal    Optional `AbortSignal` to cancel the request.
	 * @throws if not connected or the HTTP request fails.
	 */
	async playVideoFileInput(inputName: string, sourceUri: string, signal?: AbortSignal): Promise<void> {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error('Cannot play video file input: not connected')
		}
		const url = new URL(this._httpUrl('/api/media/videofileinput/play'))
		url.searchParams.set('videofileinput', inputName)
		url.searchParams.set('sourceuri', sourceUri)
		await this._httpFetch(url, 'Video file input play', signal)
	}

	private _sendMessage(message: OutgoingMessage): void {
		if (!this._socket) throw new Error('WebSocket API is disabled (wsPort is 0)')
		this._socket.send(JSON.stringify(message))
	}

	private _handleMessage(raw: string): void {
		let parsed: { Type: string; Content: string }
		try {
			parsed = JSON.parse(raw) as { Type: string; Content: string }
		} catch {
			this.emit('error', `Failed to parse incoming message: ${raw}`)
			return
		}

		this.emit('debug', `Received: ${parsed.Type}`)

		switch (parsed.Type) {
			case 'Welcome':
				this._handleWelcome(parsed.Content)
				break
			case 'AudioMixerSummary':
				this._handleAudioMixerSummary(parsed.Content)
				break
			default:
				this._handleTextMessage(parsed.Content)
				break
		}
	}

	private _handleWelcome(content: string): void {
		let info: { composerVersion: string; projectName: string; composerOS: string }
		try {
			info = parseWelcome(JSON.parse(content))
		} catch {
			this.emit('error', 'Failed to parse Welcome message content')
			return
		}

		const changedPaths: string[] = []
		if (this._state.info.composerVersion !== info.composerVersion) changedPaths.push('info.composerVersion')
		if (this._state.info.projectName !== info.projectName) changedPaths.push('info.projectName')
		if (this._state.info.composerOS !== info.composerOS) changedPaths.push('info.composerOS')

		this._state.info = info

		if (this._options.httpPort === 0) {
			// HTTP disabled — emit 'connected' immediately on Welcome
			this._connectionStatus = VindralConnectionStatus.CONNECTED
			this.emit('connected')
		} else {
			// Defer 'connected' until the first HTTP poll succeeds
			this._startPolling()
		}

		if (changedPaths.length > 0) {
			this.emit('stateChanged', this._state, changedPaths)
		}
	}

	private _handleAudioMixerSummary(content: string): void {
		let parsed: AudioMixerSummaryContent
		try {
			parsed = JSON.parse(content) as AudioMixerSummaryContent
		} catch {
			this.emit('error', 'Failed to parse AudioMixerSummary content')
			return
		}

		const audioMixer = parseAudioMixerSummary(parsed)
		this._state.audioMixer = audioMixer

		// Emit stateChanged with a coarse path — fine-grained diffing can be added later
		this.emit('stateChanged', this._state, ['audioMixer'])
	}

	private _handleTextMessage(content: string): void {
		if (content === AUDIO_MIXER_UNSUBSCRIBED_CONTENT) {
			this._state.audioMixer = undefined
			this.emit('stateChanged', this._state, ['audioMixer'])
		}
		this.emit('info', content)
	}

	private _startPolling(): void {
		this._stopPolling()
		void this._poll()
		this._pollTimer = setInterval(() => {
			void this._poll()
		}, this._options.pollInterval)
	}

	private _stopPolling(): void {
		if (this._pollTimer !== undefined) {
			clearInterval(this._pollTimer)
			this._pollTimer = undefined
		}
	}

	private _clearHttpReconnectTimer(): void {
		if (this._httpReconnectTimer !== undefined) {
			clearTimeout(this._httpReconnectTimer)
			this._httpReconnectTimer = undefined
		}
	}

	private async _poll(): Promise<void> {
		if (this._isPolling) return
		this._isPolling = true
		try {
			await this._httpFetch(
				this._httpUrl('/api/getstatistics'),
				'Poll',
				// Technically this wants to replace requestTimeout, but it is always shorter, so we can leave the simpler code of combining
				AbortSignal.timeout(this._options.pollTimeout)
			)
			if (!this._httpHealthy && this._connectionStatus !== VindralConnectionStatus.CLOSED) {
				this._httpHealthy = true
				this._connectionStatus = VindralConnectionStatus.CONNECTED
				this.emit('connected')
			}
		} catch (err) {
			this.emit('debug', `HTTP poll failed: ${err instanceof Error ? err.message : String(err)}`)
			this._stopPolling()
			const wasConnected = this._connectionStatus === VindralConnectionStatus.CONNECTED
			this._httpHealthy = false
			if (this._socket) {
				this._socket.reconnect()
			} else {
				// HTTP-only mode: reset state and optionally schedule a reconnect
				this._connectionStatus = VindralConnectionStatus.CLOSED
				this._state = structuredClone(INITIAL_STATE)
				if (wasConnected) this.emit('disconnected')
				if (this._options.autoReconnect) {
					this._httpReconnectTimer = setTimeout(() => {
						this._httpReconnectTimer = undefined
						if (this._connectionStatus === VindralConnectionStatus.CLOSED) {
							this._connectionStatus = VindralConnectionStatus.CONNECTING
							this._startPolling()
						}
					}, this._options.reconnectInterval)
				}
			}
		} finally {
			this._isPolling = false
		}
	}

	private async _httpFetch(url: URL | string, name: string, signal?: AbortSignal): Promise<Response> {
		const abortSignal = signal
			? AbortSignal.any([signal, AbortSignal.timeout(this._options.requestTimeout)])
			: AbortSignal.timeout(this._options.requestTimeout)

		const response = await fetch(url, { signal: abortSignal })
		if (!response.ok) throw new Error(`${name} failed: HTTP ${response.status}`)
		return response
	}

	private _httpUrl(path: string): string {
		return `http://${this._options.host}:${this._options.httpPort}${path}`
	}
}
