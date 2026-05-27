/**
 * Types for the Vindral Composer HTTP Web API.
 *
 * @see https://composer.docs.vindral.com/docs/web-api
 */

// ---------------------------------------------------------------------------
// Shared

export type VindralJsonObject = Record<string, unknown>
export type VindralJsonArray = unknown[]

export interface VindralObjectSelector {
	target?: string
	targetName?: string
	targetType?: string
}

export type VindralBatchComparison = 'EQUALS' | 'STARTSWITH' | 'ENDSWITH' | 'CONTAINS'

export interface VindralBatchOptions {
	scene?: string
	comparison?: VindralBatchComparison
}

export interface VindralImageRequestOptions {
	scene?: string
	quality?: number
	width?: number
	height?: number
}

export interface VindralImageStreamOptions extends VindralImageRequestOptions {
	fps?: number
}

export interface VindralGetPropertyOptions extends VindralObjectSelector {
	property: string
	format?: 'json'
}

export interface VindralSetPropertyOptions extends VindralObjectSelector {
	property: string
	value: string | number | boolean
}

// ---------------------------------------------------------------------------
// Endpoint metadata

export interface VindralEndpointParameter {
	name: string
	type: string
	required: boolean
	description: string
}

export interface VindralEndpointDefinition {
	path: string
	category: string
	description: string
	responseType: string
	method: string
	requiresBuilderApi: boolean
	parameters: VindralEndpointParameter[]
}

export interface VindralEndpointList {
	count: number
	builderApiEnabled: boolean
	endpoints: VindralEndpointDefinition[]
}

// ---------------------------------------------------------------------------
// Connector API

export interface VindralConnector {
	Id: string
	Name: string
	IsActive: boolean
	InvokeCount: number
	Description: string
}

// ---------------------------------------------------------------------------
// JSON responses

export interface VindralAlarms {
	AlarmActive: string | boolean
	AlarmActivatedDateTime: string
	AlarmCreatedCount: string | number
	AlarmClearedDateTime: string
	AlarmClearedCount: string | number
}

export interface VindralCapabilitiesCudaDevice {
	index: number
	name: string
	computeCapability: string
	totalMemoryMb: number
	multiProcessorCount: number
	clockRateMhz: number
	memoryClockRateMhz: number
	computeMode: string
	tccDriver: boolean
	eccEnabled: boolean
	pciBusId: number
	pciDeviceId: number
}

export interface VindralCapabilitiesNvdecCodec {
	codec: string
	bitDepth: number
	supported: boolean
	numDecoders: number
	maxWidth: number
	maxHeight: number
	minWidth: number
	minHeight: number
}

export interface VindralCapabilitiesDecklinkChannel {
	index: number
	name: string
}

export interface VindralCapabilitiesDrive {
	name: string
	totalSizeMb: number
	availableFreeMb: number
	format: string
	type: string
}

export interface VindralCapabilities {
	runtime: {
		binaryPath: string
		version: string
	}
	cuda: {
		driverVersion: string
		deviceCount: number
		activeDeviceId: number
		devices: VindralCapabilitiesCudaDevice[]
	}
	nvenc: {
		available: boolean
		supportedCodecs: string[]
		maxConcurrentSessions: string | number
	}
	nvde: {
		codecs: VindralCapabilitiesNvdecCodec[]
	}
	ndi: {
		runtimePresent: boolean
	}
	decklink: {
		devices: string[]
		channels: VindralCapabilitiesDecklinkChannel[]
	}
	fonts: {
		count: number
		families: string[]
	}
	storage: {
		drives: VindralCapabilitiesDrive[]
	}
	ffmpeg: {
		version: string
		path: string
	}
	timestamp: string
}

export type VindralCuePoints = VindralJsonObject

export interface VindralDiscoveryInstance {
	[key: string]: unknown
}

export type VindralDiscoveryInstances = VindralDiscoveryInstance[]

export interface VindralFileEntry {
	name: string
	fullPath: string
	size: number
	lastModified: string
	isDirectory: boolean
}

export type VindralFileList = VindralFileEntry[]

