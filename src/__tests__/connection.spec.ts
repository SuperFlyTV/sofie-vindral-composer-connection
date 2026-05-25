import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { VindralComposer, VindralConnectionStatus } from '../connection.js'
import { VindralSocket } from '../lib/socket.js'

// ---------------------------------------------------------------------------
// Mock VindralSocket
// ---------------------------------------------------------------------------

vi.mock('../lib/socket', () => {
	// Needs to be a `function` to mock a constructor
	const MockVindralSocket = vi.fn().mockImplementation(function () {
		const ee = new EventEmitter()
		return {
			on: ee.on.bind(ee),
			off: ee.off.bind(ee),
			emit: ee.emit.bind(ee),
			connect: vi.fn(),
			send: vi.fn(),
			destroy: vi.fn(),
			status: 0,
			__ee: ee, // expose for test helper
		}
	})
	return { VindralSocket: MockVindralSocket, VindralSocketStatus: { CLOSED: 0, CONNECTING: 1, CONNECTED: 2 } }
})

/** Get the mock socket instance from the last VindralComposer created. */
function getMockSocket(): EventEmitter & {
	send: ReturnType<typeof vi.fn>
	connect: ReturnType<typeof vi.fn>
	destroy: ReturnType<typeof vi.fn>
} {
	const instances = vi.mocked(VindralSocket).mock.results
	return instances[instances.length - 1].value
}

function makeWelcome(
	overrides?: Partial<{ ComposerVersion: string; ComposerProjectFullPathName: string; ComposerOS: string }>
) {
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

function makeAudioMixerSummary() {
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

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VindralComposer', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
	})

	it('emits connected after receiving Welcome', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		const connectedSpy = vi.fn()
		composer.on('connected', connectedSpy)

		socket.emit('message', makeWelcome())

		expect(connectedSpy).toHaveBeenCalledOnce()
		expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)
	})

	it('populates state.info from Welcome', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())

		expect(composer.state.info.composerVersion).toBe('4.2.0')
		expect(composer.state.info.projectName).toBe('my-show.cpr')
		expect(composer.state.info.composerOS).toBe('Linux')
	})

	it('emits stateChanged with info paths after Welcome', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		const spy = vi.fn()
		composer.on('stateChanged', spy)

		socket.emit('message', makeWelcome())

		expect(spy).toHaveBeenCalledOnce()
		const paths: string[] = spy.mock.calls[0][1]
		expect(paths).toContain('info.composerVersion')
	})

	it('populates state.audioMixer from AudioMixerSummary', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())
		socket.emit('message', makeAudioMixerSummary())

		expect(composer.state.audioMixer).toBeDefined()
		expect(composer.state.audioMixer?.strips).toHaveLength(1)
		expect(composer.state.audioMixer?.strips[0].id).toBe('strip-1')
	})

	it('emits stateChanged with ["audioMixer"] after AudioMixerSummary', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())

		const spy = vi.fn()
		composer.on('stateChanged', spy)

		socket.emit('message', makeAudioMixerSummary())

		expect(spy).toHaveBeenCalledOnce()
		expect(spy.mock.calls[0][1]).toEqual(['audioMixer'])
	})

	it('clears audioMixer state on unsubscribed message', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())
		socket.emit('message', makeAudioMixerSummary())
		expect(composer.state.audioMixer).toBeDefined()

		socket.emit('message', JSON.stringify({ Type: 'Notification', Content: 'unsubscribed from audio mixer' }))
		expect(composer.state.audioMixer).toBeUndefined()
	})

	it('emits disconnected and resets state when socket closes', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())
		socket.emit('message', makeAudioMixerSummary())

		const disconnectedSpy = vi.fn()
		composer.on('disconnected', disconnectedSpy)

		socket.emit('close')

		expect(disconnectedSpy).toHaveBeenCalledOnce()
		expect(composer.state.info.composerVersion).toBe('')
		expect(composer.state.audioMixer).toBeUndefined()
		expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
	})

	it('sends subscribe message for AudioMixer', async () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())
		await composer.subscribeAudioMixer()

		expect(socket.send).toHaveBeenCalledWith(JSON.stringify({ Type: 'Subscribe', Content: 'AudioMixer' }))
	})

	it('sends setPropertyValue message', async () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('message', makeWelcome())
		await composer.setPropertyValue('strip-1', 'Volume', 0.5)

		expect(socket.send).toHaveBeenCalledWith(
			JSON.stringify({
				Type: 'SetPropertyValueByObjectId',
				Content: JSON.stringify({ ObjectId: 'strip-1', PropertyName: 'Volume', Value: 0.5 }),
			})
		)
	})

	it('calls connect() on socket when connect() is called', async () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		await composer.connect()

		expect(socket.connect).toHaveBeenCalledOnce()
	})

	it('calls destroy() on socket when disconnect() is called', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		composer.disconnect()

		expect(socket.destroy).toHaveBeenCalledOnce()
	})

	it('emits error on malformed incoming message', () => {
		const composer = new VindralComposer()
		const socket = getMockSocket()

		const errorSpy = vi.fn()
		composer.on('error', errorSpy)

		socket.emit('message', 'not valid json{{{')

		expect(errorSpy).toHaveBeenCalledOnce()
	})
})
