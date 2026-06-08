import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { VindralComposer } from '../connection.js'
import { VindralSocket } from '../lib/socket.js'
import { connectComposer, getMockSocket } from './helpers.js'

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

describe('VindralComposer source', () => {
	beforeEach(() => {
		vi.mocked(VindralSocket).mockClear()
		mockFetch = vi.fn().mockRejectedValue(new Error('fetch not configured for this test'))
		vi.stubGlobal('fetch', mockFetch)
	})

	afterEach(() => {
		vi.unstubAllGlobals()
	})

	describe('clearSource', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.clearSource('abc-123')).rejects.toThrow('not connected')
		})

		it('throws when HTTP is disabled', async () => {
			const composer = new VindralComposer({ httpPort: 0 })
			await expect(composer.clearSource('abc-123')).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
		})

		it('makes a request to /api/source/clear with the target GUID as a query param', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.clearSource('abc-123-guid')

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.toString()).toBe('http://localhost:44433/api/source/clear?target=abc-123-guid')
		})

		it('resolves without returning a value on success', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await expect(composer.clearSource('abc-123')).resolves.toBeUndefined()
		})

		it('throws on non-ok HTTP response and includes body in message', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({
				ok: false,
				status: 404,
				text: async () => 'Input not found',
			} as unknown as Response)

			await expect(composer.clearSource('bad-guid')).rejects.toThrow('HTTP 404 — Input not found')
		})
	})

	describe('reloadSource', () => {
		it('throws when not connected', async () => {
			const composer = new VindralComposer()
			getMockSocket()
			await expect(composer.reloadSource('abc-123')).rejects.toThrow('not connected')
		})

		it('throws when HTTP is disabled', async () => {
			const composer = new VindralComposer({ httpPort: 0 })
			await expect(composer.reloadSource('abc-123')).rejects.toThrow('HTTP API is disabled (httpPort is 0)')
		})

		it('makes a request to /api/source/reload with the target GUID as a query param', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await composer.reloadSource('abc-123-guid')

			const url = mockFetch.mock.calls[0][0] as URL
			expect(url.toString()).toBe('http://localhost:44433/api/source/reload?target=abc-123-guid')
		})

		it('resolves without returning a value on success', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({ ok: true } as Response)

			await expect(composer.reloadSource('abc-123')).resolves.toBeUndefined()
		})

		it('throws on non-ok HTTP response and includes body in message', async () => {
			const { composer } = await connectComposer(mockFetch)
			mockFetch.mockResolvedValue({
				ok: false,
				status: 404,
				text: async () => 'Input not found',
			} as unknown as Response)

			await expect(composer.reloadSource('bad-guid')).rejects.toThrow('HTTP 404 — Input not found')
		})
	})
})
