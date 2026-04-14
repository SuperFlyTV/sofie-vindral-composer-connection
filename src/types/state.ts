/**
 * Typed state model for Vindral Composer, built from incoming WebSocket messages.
 */

// ---------------------------------------------------------------------------
// AudioMixer state
// ---------------------------------------------------------------------------

export type ComposerPropertyType = 'number' | 'boolean' | 'string' | 'enum'

export interface AudioMixerProperty {
	propertyName: string
	propertyDescription: string
	/** Resolved TypeScript type category */
	propertyType: ComposerPropertyType
	/** Raw Composer type string (e.g. "Single", "Boolean") */
	rawPropertyType: string
	canWrite: boolean
	value: number | string | boolean
	/** Enum type name, if propertyType is "enum" */
	valueEnum?: string
}

export interface AudioMixerStrip {
	id: string
	name: string
	sortOrder: number
	/** Composer object type string */
	type: string
	properties: AudioMixerProperty[]
}

export interface AudioMixerState {
	strips: AudioMixerStrip[]
}

// ---------------------------------------------------------------------------
// Info state (from Welcome message)
// ---------------------------------------------------------------------------

export interface ComposerInfo {
	composerVersion: string
	projectName: string
	composerOS: string
}

// ---------------------------------------------------------------------------
// Top-level state
// ---------------------------------------------------------------------------

export interface VindralState {
	info: ComposerInfo
	/** Present once subscribed to AudioMixer; undefined otherwise */
	audioMixer: AudioMixerState | undefined
}
