export { VindralComposer, VindralConnectionStatus } from './connection.js'
export type { VindralComposerOptions, VindralComposerEvents } from './connection.js'

export type {
	VindralState,
	ComposerInfo,
	AudioMixerState,
	AudioMixerStrip,
	AudioMixerProperty,
	ComposerPropertyType,
} from './types/state.js'
export type { OutgoingMessage, SetPropertyValueContent } from './types/messages.js'
export type { VindralConnector } from './types/http.js'

export { VindralSocketStatus } from './lib/socket.js'
