import type {
	AudioMixerSummaryContent,
	WelcomeContent,
	WireAudioMixerStrip,
	WireComposerProperty,
} from '../types/messages.js'
import type { AudioMixerProperty, AudioMixerState, AudioMixerStrip, ComposerPropertyType } from '../types/state.js'

function resolvePropertyType(composerType: string): ComposerPropertyType {
	switch (composerType) {
		case 'Single':
			return 'number'
		case 'Boolean':
			return 'boolean'
		case 'String': // Composer uses PascalCase for all type names
			return 'string'
		default:
			return 'enum'
	}
}

function parseProperty(wire: WireComposerProperty): AudioMixerProperty {
	return {
		propertyName: wire.PropertyName,
		propertyDescription: wire.PropertyDescription,
		propertyType: resolvePropertyType(wire.PropertyType),
		rawPropertyType: wire.PropertyType,
		canWrite: wire.CanWrite,
		value: wire.Value,
		valueEnum: wire.ValueEnum,
	}
}

function parseStrip(wire: WireAudioMixerStrip, index: number): AudioMixerStrip {
	return {
		id: wire.Id || `strip-${index}`,
		name: wire.Name || `Strip ${index + 1}`,
		sortOrder: wire.SortOrder,
		type: wire.Type,
		properties: wire.Properties.map(parseProperty),
	}
}

export function parseAudioMixerSummary(content: AudioMixerSummaryContent): AudioMixerState {
	const strips = (content.AudioMixerStrips ?? []).map((strip, i) => parseStrip(strip, i))
	return { strips }
}

export function parseWelcome(content: WelcomeContent): {
	composerVersion: string
	projectName: string
	composerOS: string
} {
	const projectPath = content.ComposerProjectFullPathName ?? ''
	const projectName = projectPath ? (projectPath.split(/\/|\\/).pop() ?? '') : ''
	return {
		composerVersion: content.ComposerVersion ?? '',
		projectName,
		composerOS: content.ComposerOS ?? '',
	}
}
