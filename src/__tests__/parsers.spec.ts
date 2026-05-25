import { describe, expect, it } from 'vitest'

import { parseAudioMixerSummary, parseWelcome } from '../lib/parsers.js'
import type { AudioMixerSummaryContent, WelcomeContent } from '../types/messages.js'

describe('parseWelcome', () => {
	it('parses version, OS, and extracts project name from full path', () => {
		const content: WelcomeContent = {
			ComposerVersion: '4.2.0',
			ComposerProjectFullPathName: '/home/user/projects/my-project.cpr',
			ComposerOS: 'Linux',
		}
		const result = parseWelcome(content)
		expect(result).toEqual({
			composerVersion: '4.2.0',
			projectName: 'my-project.cpr',
			composerOS: 'Linux',
		})
	})

	it('handles empty project path', () => {
		const content: WelcomeContent = {
			ComposerVersion: '4.0.0',
			ComposerProjectFullPathName: '',
			ComposerOS: 'Windows',
		}
		const result = parseWelcome(content)
		expect(result.projectName).toBe('')
	})

	it('handles missing fields gracefully', () => {
		const content = {} as WelcomeContent
		const result = parseWelcome(content)
		expect(result.composerVersion).toBe('')
		expect(result.projectName).toBe('')
		expect(result.composerOS).toBe('')
	})

	it('handles windows path', () => {
		const content: WelcomeContent = {
			ComposerVersion: '4.2.0',
			ComposerProjectFullPathName: 'C:\\Program Files\\RealSprint AB\\Vindral Composer\\Projects\\my-project.cpr',
			ComposerOS: 'Linux',
		}
		const result = parseWelcome(content)
		expect(result.projectName).toBe('my-project.cpr')
	})
})

describe('parseAudioMixerSummary', () => {
	it('parses a full AudioMixerSummary into typed state', () => {
		const content: AudioMixerSummaryContent = {
			AudioMixerStrips: [
				{
					Id: 'strip-001',
					Name: 'Camera 1',
					SortOrder: 0,
					Type: 'Input',
					Properties: [
						{
							PropertyName: 'Volume',
							PropertyDescription: 'Volume level',
							PropertyType: 'Single',
							CanWrite: true,
							Value: 0.8,
						},
						{
							PropertyName: 'Mute',
							PropertyDescription: 'Mute the input',
							PropertyType: 'Boolean',
							CanWrite: true,
							Value: false,
						},
						{
							PropertyName: 'VuMeterConfiguration',
							PropertyDescription: 'VU meter config',
							PropertyType: 'VuMeterConfigurationEnum',
							CanWrite: true,
							Value: 'PostFader',
							ValueEnum: 'VuMeterConfigurationEnum',
						},
					],
				},
			],
		}

		const result = parseAudioMixerSummary(content)

		expect(result.strips).toHaveLength(1)
		const strip = result.strips[0]
		expect(strip.id).toBe('strip-001')
		expect(strip.name).toBe('Camera 1')
		expect(strip.sortOrder).toBe(0)
		expect(strip.type).toBe('Input')
		expect(strip.properties).toHaveLength(3)

		const volume = strip.properties[0]
		expect(volume.propertyName).toBe('Volume')
		expect(volume.propertyType).toBe('number')
		expect(volume.canWrite).toBe(true)
		expect(volume.value).toBe(0.8)

		const mute = strip.properties[1]
		expect(mute.propertyName).toBe('Mute')
		expect(mute.propertyType).toBe('boolean')

		const vuMeter = strip.properties[2]
		expect(vuMeter.propertyType).toBe('enum')
		expect(vuMeter.valueEnum).toBe('VuMeterConfigurationEnum')
	})

	it('generates a fallback id and name when missing', () => {
		const content: AudioMixerSummaryContent = {
			AudioMixerStrips: [
				{
					Id: '',
					Name: '',
					SortOrder: 0,
					Type: 'Input',
					Properties: [],
				},
			],
		}
		const result = parseAudioMixerSummary(content)
		expect(result.strips[0].id).toBe('strip-0')
		expect(result.strips[0].name).toBe('Strip 1')
	})

	it('handles an empty AudioMixerStrips array', () => {
		const result = parseAudioMixerSummary({ AudioMixerStrips: [] })
		expect(result.strips).toHaveLength(0)
	})
})
