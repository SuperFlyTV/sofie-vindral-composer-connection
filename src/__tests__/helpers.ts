import { EventEmitter } from 'node:events'
import { vi } from 'vitest'

import { VindralComposer, type VindralComposerOptions } from '../connection.js'
import { VindralSocket } from '../lib/socket.js'

export type MockSocket = EventEmitter & {
	send: ReturnType<typeof vi.fn>
	connect: ReturnType<typeof vi.fn>
	destroy: ReturnType<typeof vi.fn>
	reconnect: ReturnType<typeof vi.fn>
}

/** Get the mock socket instance from the last VindralComposer created. */
export function getMockSocket(): MockSocket {
	const instances = vi.mocked(VindralSocket).mock.results
	return instances[instances.length - 1].value as MockSocket
}

/** Flush the microtask queue so async operations (e.g. resolved fetch mocks) can complete. */
export const flushPromises = async (): Promise<void> => new Promise((resolve) => setImmediate(resolve))

export function makeWelcome(
	overrides?: Partial<{ ComposerVersion: string; ComposerProjectFullPathName: string; ComposerOS: string }>
): string {
	return JSON.stringify({
		Type: 'Welcome',
		Content: JSON.stringify({
			ComposerVersion: '4.2.0',
			ComposerProjectFullPathName: '/projects/my-show.cpr',
			ComposerOS: 'Linux',
			...overrides,
		}),
	})
}

export function makeAudioMixerSummary(): string {
	return JSON.stringify({
		Type: 'AudioMixerSummary',
		Content: JSON.stringify({
			AudioMixerStrips: [
				{
					Id: 'strip-1',
					Name: 'Camera 1',
					SortOrder: 0,
					Type: 'Input',
					Properties: [
						{
							PropertyName: 'Volume',
							PropertyDescription: '',
							PropertyType: 'Single',
							CanWrite: true,
							Value: 1.0,
						},
					],
				},
			],
		}),
	})
}

/**
 * Bring a VindralComposer to CONNECTED state and clear the fetch mock,
 * so the calling test only observes its own fetch calls.
 */
export async function connectComposer(
	mockFetch: ReturnType<typeof vi.fn>,
	options?: VindralComposerOptions
): Promise<{
	composer: VindralComposer
	socket: MockSocket
}> {
	mockFetch.mockResolvedValue({ ok: true } as Response)
	const composer = new VindralComposer(options)
	const socket = getMockSocket()
	socket.emit('open')
	socket.emit('message', makeWelcome())
	await flushPromises()
	mockFetch.mockClear()
	return { composer, socket }
}