export interface VindralStatistics {
	DateTime: string
	MachineName: string
	ApplicationVersion: string
	LastProjectFile: string
	PlaybackState: string
	FramesProcessed: number
	NumAuthorizedApiCalls: number
	CpuLoad?: string
	GpuUtilization?: string
	[key: string]: unknown
}

export type VindralImageChecksum = VindralJsonObject

export interface VindralInputStatusItem {
	Id: string
	Name: string
	Type: string
	RunningIndicatorState: string
	WarningActive: boolean
	LastWarningMessage: string
	[key: string]: unknown
}

export type VindralInputStatus = VindralInputStatusItem[]

export interface VindralLastErrorEntry {
	DateTime?: string
	Level?: string
	Message?: string
	[key: string]: unknown
}

export type VindralLastErrors = VindralLastErrorEntry[]

export interface VindralLicenseInfo {
	MaxChannels: number
	MaxInstances: number
	PushUsageToLicenseServer: boolean
	OnlyVerifyWithLicenseServerAtStart: boolean
	LicenseKey: string | null
	CompanyName: string | null
	ProductName: string | null
	HostName: string | null
	HostNameKey: string | null
	LockedToHostName: boolean
	MaxAssemblyMainVersion: number
	CreatedDate: string
	LicenseType: string | null
	ContactPerson: string | null
	Expirydate: string
	Guid: string
	Comment: string
	PluginLicenses: unknown[]
	IsTrial: boolean
	CopyrightInfo: string
	ProjectKey: string
}

export interface VindralLicenseValidation {
	IsTrial: boolean
	IsEvaluation: boolean
	IsValidLicenseFile: boolean
	IsVerifiedByLicenseServer: boolean
	IsPostedToLicensedServer: boolean
	IsExpired: boolean
	IsLocked: boolean
	ChecksumError: boolean
}

export type VindralObjectProperties = VindralJsonObject

export interface VindralObjectSummary {
	Id: string
	Name: string
	Type: string
	[key: string]: unknown
}

export type VindralObjectList = VindralObjectSummary[]

export interface VindralSettings {
	ProjectsDirectory: string
	MediaDirectory: string
	HttpApiPort: number
	EnableHttpApi: boolean
	EnableBuilderApi: boolean
	EnableWebSockets: boolean
	WebSocketsPort: number
	EnablePrometheus: boolean
	EnableScriptEngine: boolean
	[key: string]: unknown
}

export interface VindralSystemInfo {
	applicationName: string
	applicationVersion: string
	machineName: string
	osVersion: string
	[key: string]: string | number | boolean | null | undefined
}

export interface VindralTargetStatusItem {
	Id: string
	Name: string
	Type?: string
	RunningIndicatorState: string
	WarningActive?: boolean
	LastWarningMessage?: string
	ConnectionStatus?: string
	OutgoingBitRate?: string
	RunningServerAddress?: string
	CurrentRTMPEndPoint?: string
	[key: string]: unknown
}

export type VindralTargetStatus = VindralTargetStatusItem[]

export interface VindralRtmpTargetStatistics {
	Name: string
	ConnectionStatus: string
	CurrentRTMPEndPoint: string
	OutgoingBitRateMbitPerSecond: string | number
	ErrorCount: string | number
	WarningCount: string | number
	RunningIndicatorState: string
	[key: string]: unknown
}

export interface VindralTargetStatistics {
	MachineName: string
	Project: string
	DateTimeString: string
	RtmpTargets: VindralRtmpTargetStatistics[]
	[key: string]: unknown
}

export interface VindralWebSocketClient {
	ip?: string
	address?: string
	[key: string]: unknown
}

export type VindralWebSocketClients = VindralWebSocketClient[]

export interface VindralWebSocketSubscribers {
	AudioMixer?: number
	Components?: number
	Thumbnails?: number
	ComponentLogs?: number
	SystemInformation?: number
	LogFile?: number
	[key: string]: number | undefined
}

export type VindralSceneAudioLevels = VindralJsonObject

// ---------------------------------------------------------------------------
// Flexible property response

export type VindralObjectPropertyJson = VindralJsonObject | VindralJsonArray | string | number | boolean | null
