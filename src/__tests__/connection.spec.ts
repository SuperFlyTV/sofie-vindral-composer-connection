import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { VindralComposer, VindralConnectionStatus } from '../connection.js'
import { VindralSocket } from '../lib/socket.js'
import { flushPromises, getMockSocket, makeAudioMixerSummary, makeWelcome } from './helpers.js'

vi.mock('../lib/socket', () => {
	const MockVindralSocket = vi.fn().mockImplementation(function () {
		const ee = new EventEmitter()
		return {
			on: ee.on.bind(ee),
			off: ee.off.bind(ee),
			emit: ee.emit.bind(ee),
			connect: vi.fn(),
			send: vi.fn(),
			destroy: vi.fn(),
			reconnect: vi.fn(),
			status: 0,
		}
	})
	return { VindralSocket: MockVindralSocket, VindralSocketStatus: { CLOSED: 0, CONNECTING: 1, CONNECTED: 2 } }
})

let mockFetch: ReturnType<typeof vi.fn>

describe('VindralComposer', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
		// Default: fetch fails so no real network calls are made.
		// Override in individual tests that need a connected state.
		mockFetch = vi.fn().mockRejectedValue(new Error('fetch not configured for this test'))
		vi.stubGlobal('fetch', mockFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	it('emits connected after Welcome and successful HTTP poll', async () => {
		mockFetch.mockResolvedValue({ ok: true } as Response)
		const composer = new VindralComposer()
		const socket = getMockSocket()

		const connectedSpy = vi.fn()
		composer.on('connected', connectedSpy)

		socket.emit('open') // in real usage 'open' always fires before Welcome
		socket.emit('message', makeWelcome())
		expect(connectedSpy).not.toHaveBeenCalled() // poll hasn't resolved yet

		await flushPromises()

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

	it('emits disconnected and resets state when socket closes after CONNECTED', async () => {
		mockFetch.mockResolvedValue({ ok: true } as Response)
		const composer = new VindralComposer()
		const socket = getMockSocket()

		socket.emit('open') // in real usage 'open' always fires before Welcome
		socket.emit('message', makeWelcome())
		socket.emit('message', makeAudioMixerSummary())
		await flushPromises() // wait for HTTP poll → CONNECTED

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

	describe('connection status & polling', () => {
		it('status becomes CONNECTING when WS opens', () => {
			const composer = new VindralComposer()
			const socket = getMockSocket()

			expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
			socket.emit('open')
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTING)
		})

		it('status remains CONNECTING after Welcome while HTTP poll is pending', () => {
			mockFetch.mockReturnValue(new Promise(() => {})) // never resolves
			const composer = new VindralComposer()
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())

			expect(composer.status).toBe(VindralConnectionStatus.CONNECTING)
		})

		it('status becomes CONNECTED only after first successful HTTP poll', async () => {
			mockFetch.mockResolvedValue({ ok: true } as Response)
			const composer = new VindralComposer()
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTING)

			await flushPromises()

			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)
		})

		it('connected event fires after HTTP poll, not immediately after Welcome', async () => {
			mockFetch.mockResolvedValue({ ok: true } as Response)
			const composer = new VindralComposer()
			const socket = getMockSocket()

			const connectedSpy = vi.fn()
			composer.on('connected', connectedSpy)

			socket.emit('open') // in real usage 'open' always fires before Welcome
			socket.emit('message', makeWelcome())
			expect(connectedSpy).not.toHaveBeenCalled()

			await flushPromises()
			expect(connectedSpy).toHaveBeenCalledOnce()
		})

		it('disconnected is NOT emitted when WS closes before HTTP poll succeeds', () => {
			mockFetch.mockReturnValue(new Promise(() => {})) // never resolves
			const composer = new VindralComposer()
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			socket.emit('close')

			expect(disconnectedSpy).not.toHaveBeenCalled()
			expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
		})

		it('disconnected IS emitted when WS closes after CONNECTED', async () => {
			mockFetch.mockResolvedValue({ ok: true } as Response)
			const composer = new VindralComposer()
			const socket = getMockSocket()

			socket.emit('open') // in real usage 'open' always fires before Welcome
			socket.emit('message', makeWelcome())
			await flushPromises()
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			socket.emit('close')

			expect(disconnectedSpy).toHaveBeenCalledOnce()
		})

		it('HTTP poll failure triggers socket.reconnect()', async () => {
			mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
			new VindralComposer()
			const socket = getMockSocket()

			socket.emit('message', makeWelcome())
			await flushPromises()

			expect(socket.reconnect).toHaveBeenCalledOnce()
		})

		it('HTTP poll failure does NOT emit disconnected if not yet CONNECTED', async () => {
			mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
			const composer = new VindralComposer()
			const socket = getMockSocket()

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			socket.emit('message', makeWelcome())
			await flushPromises() // poll fails → reconnect() called, but was never CONNECTED

			expect(disconnectedSpy).not.toHaveBeenCalled()
		})

		it('HTTP poll failure after CONNECTED emits disconnected when WS closes', async () => {
			mockFetch
				.mockResolvedValueOnce({ ok: true } as Response) // first poll succeeds
				.mockRejectedValue(new Error('ECONNREFUSED')) // subsequent polls fail
			const composer = new VindralComposer()
			const socket = getMockSocket()

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			socket.emit('open') // in real usage 'open' always fires before Welcome
			socket.emit('message', makeWelcome())
			await flushPromises() // first poll → CONNECTED
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)

			// Trigger another poll (simulating the interval firing) — it fails
			await (composer as unknown as { _poll(): Promise<void> })._poll()
			expect(socket.reconnect).toHaveBeenCalledOnce()

			// socket.reconnect() closes the WS; when close event arrives, 'disconnected' fires
			socket.emit('close')
			expect(disconnectedSpy).toHaveBeenCalledOnce()
		})

		it('concurrent polls are skipped while one is already in progress', async () => {
			const composer = new VindralComposer()
			const socket = getMockSocket()

			// First poll hangs indefinitely
			mockFetch.mockReturnValue(new Promise(() => {}))

			socket.emit('open')
			socket.emit('message', makeWelcome()) // starts poll; fetch called once, still in-flight

			// Calling _poll() again while in progress should return immediately (no new fetch)
			const poll = (composer as unknown as { _poll(): Promise<void> })._poll.bind(composer)
			await poll()

			expect(mockFetch).toHaveBeenCalledOnce()
		})

		it('subsequent successful polls do not re-emit connected', async () => {
			mockFetch.mockResolvedValue({ ok: true } as Response)
			const composer = new VindralComposer()
			const socket = getMockSocket()

			const connectedSpy = vi.fn()
			composer.on('connected', connectedSpy)

			socket.emit('open')
			socket.emit('message', makeWelcome())
			await flushPromises() // first poll → CONNECTED

			expect(connectedSpy).toHaveBeenCalledOnce()

			const poll = (composer as unknown as { _poll(): Promise<void> })._poll.bind(composer)
			await poll() // second poll — already CONNECTED, _httpHealthy already true

			expect(connectedSpy).toHaveBeenCalledOnce() // not called again
		})
	})

	describe('wsPort: 0 (HTTP-only mode)', () => {
		it('does not construct a VindralSocket', () => {
			vi.mocked(VindralSocket).mockClear()
			new VindralComposer({ wsPort: 0 })
			expect(VindralSocket).not.toHaveBeenCalled()
		})

		it('connect() starts HTTP polling and emits connected after successful poll', async () => {
			mockFetch.mockResolvedValue({ ok: true } as Response)
			const composer = new VindralComposer({ wsPort: 0 })

			const connectedSpy = vi.fn()
			composer.on('connected', connectedSpy)

			await composer.connect()
			await flushPromises()

			expect(connectedSpy).toHaveBeenCalledOnce()
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)
		})

		it('connect() is a no-op when httpPort is also 0', async () => {
			const composer = new VindralComposer({ wsPort: 0, httpPort: 0 })
			await composer.connect()
			expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
			expect(mockFetch).not.toHaveBeenCalled()
		})

		it('subsequent connect() calls while already connecting are ignored', async () => {
			mockFetch.mockReturnValue(new Promise(() => {})) // never resolves
			const composer = new VindralComposer({ wsPort: 0 })

			await composer.connect()
			await composer.connect() // second call should be ignored

			expect(mockFetch).toHaveBeenCalledOnce()
		})

		it('WS methods throw when wsPort is 0', async () => {
			const composer = new VindralComposer({ wsPort: 0 })
			await expect(composer.subscribeAudioMixer()).rejects.toThrow('WebSocket API is disabled (wsPort is 0)')
			await expect(composer.unsubscribeAudioMixer()).rejects.toThrow('WebSocket API is disabled (wsPort is 0)')
			await expect(composer.setPropertyValue('x', 'y', 1)).rejects.toThrow(
				'WebSocket API is disabled (wsPort is 0)'
			)
		})

		it('poll failure emits disconnected and resets status when was CONNECTED', async () => {
			mockFetch
				.mockResolvedValueOnce({ ok: true } as Response) // connect poll → CONNECTED
				.mockRejectedValue(new Error('ECONNREFUSED')) // subsequent poll fails

			const composer = new VindralComposer({ wsPort: 0, autoReconnect: false })

			await composer.connect()
			await flushPromises()
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			const poll = (composer as unknown as { _poll(): Promise<void> })._poll.bind(composer)
			await poll()

			expect(disconnectedSpy).toHaveBeenCalledOnce()
			expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
			expect(composer.state.info.composerVersion).toBe('')
		})

		it('poll failure does NOT emit disconnected if not yet CONNECTED', async () => {
			mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
			const composer = new VindralComposer({ wsPort: 0, autoReconnect: false })

			await composer.connect() // starts polling, status = CONNECTING
			await flushPromises() // poll fails, but was never CONNECTED

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			expect(disconnectedSpy).not.toHaveBeenCalled()
		})

		it('schedules reconnect timer after poll failure when autoReconnect is true', async () => {
			mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
			const composer = new VindralComposer({ wsPort: 0, autoReconnect: true, reconnectInterval: 500 })

			await composer.connect()
			await flushPromises() // poll fails

			expect((composer as unknown as { _httpReconnectTimer: unknown })._httpReconnectTimer).toBeDefined()
		})

		it('does NOT schedule reconnect timer when autoReconnect is false', async () => {
			mockFetch.mockRejectedValue(new Error('ECONNREFUSED'))
			const composer = new VindralComposer({ wsPort: 0, autoReconnect: false })

			await composer.connect()
			await flushPromises()

			expect((composer as unknown as { _httpReconnectTimer: unknown })._httpReconnectTimer).toBeUndefined()
		})
	})

	describe('httpPort: 0 (WS-only mode)', () => {
		it('emits connected immediately on Welcome without waiting for HTTP poll', () => {
			const composer = new VindralComposer({ httpPort: 0 })
			const socket = getMockSocket()

			const connectedSpy = vi.fn()
			composer.on('connected', connectedSpy)

			socket.emit('open')
			socket.emit('message', makeWelcome())

			expect(connectedSpy).toHaveBeenCalledOnce()
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)
		})

		it('does not call fetch after Welcome', () => {
			new VindralComposer({ httpPort: 0 })
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())

			expect(mockFetch).not.toHaveBeenCalled()
		})

		it('HTTP methods throw when httpPort is 0', async () => {
			const composer = new VindralComposer({ httpPort: 0 })
			await expect(composer.executeScriptFunction('foo')).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
			await expect(composer.triggerConnector('bar')).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
			await expect(composer.triggerConnectorByValue('baz')).rejects.toThrow(
				'HTTP API is disabled (httpPort is 0)'
			)
			await expect(composer.listConnectors()).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
			await expect(composer.setLayerSource('s', 'l', 'src')).rejects.toThrow(
				'HTTP API is disabled (httpPort is 0)'
			)
			await expect(composer.playVideoFileInput('name', 'uri')).rejects.toThrow(
				'HTTP API is disabled (httpPort is 0)'
			)
		})

		it('socket close emits disconnected after CONNECTED', () => {
			const composer = new VindralComposer({ httpPort: 0 })
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())
			expect(composer.status).toBe(VindralConnectionStatus.CONNECTED)

			const disconnectedSpy = vi.fn()
			composer.on('disconnected', disconnectedSpy)

			socket.emit('close')

			expect(disconnectedSpy).toHaveBeenCalledOnce()
			expect(composer.status).toBe(VindralConnectionStatus.CLOSED)
		})

		it('status remains CONNECTING after Welcome if httpPort is valid — baseline check', () => {
			// Sanity check: standard mode still defers connected until poll
			mockFetch.mockReturnValue(new Promise(() => {})) // never resolves
			const composer = new VindralComposer({ httpPort: 44433 })
			const socket = getMockSocket()

			socket.emit('open')
			socket.emit('message', makeWelcome())

			expect(composer.status).toBe(VindralConnectionStatus.CONNECTING)
		})
	})
})
