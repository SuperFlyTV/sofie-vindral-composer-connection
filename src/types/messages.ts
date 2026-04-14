/**
 * Wire-protocol types for the Vindral Composer WebSocket API.
 *
 * All messages are JSON-encoded objects with a `Type` string and a `Content`
 * string (which is itself sometimes a JSON-encoded string).
 *
 * @see https://composer.docs.vindral.com/docs/websocket-api
 */

// ---------------------------------------------------------------------------
// Outgoing messages (client → Composer)
// ---------------------------------------------------------------------------

export interface SubscribeMessage {
	Type: 'Subscribe'
	Content: string // channel name, e.g. "AudioMixer"
}

export interface UnsubscribeMessage {
	Type: 'Unsubscribe'
	Content: string // channel name, e.g. "AudioMixer"
}

export interface SetPropertyValueMessage {
	Type: 'SetPropertyValueByObjectId'
	Content: string // JSON-encoded SetPropertyValueContent
}

export interface SetPropertyValueContent {
	ObjectId: string
	PropertyName: string
	Value: string | number | boolean
}

export type OutgoingMessage = SubscribeMessage | UnsubscribeMessage | SetPropertyValueMessage

// ---------------------------------------------------------------------------
// Incoming messages (Composer → client)
// ---------------------------------------------------------------------------

/** Sent immediately on connect. Content is a JSON-encoded WelcomeContent. */
export interface WireWelcomeMessage {
	Type: 'Welcome'
	Content: string // JSON-encoded WelcomeContent
}

export interface WelcomeContent {
	ComposerVersion: string
	ComposerProjectFullPathName: string
	ComposerOS: string
}

/** Sent after subscribing to AudioMixer and whenever the mixer state changes. */
export interface WireAudioMixerSummaryMessage {
	Type: 'AudioMixerSummary'
	Content: string // JSON-encoded AudioMixerSummaryContent
}

export interface AudioMixerSummaryContent {
	AudioMixerStrips: WireAudioMixerStrip[]
}

export interface WireAudioMixerStrip {
	Id: string
	Name: string
	Properties: WireComposerProperty[]
	SortOrder: number
	Type: string
}

export interface WireComposerProperty {
	PropertyDescription: string
	PropertyName: string
	/** Composer type string, e.g. "Single", "Boolean", "string", or an enum name */
	PropertyType: string
	CanWrite: boolean
	Value: number | string | boolean
	ValueEnum?: string
}

/** A plain text confirmation or notification. */
export interface WireTextMessage {
	Type: string
	Content: string
}

export type IncomingMessage = WireWelcomeMessage | WireAudioMixerSummaryMessage | WireTextMessage
