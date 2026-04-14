import { EventEmitter } from 'eventemitter3'

import { parseAudioMixerSummary, parseWelcome } from './lib/parsers.js'
import { VindralSocket } from './lib/socket.js'
import type { AudioMixerSummaryContent, OutgoingMessage, SetPropertyValueContent } from './types/messages.js'
import type { VindralState } from './types/state.js'

export interface VindralComposerOptions {
	/** Hostname or IP address of the Composer instance. Defaults to `'localhost'`. */
	host?: string
	/** WebSocket port. Defaults to `8081`. */
	port?: number
	/** Whether to reconnect automatically on disconnect. Defaults to `true`. */
	autoReconnect?: boolean
	/** Initial reconnect delay in ms. Doubles on each attempt, capped at 30s. Defaults to `1000`. */
	reconnectInterval?: number
}

export type VindralComposerEvents = {
	/** Composer WebSocket connected and Welcome received. */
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
	port: 8081,
	autoReconnect: true,
	reconnectInterval: 1000,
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
	private readonly _socket: VindralSocket
	private _state: VindralState = structuredClone(INITIAL_STATE)
	private _connectionStatus: VindralConnectionStatus = VindralConnectionStatus.CLOSED

	constructor(options: VindralComposerOptions = {}) {
		super()
		this._options = { ...DEFAULT_OPTIONS, ...options }

		this._socket = new VindralSocket({
			host: this._options.host,
			port: this._options.port,
			autoReconnect: this._options.autoReconnect,
			reconnectInterval: this._options.reconnectInterval,
		})

		this._socket.on('open', () => {
			this._connectionStatus = VindralConnectionStatus.CONNECTING
		})

		this._socket.on('close', () => {
			this._connectionStatus = VindralConnectionStatus.CLOSED
			this._state = structuredClone(INITIAL_STATE)
			this.emit('disconnected')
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

	/** Current connection status. */
	get status(): VindralConnectionStatus {
		return this._connectionStatus
	}

	/** Read-only snapshot of the current state. */
	get state(): Readonly<VindralState> {
		return this._state
	}

	/** Open the WebSocket connection. */
	async connect(): Promise<void> {
		this._socket.connect()
	}

	/** Permanently close the connection and disable reconnection. */
	disconnect(): void {
		this._socket.destroy()
		this._connectionStatus = VindralConnectionStatus.CLOSED
		this._state = structuredClone(INITIAL_STATE)
	}

	/** Subscribe to the AudioMixer channel. */
	async subscribeAudioMixer(): Promise<void> {
		this._sendMessage({ Type: 'Subscribe', Content: 'AudioMixer' })
	}

	/** Unsubscribe from the AudioMixer channel. */
	async unsubscribeAudioMixer(): Promise<void> {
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
		const content: SetPropertyValueContent = { ObjectId: objectId, PropertyName: propertyName, Value: value }
		this._sendMessage({ Type: 'SetPropertyValueByObjectId', Content: JSON.stringify(content) })
	}

	private _sendMessage(message: OutgoingMessage): void {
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
		this._connectionStatus = VindralConnectionStatus.CONNECTED
		this.emit('connected')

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
}
