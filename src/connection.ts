import { EventEmitter } from 'node:events'

import { parseAudioMixerSummary, parseWelcome } from './lib/parsers.js'
import { VindralSocket } from './lib/socket.js'
import type { AudioMixerSummaryContent, OutgoingMessage, SetPropertyValueContent } from './types/messages.js'
import type {
	VindralAlarms,
	VindralBatchOptions,
	VindralCapabilities,
	VindralConnector,
	VindralCuePoints,
	VindralDiscoveryInstances,
	VindralEndpointList,
	VindralFileList,
	VindralGetPropertyOptions,
	VindralImageChecksum,
	VindralImageRequestOptions,
	VindralImageStreamOptions,
	VindralInputStatus,
	VindralLastErrors,
	VindralLicenseInfo,
	VindralLicenseValidation,
	VindralObjectList,
	VindralObjectProperties,
	VindralObjectPropertyJson,
	VindralObjectSelector,
	VindralSceneAudioLevels,
	VindralSetPropertyOptions,
	VindralSettings,
	VindralStatistics,
	VindralSystemInfo,
	VindralTargetStatistics,
	VindralTargetStatus,
	VindralWebSocketClients,
	VindralWebSocketSubscribers,
} from './types/http.js'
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
	/**
	 * Idle timeout in ms for the SSE keepalive stream. If no data (events or keepalive comments)
	 * is received within this window the stream is considered dead and the connection is reset.
	 * The Composer server emits a keepalive comment every 15 s, so the default of 45 000 ms
	 * (3× the keepalive cadence) gives ample margin. Defaults to `45000`.
	 */
	sseTimeout?: number
	/** Timeout in ms for HTTP requests to the Composer API. Defaults to `10000`. */
	requestTimeout?: number
	/**
	 * API key sent as the `apikey` request header on every HTTP request.
	 * Required when `apikeys.json` on the Composer host defines one or more keys.
	 * Leave unset (or empty) when the API is open (no keys configured).
	 */
	apiKey?: string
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
	sseTimeout: 45_000,
	requestTimeout: 10_000,
	apiKey: '',
}

/** Content string sent by Composer when an AudioMixer unsubscribe completes. */
const AUDIO_MIXER_UNSUBSCRIBED_CONTENT = 'unsubscribed from audio mixer'

type HttpQueryValue = string | number | boolean | undefined | null
type HttpQuery = Record<string, HttpQueryValue>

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
	private _sseAbortController: AbortController | undefined
	private _httpReconnectTimer: ReturnType<typeof setTimeout> | undefined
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
				this._stopSseStream()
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
			this._startSseStream()
		}
	}

	/** Permanently close the connection and disable reconnection. */
	disconnect(): void {
		this._stopSseStream()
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
	 * Clear the source of an input by GUID, stopping playback and clearing to black.
	 *
	 * Calls `GET /api/source/clear?target=<guid>`.
	 *
	 * @param target GUID of the input to clear (the `target` query parameter).
	 * @param signal Optional `AbortSignal` to cancel the request.
	 * @throws if not connected or the HTTP request fails.
	 */
	async clearSource(target: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/source/clear', 'Clear source', { target }, signal)
	}

	/**
	 * Reload the source of an input by GUID.
	 *
	 * Calls `GET /api/source/reload?target=<guid>`.
	 *
	 * @param target GUID of the input to reload (the `target` query parameter).
	 * @param signal Optional `AbortSignal` to cancel the request.
	 * @throws if not connected or the HTTP request fails.
	 */
	async reloadSource(target: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/source/reload', 'Reload source', { target }, signal)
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

	/**
	 * List all HTTP endpoints currently registered in Composer.
	 */
	async listEndpoints(signal?: AbortSignal): Promise<VindralEndpointList> {
		return this._httpGetJson<VindralEndpointList>('/api/endpoints', 'Endpoint list', undefined, signal)
	}

	/**
	 * Get runtime capabilities (GPU, NVENC/NVDEC, DeckLink, fonts, storage, FFmpeg).
	 */
	async getCapabilities(signal?: AbortSignal): Promise<VindralCapabilities> {
		return this._httpGetJson('/api/capabilities', 'Capabilities', undefined, signal)
	}

	/**
	 * List discovered service instances from the discovery subsystem.
	 */
	async listDiscoveredInstances(signal?: AbortSignal): Promise<VindralDiscoveryInstances> {
		return this._httpGetJson('/api/discovery/instances', 'Discovery instances', undefined, signal)
	}

	/**
	 * Get current runtime and project statistics.
	 */
	async getStatistics(signal?: AbortSignal): Promise<VindralStatistics> {
		return this._httpGetJson('/api/getstatistics', 'Statistics', undefined, signal)
	}

	/**
	 * Get statistics for RTMP targets.
	 */
	async getTargetStatistics(signal?: AbortSignal): Promise<VindralTargetStatistics> {
		return this._httpGetJson('/api/targets/getstatistics', 'Target statistics', undefined, signal)
	}

	/**
	 * Get cached recent error entries from Composer.
	 */
	async getLastErrors(signal?: AbortSignal): Promise<VindralLastErrors> {
		return this._httpGetJson('/api/lasterror/get', 'Last errors', undefined, signal)
	}

	/**
	 * Get current alarm status and counters.
	 */
	async getAlarms(signal?: AbortSignal): Promise<VindralAlarms> {
		return this._httpGetJson('/api/alarms/get', 'Alarms get', undefined, signal)
	}

	/**
	 * Clear active alarms and return updated alarm state.
	 */
	async clearAlarms(signal?: AbortSignal): Promise<VindralAlarms> {
		return this._httpGetJson('/api/alarms/clear', 'Alarms clear', undefined, signal)
	}

	/**
	 * Get system information for the Composer host.
	 */
	async getSystemInfo(signal?: AbortSignal): Promise<VindralSystemInfo> {
		return this._httpGetJson('/api/systeminfo/get', 'System info', undefined, signal)
	}

	/**
	 * Get raw performance information HTML.
	 */
	async getPerformanceInfoHtml(signal?: AbortSignal): Promise<string> {
		return this._httpGetText('/api/performance/get', 'Performance info', undefined, signal)
	}

	/**
	 * Get the full performance report HTML.
	 */
	async getPerformanceReportHtml(signal?: AbortSignal): Promise<string> {
		return this._httpGetText('/api/reports/getperformancereport', 'Performance report', undefined, signal)
	}

	/**
	 * Get configured autotest duration in seconds.
	 */
	async getAutotestDuration(signal?: AbortSignal): Promise<number> {
		const value = await this._httpGetText('/api/autotest/getduration', 'Autotest get duration', undefined, signal)
		const parsed = Number(value)
		if (Number.isNaN(parsed)) throw new Error(`Autotest get duration failed: invalid numeric response "${value}"`)
		return parsed
	}

	/**
	 * Set autotest duration in seconds.
	 */
	async setAutotestDuration(duration: number, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/autotest/setduration', 'Autotest set duration', { duration }, signal)
	}

	/**
	 * Mark autotest as completed.
	 */
	async setAutotestCompleted(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/autotest/setcompleted', 'Autotest set completed', undefined, signal)
	}

	/**
	 * Execute a batch layer command (`showlayer`, `hidelayer`, or `showlayersolo`).
	 */
	async executeBatchCommand(
		command: 'showlayer' | 'hidelayer' | 'showlayersolo',
		batch: string,
		options?: VindralBatchOptions,
		signal?: AbortSignal
	): Promise<void> {
		await this._httpGetVoid(
			`/api/batch/${command}`,
			'Batch command',
			{ batch, scene: options?.scene, comparison: options?.comparison },
			signal
		)
	}

	/**
	 * Show all layers matching a batch tag.
	 */
	async showBatchLayer(batch: string, options?: VindralBatchOptions, signal?: AbortSignal): Promise<void> {
		await this.executeBatchCommand('showlayer', batch, options, signal)
	}

	/**
	 * Hide all layers matching a batch tag.
	 */
	async hideBatchLayer(batch: string, options?: VindralBatchOptions, signal?: AbortSignal): Promise<void> {
		await this.executeBatchCommand('hidelayer', batch, options, signal)
	}

	/**
	 * Show matching batch-tagged layers and hide other tagged layers in scope.
	 */
	async showBatchLayerSolo(batch: string, options?: VindralBatchOptions, signal?: AbortSignal): Promise<void> {
		await this.executeBatchCommand('showlayersolo', batch, options, signal)
	}

	/** Start Composer processing. */
	async startComposer(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/start', 'Start composer', undefined, signal)
	}

	/** Stop Composer processing. */
	async stopComposer(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/stop', 'Stop composer', undefined, signal)
	}

	/** Exit the Composer application. */
	async exitComposer(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/exit', 'Exit composer', undefined, signal)
	}

	/** Save the current project, optionally to a specific path. */
	async saveProject(path?: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/project/save', 'Project save', { path }, signal)
	}

	/** Get the raw XML for the currently loaded project. */
	async getProjectXml(signal?: AbortSignal): Promise<string> {
		return this._httpGetText('/api/project/getxml', 'Project XML', undefined, signal)
	}

	/** Reload the latest project version from disk. */
	async loadLatestProjectVersion(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/project/loadlatestversion', 'Project load latest version', undefined, signal)
	}

	/** Set a property on the Project object itself. */
	async setProjectProperty(property: string, value: string | number | boolean, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/project/setproperty', 'Project set property', { property, value }, signal)
	}

	/** List files/directories in the project directory. */
	async listProjectFiles(path?: string, signal?: AbortSignal): Promise<VindralFileList> {
		return this._httpGetJson('/api/files/project', 'Project files', { path }, signal)
	}

	/** List files/directories in the media directory. */
	async listMediaFiles(path?: string, signal?: AbortSignal): Promise<VindralFileList> {
		return this._httpGetJson('/api/files/media', 'Media files', { path }, signal)
	}

	/** List files/directories in the video directory. */
	async listVideoFiles(path?: string, signal?: AbortSignal): Promise<VindralFileList> {
		return this._httpGetJson('/api/files/video', 'Video files', { path }, signal)
	}

	/** List files/directories in the images directory. */
	async listImageFiles(path?: string, signal?: AbortSignal): Promise<VindralFileList> {
		return this._httpGetJson('/api/files/images', 'Image files', { path }, signal)
	}

	/** Get all cue points from a CAV player. */
	async getCuePoints(selector: VindralObjectSelector, signal?: AbortSignal): Promise<VindralCuePoints> {
		this._assertObjectSelector(selector, 'get cue points')
		return this._httpGetJson('/api/cavgetcuepoints', 'CAV get cue points', this._selectorQuery(selector), signal)
	}

	/** Jump a CAV player to the specified cue point id. */
	async jumpToCuePoint(selector: VindralObjectSelector, cuePointId: string, signal?: AbortSignal): Promise<void> {
		this._assertObjectSelector(selector, 'jump to cue point')
		await this._httpGetVoid(
			'/api/cavjumptocuepoint',
			'CAV jump to cue point',
			{ ...this._selectorQuery(selector), cuepointid: cuePointId },
			signal
		)
	}

	/** Get the latest face detection image for a face detector component. */
	async getFaceDetectImage(target: string, signal?: AbortSignal): Promise<Response> {
		return this._httpGetResponse('/api/facedetect/getimage', 'Face detect image', { target }, signal)
	}

	/** Get an image checksum for a scene. */
	async getImageChecksum(scene?: string, signal?: AbortSignal): Promise<VindralImageChecksum> {
		return this._httpGetJson('/api/image/checksum', 'Image checksum', { scene }, signal)
	}

	/** Compare a scene checksum with or store it under a named step. */
	async compareOrStoreImageChecksum(
		step: string,
		scene?: string,
		signal?: AbortSignal
	): Promise<VindralImageChecksum> {
		return this._httpGetJson(
			'/api/image/checksum/compareorstore',
			'Image checksum compare/store',
			{ step, scene },
			signal
		)
	}

	/** Get a rendered image snapshot as a binary HTTP response. */
	async getImage(options?: VindralImageRequestOptions, signal?: AbortSignal): Promise<Response> {
		return this._httpGetResponse('/api/image/get', 'Image get', options as HttpQuery | undefined, signal)
	}

	/** Get the HTML preview page for image streaming. */
	async getImagePreviewHtml(signal?: AbortSignal): Promise<string> {
		return this._httpGetText('/api/image/preview', 'Image preview', undefined, signal)
	}

	/** Open an MJPEG image stream response. */
	async streamImage(options?: VindralImageStreamOptions, signal?: AbortSignal): Promise<Response> {
		return this._httpGetResponse('/api/image/stream', 'Image stream', options as HttpQuery | undefined, signal)
	}

	/** Send metadata to a Vindral CDN metadata target. */
	async sendMetadata(targetId: string, message: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/metadata/send', 'Metadata send', { targetid: targetId, message }, signal)
	}

	/** List named Composer objects, optionally filtered by object type. */
	async listObjects(type?: string, signal?: AbortSignal): Promise<VindralObjectList> {
		return this._httpGetJson('/api/objects/list', 'Objects list', { type }, signal)
	}

	/** Get all properties for a selected object. */
	async getObjectProperties(selector: VindralObjectSelector, signal?: AbortSignal): Promise<VindralObjectProperties> {
		this._assertObjectSelector(selector, 'get object properties')
		return this._httpGetJson(
			'/api/objects/getproperties',
			'Object properties',
			this._selectorQuery(selector),
			signal
		)
	}

	/** Set a property value on a selected object. */
	async setProperty(options: VindralSetPropertyOptions, signal?: AbortSignal): Promise<void> {
		this._assertObjectSelector(options, 'set property')
		await this._httpGetVoid(
			'/api/setproperty',
			'Set property',
			{ ...this._selectorQuery(options), property: options.property, value: options.value },
			signal
		)
	}

	/** Invoke a command on a selected object. */
	async invokeCommand(selector: VindralObjectSelector, command: string, signal?: AbortSignal): Promise<void> {
		this._assertObjectSelector(selector, 'invoke command')
		await this._httpGetVoid(
			'/api/invokecommand',
			'Invoke command',
			{ ...this._selectorQuery(selector), command },
			signal
		)
	}

	/** Get a property value from a selected object (text by default, JSON with `format: 'json'`). */
	async getProperty(
		options: VindralGetPropertyOptions & { format: 'json' },
		signal?: AbortSignal
	): Promise<VindralObjectPropertyJson>
	async getProperty(options: VindralGetPropertyOptions, signal?: AbortSignal): Promise<string>
	async getProperty(
		options: VindralGetPropertyOptions,
		signal?: AbortSignal
	): Promise<VindralObjectPropertyJson | string> {
		this._assertObjectSelector(options, 'get property')
		const response = await this._httpGetResponse(
			'/api/getproperty',
			'Get property',
			{ ...this._selectorQuery(options), property: options.property, format: options.format },
			signal
		)
		if (options.format === 'json') {
			return response.json() as Promise<VindralObjectPropertyJson>
		}
		return response.text()
	}

	/** Get all Composer settings. */
	async getSettings(signal?: AbortSignal): Promise<VindralSettings> {
		return this._httpGetJson('/api/settings/get', 'Settings get', undefined, signal)
	}

	/** Get all Composer settings in JSON form (alias endpoint). */
	async getSettingsJson(signal?: AbortSignal): Promise<VindralSettings> {
		return this._httpGetJson('/api/settings/getjson', 'Settings get JSON', undefined, signal)
	}

	/** Set a Composer setting value. */
	async setSetting(property: string, value: string | number | boolean, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/settings/set', 'Settings set', { property, value }, signal)
	}

	/** Get current license information. */
	async getLicenseInfo(signal?: AbortSignal): Promise<VindralLicenseInfo> {
		return this._httpGetJson('/api/license/get', 'License get', undefined, signal)
	}

	/** Validate and return license status flags. */
	async validateLicense(signal?: AbortSignal): Promise<VindralLicenseValidation> {
		return this._httpGetJson('/api/license/validate', 'License validate', undefined, signal)
	}

	/** Get status for all inputs. */
	async getInputStatus(signal?: AbortSignal): Promise<VindralInputStatus> {
		return this._httpGetJson('/api/inputs/get/status', 'Inputs status', undefined, signal)
	}

	/** Get status for SRT inputs. */
	async getSrtInputStatus(signal?: AbortSignal): Promise<VindralInputStatus> {
		return this._httpGetJson('/api/inputs/get/srt', 'SRT inputs status', undefined, signal)
	}

	/** Get status for all targets. */
	async getTargetStatus(signal?: AbortSignal): Promise<VindralTargetStatus> {
		return this._httpGetJson('/api/targets/get/status', 'Targets status', undefined, signal)
	}

	/** Get status for SRT targets. */
	async getSrtTargetStatus(signal?: AbortSignal): Promise<VindralTargetStatus> {
		return this._httpGetJson('/api/targets/get/srt', 'SRT targets status', undefined, signal)
	}

	/** Get status for RTMP targets. */
	async getRtmpTargetStatus(signal?: AbortSignal): Promise<VindralTargetStatus> {
		return this._httpGetJson('/api/targets/get/rtmp', 'RTMP targets status', undefined, signal)
	}

	/** Execute a command on a target within a scene. */
	async executeTargetCommand(scene: string, target: string, command: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid(
			'/api/target/executecommand',
			'Target execute command',
			{ scene, target, command },
			signal
		)
	}

	/** Get scene audio peak levels measured over the last second. */
	async getSceneAudioLevelLastSecond(scene: string, signal?: AbortSignal): Promise<VindralSceneAudioLevels> {
		return this._httpGetJson(
			'/scene/audio/getaudiolevellastsecond',
			'Scene audio level last second',
			{ scene },
			signal
		)
	}

	/** Enable or disable scene rendering. */
	async setSceneRenderDisabled(scene: string, disabled: boolean, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid(
			'/scene/disablerender',
			'Scene disable render',
			{ target: scene, value: disabled },
			signal
		)
	}

	/** List currently connected WebSocket clients. */
	async listWebSocketClients(signal?: AbortSignal): Promise<VindralWebSocketClients> {
		return this._httpGetJson('/api/websocket/clients', 'WebSocket clients', undefined, signal)
	}

	/** Get subscriber counts per WebSocket subscription channel. */
	async getWebSocketSubscribers(signal?: AbortSignal): Promise<VindralWebSocketSubscribers> {
		return this._httpGetJson('/api/websocket/subscribers', 'WebSocket subscribers', undefined, signal)
	}

	/** Disconnect a specific WebSocket client by IP, optionally with a reason. */
	async disconnectWebSocketClient(ip: string, reason?: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/websocket/disconnect', 'WebSocket disconnect', { ip, reason }, signal)
	}

	/** Disconnect all WebSocket clients, optionally with a reason. */
	async disconnectAllWebSocketClients(reason?: string, signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/websocket/disconnectall', 'WebSocket disconnect all', { reason }, signal)
	}

	/** Trigger a debug warning log entry inside Composer. */
	async triggerDebugWarning(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/debug/warning', 'Debug warning', undefined, signal)
	}

	/** Trigger a debug error log entry inside Composer. */
	async triggerDebugError(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/debug/error', 'Debug error', undefined, signal)
	}

	/** Trigger a debug fatal log entry inside Composer. */
	async triggerDebugFatal(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/debug/fatal', 'Debug fatal', undefined, signal)
	}

	/** Trigger a debug global exception in Composer. */
	async triggerDebugGlobalException(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/debug/globalexception', 'Debug global exception', undefined, signal)
	}

	/** Set system state to congestive (debug/test endpoint). */
	async setCongestiveState(signal?: AbortSignal): Promise<void> {
		await this._httpGetVoid('/api/tests/setcongestive', 'Set congestive state', undefined, signal)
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
			// Defer 'connected' until the SSE stream confirms the HTTP API is reachable
			this._startSseStream()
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

	private _startSseStream(): void {
		this._stopSseStream()
		const controller = new AbortController()
		this._sseAbortController = controller
		void this._runSseStream(controller.signal)
	}

	private _stopSseStream(): void {
		this._sseAbortController?.abort()
		this._sseAbortController = undefined
	}

	private _clearHttpReconnectTimer(): void {
		if (this._httpReconnectTimer !== undefined) {
			clearTimeout(this._httpReconnectTimer)
			this._httpReconnectTimer = undefined
		}
	}

	private async _runSseStream(signal: AbortSignal): Promise<void> {
		const watchdogController = new AbortController()
		let watchdogTimer: ReturnType<typeof setTimeout> | undefined

		const resetWatchdog = (): void => {
			clearTimeout(watchdogTimer)
			watchdogTimer = setTimeout(() => {
				watchdogController.abort()
			}, this._options.sseTimeout)
		}

		try {
			const url = new URL(this._httpUrl('/api/events/subscribe'))
			url.searchParams.set('topics', 'performance')

			const headers: Record<string, string> = {}
			if (this._options.apiKey) headers['apikey'] = this._options.apiKey

			const response = await fetch(url, {
				signal: AbortSignal.any([signal, watchdogController.signal]),
				headers,
			})

			if (!response.ok) throw new Error(`SSE subscribe failed: HTTP ${response.status}`)

			// Response headers received — the HTTP API is reachable
			if (!this._httpHealthy && this._connectionStatus !== VindralConnectionStatus.CLOSED) {
				this._httpHealthy = true
				this._connectionStatus = VindralConnectionStatus.CONNECTED
				this.emit('connected')
			}

			resetWatchdog()

			if (!response.body) throw new Error('SSE subscribe returned no response body')
			const reader = response.body.getReader()
			try {
				while (true) {
					const { done } = await reader.read()
					if (done) break
					resetWatchdog()
				}
			} finally {
				clearTimeout(watchdogTimer)
				reader.releaseLock()
			}

			// Stream ended cleanly (e.g. server shutdown); treat as a failure unless we closed it
			if (!signal.aborted) {
				this._handleSseFailure()
			}
		} catch (err) {
			clearTimeout(watchdogTimer)
			if (signal.aborted) return
			this.emit('debug', `SSE stream failed: ${err instanceof Error ? err.message : String(err)}`)
			this._handleSseFailure()
		}
	}

	private _handleSseFailure(): void {
		this._stopSseStream()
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
						this._startSseStream()
					}
				}, this._options.reconnectInterval)
			}
		}
	}

	private _assertHttpEnabled(): void {
		if (this._options.httpPort === 0) throw new Error('HTTP API is disabled (httpPort is 0)')
	}

	private _assertConnected(action: string): void {
		if (this._connectionStatus !== VindralConnectionStatus.CONNECTED) {
			throw new Error(`Cannot ${action}: not connected`)
		}
	}

	private _assertConnectedHttp(action: string): void {
		this._assertHttpEnabled()
		this._assertConnected(action)
	}

	private _assertObjectSelector(selector: VindralObjectSelector, action: string): void {
		if (!selector.target && !selector.targetName && !selector.targetType) {
			throw new Error(`Cannot ${action}: one of target, targetName, targetType is required`)
		}
	}

	private _selectorQuery(selector: VindralObjectSelector): HttpQuery {
		return {
			target: selector.target,
			targetname: selector.targetName,
			targettype: selector.targetType,
		}
	}

	private _buildUrl(path: string, query?: HttpQuery): URL {
		const url = new URL(this._httpUrl(path))
		if (query) {
			for (const [key, rawValue] of Object.entries<HttpQueryValue>(query)) {
				if (rawValue === undefined || rawValue === null) continue
				url.searchParams.set(key, String(rawValue))
			}
		}
		return url
	}

	private async _httpGetResponse(
		path: string,
		name: string,
		query?: HttpQuery,
		signal?: AbortSignal
	): Promise<Response> {
		this._assertConnectedHttp(name.toLowerCase())
		return this._httpFetch(this._buildUrl(path, query), name, signal)
	}

	private async _httpGetJson<T>(path: string, name: string, query?: HttpQuery, signal?: AbortSignal): Promise<T> {
		const response = await this._httpGetResponse(path, name, query, signal)
		return response.json() as Promise<T>
	}

	private async _httpGetText(path: string, name: string, query?: HttpQuery, signal?: AbortSignal): Promise<string> {
		const response = await this._httpGetResponse(path, name, query, signal)
		return response.text()
	}

	private async _httpGetVoid(path: string, name: string, query?: HttpQuery, signal?: AbortSignal): Promise<void> {
		await this._httpGetResponse(path, name, query, signal)
	}

	private async _httpFetch(url: URL | string, name: string, signal?: AbortSignal): Promise<Response> {
		const abortSignal = signal
			? AbortSignal.any([signal, AbortSignal.timeout(this._options.requestTimeout)])
			: AbortSignal.timeout(this._options.requestTimeout)

		const headers: Record<string, string> = {}
		if (this._options.apiKey) headers['apikey'] = this._options.apiKey

		const response = await fetch(url, { signal: abortSignal, headers })
		if (!response.ok) {
			const body = await response.text().catch(() => '')
			throw new Error(`${name} failed: HTTP ${response.status}${body ? ` — ${body}` : ''}`)
		}
		return response
	}

	private _httpUrl(path: string): string {
		return `http://${this._options.host}:${this._options.httpPort}${path}`
	}
}
